# voice-connector

Voice bot conectado a un agente de código (OpenCode, Freebuff o demo).

## Servidor MCP (stdio)

`dist/mcp-main.js` es un servidor MCP por stdio con una herramienta:

- `voice_ask`: recibe `{ "text": "..." }`. Si es charla, responde el voice bot; si pide programación, delega en el agente de código configurado y devuelve su resultado.
  - Mientras el agente trabaja envía notificaciones de progreso (`notifications/progress`).
  - Si el cliente cancela la petición, se aborta el trabajo en curso (barge-in).

Compila y prueba:

```bash
npm ci
npm run build
npm test
npm run mcp
```

Configuración en un cliente MCP (ruta absoluta al `dist` del proyecto):

```json
{
  "mcpServers": {
    "voice-connector": {
      "command": "node",
      "args": ["/ruta/a/voice-connector/dist/mcp-main.js"],
      "env": {
        "AGENT": "demo",
        "DEMO_DELAY_MS": "1800"
      }
    }
  }
}
```

Variables: `AGENT` (`demo`, `opencode` o `freebuff`), `DEMO_DELAY_MS`, `OPENCODE_URL`, `FREEBUFF_MCP_COMMAND`, `FREEBUFF_MCP_ARGS`, `FREEBUFF_CWD`.

Empaquetar:

```bash
npm pack
```

El paquete incluye solo `dist/`, `package.json` y este README. Los ejecutables son:

- `voice-connector`: servidor MCP por stdio (herramienta `voice_ask`).
- `voice-connector-ui`: abre la interfaz web con los dos endpoints en un solo proceso
  (endpoint 1 voice en `:3002`, endpoint 2 agente en `:3001`) y muestra la URL en la consola.

Uso desde un proyecto consumidor con el tarball (el paquete no está publicado en npm, así que `npx voice-connector` por nombre dará 404):

```bash
# 1) Transfere voice-connector-0.1.0.tgz a este equipo (scp, adjunto, montaje...).
# 2) Desde un proyecto:
npm install /ruta/real/voice-connector-0.1.0.tgz
npx voice-connector-ui      # abre http://127.0.0.1:3002/
npx voice-connector         # servidor MCP stdio
```

Los bins quedan en `node_modules/.bin/`; también puedes ejecutarlos como
`./node_modules/.bin/voice-connector-ui` y `./node_modules/.bin/voice-connector`.

La UI no recibe la URL como argumento: `voice-connector-ui` la imprime en la
consola y abre el servidor en `:3002` (o los puertos que pongas con `VOICE_PORT`/`WORKER_PORT`).

Para que `npx voice-connector` funcione por nombre desde el registro, el paquete
debe publicarse:

```bash
npm login
npm publish
```

O desde este proyecto:

```bash
npm run demo
```

La interfaz detecta la habla del usuario, corta la respuesta en curso con barge-in
(al hablar de nuevo o al pulsar «Cortar») y hace que una nueva instrucción abandone
el trabajo en curso del endpoint 2. El endpoint 2 mantiene la misma sesión/conversation
entre turnos para que el agente de código conserve el contexto.

## Endpoints HTTP y modo de voz

- `npm run demo`: arranca los dos endpoints en un proceso (endpoint 1 voice bot en `:3002`, endpoint 2 agente en `:3001`) y la página web en `http://127.0.0.1:3002/`.
- `npm run worker` / `npm run voice`: arranca cada endpoint por separado.
- `npm start`: modo voz/texto en vivo (requiere VAD/Whisper/TTS local).
