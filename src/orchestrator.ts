import { abortError, isAbortError } from './abort.js';

export interface AgentHooks {
  /** Progreso en texto del agente mientras trabaja. */
  onProgress?: (text: string) => void;
  /** Se aborta cuando el usuario interrumpe (barge-in) o pide otra cosa. */
  signal?: AbortSignal;
}

export interface Agent {
  send(text: string, hooks?: AgentHooks): Promise<string>;
  close?(): Promise<void>;
}

export interface Speaker {
  speak(text: string): Promise<void>;
  interrupt(reason?: string): void;
}

export interface OrchestratorOptions {
  agent: Agent;
  tts: Speaker;
  log?: (message: string) => void;
}

export interface Orchestrator {
  /** Llamado por el VAD cuando el usuario empieza a hablar. */
  onSpeechStart(): void;
  /** Llamado por STT cuando hay una transcripción final. */
  onUserSpeech(text: string): Promise<void>;
}

const EMPTY_REPLY = 'Listo.';
const ERROR_REPLY = 'Lo siento, no pude completar la solicitud.';

export function createOrchestrator(options: OrchestratorOptions): Orchestrator {
  const log = options.log ?? ((message: string) => console.log(message));
  let latestTurn = 0;
  let active: AbortController | undefined;

  const cancelActive = (reason: string) => {
    if (!active) return;
    active.abort(abortError(reason));
    active = undefined;
    // Invalida el turno en curso: su respuesta ya no se verbaliza.
    latestTurn++;
  };

  return {
    onSpeechStart() {
      // Barge-in: corta el habla y corta el trabajo que siga en el endpoint 2.
      options.tts.interrupt('barge-in');
      cancelActive('barge-in');
    },

    async onUserSpeech(text: string) {
      const instruction = text.trim();
      if (!instruction) return;

      options.tts.interrupt('barge-in');
      // Una instrucción nueva reemplaza a la que esté en curso.
      cancelActive('superseded');

      const turn = ++latestTurn;
      const abort = new AbortController();
      active = abort;
      log(`[user] ${instruction}`);

      let lastProgress = '';

      const onProgress = (progress: string) => {
        const clean = progress.trim();
        if (!clean || clean === lastProgress) return;
        if (turn !== latestTurn || abort.signal.aborted) return;
        lastProgress = clean;
        log(`[progress] ${clean}`);
        // Se habla el progreso sin bloquear la lectura del stream.
        void options.tts.speak(clean).catch(() => {});
      };

      try {
        const reply = await options.agent.send(instruction, {
          signal: abort.signal,
          onProgress,
        });

        if (turn !== latestTurn) {
          log('[voice] respuesta anterior descartada');
          return;
        }
        if (active === abort) active = undefined;

        const clean = reply.trim();
        log(`[agent] ${clean}`);
        if (!clean || clean !== lastProgress) {
          await options.tts.speak(clean || EMPTY_REPLY);
        }
      } catch (error) {
        if (active === abort) active = undefined;
        if (isAbortError(error) || turn !== latestTurn) {
          log('[voice] turno interrumpido (barge-in)');
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        log(`[agent:error] ${message}`);
        await options.tts.speak(ERROR_REPLY);
      }
    },
  };
}
