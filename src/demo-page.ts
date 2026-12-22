/** Página web del demo de dos endpoints. La sirve el endpoint 1 en GET /. */
export const DEMO_PAGE = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Voice Connector · demo</title>
<link rel="icon" href="data:,">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; background: #f4f1ea; color: #1c1b18; min-height: 100vh; }
  main { max-width: 820px; margin: 0 auto; padding: 40px 20px 64px; }
  .eyebrow { margin: 0 0 8px; font: 600 12px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .12em; text-transform: uppercase; color: #b4532a; }
  h1 { margin: 0 0 10px; font-size: clamp(28px, 5vw, 42px); line-height: 1.05; letter-spacing: -.02em; }
  .lead { margin: 0 0 28px; font-size: 17px; line-height: 1.5; color: #55524a; max-width: 56ch; }
  .endpoints { display: grid; grid-template-columns: 1fr auto 1fr; gap: 12px; align-items: stretch; margin-bottom: 24px; }
  .endpoint { position: relative; background: #fffdf8; border: 1px solid #dcd5c6; border-radius: 14px; padding: 16px 18px 14px; transition: border-color .2s, box-shadow .2s, transform .2s; }
  .endpoint .num { position: absolute; top: 14px; right: 16px; font: 700 12px ui-monospace, monospace; color: #b4532a; }
  .endpoint h2 { margin: 0 0 4px; font-size: 17px; }
  .endpoint p { margin: 0 0 10px; font-size: 13.5px; color: #6b675d; line-height: 1.4; }
  .endpoint code { font: 12px ui-monospace, monospace; color: #55524a; background: #f1ece0; padding: 2px 6px; border-radius: 6px; }
  .endpoint.active { border-color: #b4532a; box-shadow: 0 0 0 3px rgba(180, 83, 42, .14); transform: translateY(-1px); }
  .link { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-width: 64px; color: #9a9484; font: 600 10px ui-monospace, monospace; text-transform: uppercase; letter-spacing: .08em; }
  .link .arrow { font-size: 22px; line-height: 1; transition: color .2s, transform .2s; }
  .link.active { color: #b4532a; }
  .link.active .arrow { transform: translateX(4px); }
  .console { background: #fffdf8; border: 1px solid #dcd5c6; border-radius: 18px; padding: 18px; box-shadow: 0 20px 50px -35px rgba(60, 40, 10, .45); }
  .log { display: flex; flex-direction: column; gap: 10px; min-height: 150px; max-height: 420px; overflow-y: auto; padding: 4px 4px 14px; }
  .hint { margin: auto 0; color: #8a8578; font-size: 14.5px; text-align: center; padding: 24px 8px; }
  .msg { max-width: 88%; padding: 10px 14px; border-radius: 14px; font-size: 15px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
  .msg.user { align-self: flex-end; background: #1c1b18; color: #f9f6ee; border-bottom-right-radius: 4px; }
  .msg.agent { align-self: flex-start; background: #efe9dc; border-bottom-left-radius: 4px; }
  .msg.agent.from-worker { background: #f7e3d6; }
  .msg.agent.progress { background: transparent; border: 1px dashed #cfc7b6; color: #6b675d; font-size: 13.5px; padding: 6px 12px; border-radius: 999px; }
  .msg.route { align-self: flex-start; font: 600 11px ui-monospace, monospace; letter-spacing: .04em; text-transform: uppercase; color: #8a5a2b; background: transparent; padding: 0 4px; }
  .msg.route.chat { color: #5d7a68; }
  .msg.route.error { color: #9a2f1f; }
  form { display: grid; grid-template-columns: auto 1fr auto auto; gap: 8px; margin-top: 6px; }
  button { font: inherit; cursor: pointer; border-radius: 10px; border: 1px solid #cfc7b6; background: #fff; color: #1c1b18; padding: 10px 14px; transition: background .15s, border-color .15s; }
  button:hover { background: #f5f0e5; }
  button:disabled { opacity: .55; cursor: wait; }
  button[hidden] { display: none; }
  button[type="submit"] { background: #1c1b18; border-color: #1c1b18; color: #f9f6ee; }
  button[type="submit"]:hover { background: #34322c; }
  button.stop { background: #b4532a; border-color: #b4532a; color: #fff; }
  button.stop:hover { background: #9a4522; }
  .mic { font-weight: 600; }
  .mic.listening { background: #b4532a; border-color: #b4532a; color: #fff; }
  input[type="text"] { font: inherit; border: 1px solid #cfc7b6; border-radius: 10px; padding: 10px 12px; background: #fff; color: #1c1b18; min-width: 0; }
  input[type="text"]:focus, button:focus-visible { outline: 2px solid #b4532a; outline-offset: 1px; }
  .examples { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .examples button { font-size: 13px; padding: 6px 10px; border-radius: 999px; color: #55524a; }
  .voice-toggle { display: inline-flex; align-items: center; gap: 6px; margin-top: 10px; font-size: 13px; color: #6b675d; }
  .footnote { margin: 18px 2px 0; font-size: 12.5px; color: #8a8578; line-height: 1.5; }
  @media (max-width: 640px) {
    .endpoints { grid-template-columns: 1fr; }
    .link { flex-direction: row; min-height: 28px; }
    .link .arrow { transform: rotate(90deg); }
    .link.active .arrow { transform: rotate(90deg) translateX(4px); }
    form { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<main>
  <p class="eyebrow">voice-connector · demo</p>
  <h1>Habla con un agente de código.</h1>
  <p class="lead">El endpoint 1 te escucha y habla contigo. Cuando le pides código, le pasa la instrucción al endpoint 2, te habla del progreso mientras trabaja y te dice el resultado. Puedes cortarlo con barge-in.</p>

  <section class="endpoints" aria-label="Arquitectura de dos endpoints">
    <article class="endpoint">
      <span class="num">1</span>
      <h2>Voice bot</h2>
      <p>Voz a texto, charla, progreso en voz alta y texto a voz.</p>
      <code>POST /voice</code>
    </article>
    <div class="link" id="link" aria-hidden="true">
      <span>delega</span>
      <span class="arrow">→</span>
    </div>
    <article class="endpoint" id="ep-worker">
      <span class="num">2</span>
      <h2>Agente de código</h2>
      <p>OpenCode, Freebuff o demo. Recibe la instrucción, informa del progreso y ejecuta el cambio.</p>
      <code>POST /worker</code>
    </article>
  </section>

  <section class="console">
    <div class="log" id="log" aria-live="polite">
      <p class="hint">Pulsa Hablar y habla de forma continua; al callar 700 ms se envía el turno. También puedes escribir una instrucción. Prueba: «Crea un archivo saludo.ts que imprima hola».</p>
    </div>
    <form id="form">
      <button type="button" id="mic" class="mic">🎤 Hablar</button>
      <input id="text" type="text" autocomplete="off" placeholder="Escribe una instrucción..." aria-label="Instrucción">
      <button type="submit" id="send">Enviar</button>
      <button type="button" id="stop" class="stop" hidden>✋ Cortar</button>
    </form>
    <div class="examples">
      <button type="button" data-example="Hola, ¿qué puedes hacer?">Hola, ¿qué puedes hacer?</button>
      <button type="button" data-example="Crea un archivo saludo.ts que imprima hola">Crea un archivo saludo.ts que imprima hola</button>
    </div>
    <label class="voice-toggle"><input type="checkbox" id="voice" checked> Leer respuestas y progreso en voz alta</label>
  </section>

  <p class="footnote">Demo: el micrófono y el altavoz los pone el navegador (Web Speech). Al hablar de forma continua, el turno se cierra tras 700 ms de silencio; si hablas o pulsas «Interrumpir» mientras el agente responde, se hace barge-in y se aborta el trabajo en el endpoint 2. El endpoint 2 envía el progreso en streaming y mantiene la misma sesión entre turnos. El modo de voz en vivo del proyecto usa VAD, Whisper y TTS en el endpoint 1.</p>
</main>
<script>
(function () {
  var log = document.getElementById('log');
  var form = document.getElementById('form');
  var input = document.getElementById('text');
  var micBtn = document.getElementById('mic');
  var sendBtn = document.getElementById('send');
  var stopBtn = document.getElementById('stop');
  var link = document.getElementById('link');
  var epWorker = document.getElementById('ep-worker');
  var voiceBox = document.getElementById('voice');
  var active = null;
  var listening = false;
  var micWantsListening = false;
  var committed = '';
  var interim = '';
  var silenceTimer = null;
  var resumeTimer = null;
  var recognition = null;

  function append(kind, text, extra) {
    var hint = log.querySelector('.hint');
    if (hint) hint.remove();
    var el = document.createElement('div');
    el.className = 'msg ' + kind + (extra ? ' ' + extra : '');
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function setActiveUi(value) {
    stopBtn.hidden = !value;
  }

  function speak(text) {
    if (!voiceBox.checked || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-ES';
      window.speechSynthesis.speak(utterance);
    } catch (error) {}
  }

  function cancelActive() {
    if (!active) return;
    var turn = active;
    active = null;
    try { turn.abort.abort(); } catch (error) {}
    if (turn.turnId) {
      // Cancelación explícita: corta el trabajo en el endpoint 2 aunque el
      // proxy no propague el cierre de la conexión.
      try {
        fetch('/voice/cancel', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ turnId: turn.turnId }),
          keepalive: true
        }).catch(function () {});
      } catch (error) {}
    }
    if (turn.progressEl) {
      turn.progressEl.textContent = (turn.progressEl.textContent || '') + ' · cortado';
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setActiveUi(false);
  }

  function pulseWorker() {
    link.classList.add('active');
    epWorker.classList.add('active');
    window.setTimeout(function () {
      link.classList.remove('active');
      epWorker.classList.remove('active');
    }, 1200);
  }

  function applyRoute(data) {
    if ((data.route || 'worker') === 'worker') {
      pulseWorker();
      var meta = 'Endpoint 2';
      if (data.worker && data.worker.agent) meta += ' · ' + data.worker.agent;
      if (data.worker && data.worker.ms != null) meta += ' · ' + data.worker.ms + ' ms';
      append('route', '→ ' + meta);
      if (data.ok === false) append('route', 'error: ' + (data.error || 'desconocido'), 'error');
    } else {
      append('route', 'respuesta local · sin delegar', 'chat');
    }
  }

  async function send(text, options) {
    text = (text || '').trim();
    if (!text) return;
    var autoResume = Boolean(options && options.autoResume);

    cancelActive();
    var turn = { abort: new AbortController(), progressEl: null, turnId: null };
    active = turn;
    append('user', text);
    input.value = '';
    setActiveUi(true);
    var gotResult = false;

    try {
      var res = await fetch('/voice', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text }),
        signal: turn.abort.signal
      });

      var type = res.headers.get('content-type') || '';
      if (!res.ok || type.indexOf('ndjson') === -1) {
        var data = null;
        try { data = await res.json(); } catch (error) { data = null; }
        if (active !== turn) return;
        append('agent', data && data.error ? 'Error: ' + data.error : 'El endpoint 1 respondió HTTP ' + res.status + '.');
        return;
      }

      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var buffer = '';

      function handleEvent(event) {
        if (!event || active !== turn) return;
        if (event.type === 'route') {
          if (typeof event.turnId === 'string') turn.turnId = event.turnId;
          return;
        }
        if (event.type === 'progress' && typeof event.text === 'string') {
          if (!turn.progressEl) {
            turn.progressEl = append('agent progress', '⏳ ' + event.text);
          } else {
            turn.progressEl.textContent = '⏳ ' + event.text;
          }
          log.scrollTop = log.scrollHeight;
          speak(event.text);
          return;
        }
        if (event.type === 'result' || event.type === 'error') {
          gotResult = true;
          if (turn.progressEl) {
            turn.progressEl.remove();
            turn.progressEl = null;
          }
          applyRoute(event);
          if (event.reply) {
            append('agent', event.reply, event.route === 'worker' ? 'from-worker' : '');
            speak(event.reply);
          }
        }
      }

      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        var newline = buffer.indexOf('\\n');
        while (newline >= 0) {
          var line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) {
            var evt = null;
            try { evt = JSON.parse(line); } catch (error) { evt = null; }
            handleEvent(evt);
          }
          newline = buffer.indexOf('\\n');
        }
      }
      if (buffer.trim()) {
        var last = null;
        try { last = JSON.parse(buffer); } catch (error) { last = null; }
        handleEvent(last);
      }
      if (active === turn && !gotResult) {
        append('agent', 'El endpoint 1 cerró la conexión sin resultado.');
      }
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      if (active !== turn) return;
      append('agent', 'No se pudo contactar el endpoint 1: ' + (error && error.message ? error.message : error));
    } finally {
      if (active === turn) {
        active = null;
        setActiveUi(false);
        input.focus();
      }
      if (autoResume && micWantsListening && active === null && !listening) {
        clearTimeout(resumeTimer);
        resumeTimer = setTimeout(function () {
          if (micWantsListening && active === null && !listening) startListening();
        }, 700);
      }
    }
  }

  function currentTranscript() {
    return (committed + ' ' + interim).replace(/\s+/g, ' ').trim();
  }

  function resetTranscript() {
    committed = '';
    interim = '';
  }

  function clearSilence() {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  }

  function updateMicUi() {
    if (!Recognition) {
      micBtn.textContent = '🎤 Hablar';
      micBtn.classList.remove('listening');
      micBtn.title = 'Este navegador no tiene reconocimiento de voz. Escribe la instrucción.';
      return;
    }
    if (active) {
      micBtn.textContent = '✋ Interrumpir';
      micBtn.classList.add('listening');
      micBtn.title = 'Habla o pulsa para interrumpir la respuesta actual';
      return;
    }
    if (listening) {
      micBtn.textContent = '🎙️ Escuchando… (clic para enviar)';
      micBtn.classList.add('listening');
      micBtn.title = 'Pulsa para enviar lo que has hablado';
      return;
    }
    micBtn.textContent = '🎤 Hablar';
    micBtn.classList.remove('listening');
    micBtn.title = 'Inicia el escuchado continuo';
  }

  function startListening() {
    if (!Recognition) {
      append('route', 'Este navegador no tiene reconocimiento de voz. Escribe la instrucción.', 'chat');
      return;
    }
    if (listening || active) return;

    if (recognition) stopRecognition();

    micWantsListening = true;
    resetTranscript();
    clearSilence();

    recognition = new Recognition();
    recognition.lang = 'es-ES';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = function (event) {
      var gotSpeech = false;
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var result = event.results[i];
        var transcript = '';
        for (var j = 0; j < result.length; j++) transcript += result[j].transcript;
        transcript = transcript.trim();
        if (!transcript) continue;
        if (result.isFinal) {
          committed = (committed + ' ' + transcript).replace(/\s+/g, ' ').trim();
          interim = '';
        } else {
          interim = transcript;
        }
        gotSpeech = true;
      }
      if (!gotSpeech) return;

      // Barge-in: si la escucha quedó abierta durante un turno, la nueva
      // habla corta al agente y se toma el control de la conversación.
      if (active) {
        cancelActive();
        resetTranscript();
        startListening();
        return;
      }

      // Pausa dinámica: se espera 700 ms sin hablar para cerrar el turno.
      clearSilence();
      silenceTimer = setTimeout(function () {
        var text = currentTranscript();
        if (!text) {
          resetTranscript();
          return;
        }
        clearSilence();
        stopRecognition();
        micWantsListening = true;
        send(text, { autoResume: true });
      }, 700);
    };

    recognition.onerror = function (event) {
      if (event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        micWantsListening = false;
        append('route', 'No tengo permiso para usar el micrófono. Escribe la instrucción.', 'chat');
        updateMicUi();
        return;
      }
      if (event.error === 'no-speech') return;
      append('route', 'No pude escuchar (' + event.error + '). Escribe la instrucción.', 'chat');
      if (micWantsListening && active === null) {
        setTimeout(function () {
          if (micWantsListening && active === null && !listening) startListening();
        }, 500);
      }
    };

    recognition.onend = function () {
      recognition = null;
      listening = false;
      if (micWantsListening && active === null) {
        clearTimeout(resumeTimer);
        resumeTimer = setTimeout(function () {
          if (micWantsListening && active === null && !listening) startListening();
        }, 300);
      }
    };

    try {
      recognition.start();
      listening = true;
      updateMicUi();
    } catch (error) {
      recognition = null;
      listening = false;
      micWantsListening = false;
      updateMicUi();
    }
  }

  function stopRecognition() {
    if (!recognition) {
      listening = false;
      return;
    }
    const current = recognition;
    recognition = null;
    listening = false;
    current.onend = null;
    try {
      current.stop();
    } catch (error) {}
  }

  function submitListeningTurn() {
    const text = currentTranscript();
    if (!text) {
      resetTranscript();
      updateMicUi();
      return;
    }
    clearSilence();
    stopRecognition();
    micWantsListening = true;
    send(text, { autoResume: true });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (listening) {
      clearSilence();
      stopRecognition();
      micWantsListening = false;
    }
    send(input.value);
  });

  stopBtn.addEventListener('click', function () {
    if (!active) return;
    cancelActive();
    append('route', 'turno cortado · barge-in');
  });

  document.querySelectorAll('[data-example]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (listening) {
        clearSilence();
        stopRecognition();
        micWantsListening = false;
      }
      send(btn.getAttribute('data-example'));
    });
  });

  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    micBtn.title = 'Este navegador no tiene reconocimiento de voz. Escribe la instrucción.';
  }
  micBtn.addEventListener('click', function () {
    if (!Recognition) {
      append('route', 'Este navegador no tiene reconocimiento de voz. Escribe la instrucción.', 'chat');
      return;
    }
    // Barge-in por micrófono: durante un turno se corta y se escucha lo nuevo.
    if (active) {
      cancelActive();
      resetTranscript();
      startListening();
      return;
    }
    if (listening) {
      submitListeningTurn();
      return;
    }
    startListening();
  });
})();
</script>
</body>
</html>
`;
