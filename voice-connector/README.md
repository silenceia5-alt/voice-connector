# voice-connector

Voice bot conectado a un agente de código (Kilo, OpenCode, Freebuff o demo) y
modo voz en vivo conectado al entorno del agente por MCP.

## Modo voz en vivo con Buffy (puente MCP)

`dist/mcp-main.js` es un servidor MCP por stdio con tres herramientas:

- `voice_listen`: inicia el modo voz en vivo. Abre la interfaz de voz como app en
  el navegador (si no está abierta), dice en voz alta el texto de `say` si se
  indica y espera a que el usuario hable, escriba o adjunte archivos. Devuelve a
  Buffy la transcripción y los adjuntos; Buffy trabaja en este entorno y responde.
  Para seguir la conversación, Buffy vuelve a llamar a `voice_listen` con su
  respuesta en `say`.
- `voice_say`: envía texto a la interfaz para que lo lea en voz alta, sin esperar
  respuesta (avisos o progreso breve).
- `voice_ask`: alternativa que delega una instrucción en el agente de código
  configurado (`AGENT`) y devuelve su resultado. Envía progreso con
  `notifications/progress` y admite cancelación (barge-in).

La interfaz es la misma app minimalista (un círculo, botón de texto, adjuntos):
al abrirla en modo voz pide permisos de micrófono y altavoz, empieza a escuchar y
cierra cada turno tras 700 ms de silencio. Incluye manifiesto e iconos para
instalarla como aplicación (ventana propia, sin barra del navegador). Se sirve en
`http://127.0.0.1:3012/` por defecto (`VOICE_BRIDGE_PORT`).

Variables del puente:

- `VOICE_BRIDGE_PORT`: puerto local de la app (por defecto `3012`).
- `VOICE_BRIDGE_HOST`: host de escucha (por defecto `127.0.0.1`).
- `VOICE_OPEN`: `1` por defecto; con `0` no abre el navegador al arrancar.
- `VOICE_OPEN_COMMAND`: comando opcional para abrir la URL (por defecto `open` en
  macOS, `xdg-open` en Linux, `start` en Windows).
- `VOICE_BRIDGE_TOKEN`: código de acceso para la app móvil. Si el puente escucha
  fuera de localhost y no se indica, se genera uno de 8 caracteres y se muestra
  en el log. Este equipo (localhost) no necesita código.
- `VOICE_LISTEN_TIMEOUT_MS`: espera máxima de cada `voice_listen` (por defecto
  `120000`; `waitSeconds` en la llamada lo cambia).
- `ATTACHMENTS_DIR`: carpeta de adjuntos (por defecto
  `<KILO_CWD>/.voice-connector/attachments`).

Para conectarlo a Freebuff, agrega el servidor MCP en tu equipo (Desktop:
Integraciones → Custom → «This computer», o `~/.agents/mcp.json`) con la ruta
absoluta al `dist`:

```json
{
  "mcpServers": {
    "voice-connector": {
      "command": "node",
      "args": ["/ruta/a/voice-connector/dist/mcp-main.js"],
      "env": {
        "AGENT": "kilo"
      }
    }
  }
}
```

Con el servidor MCP conectado, pide el modo voz en el chat («hablemos por voz»).
Buffy llama a `voice_listen`, la app se abre sola en el equipo y la conversación
ocurre dentro del entorno de Buffy: Buffy ejecuta el trabajo y la app lo habla.
El agente local solo se crea si se usa `voice_ask`.

## App de voz para el móvil (un solo HTML)

`voice-connector.html` es la app completa en un solo archivo (HTML, CSS y JS
inline, sin backend propio): es la interfaz de voz del MCP `voice-connector`
que usa Freebuff. Para compilarla con «HTML to AAB» sube `voice-connector.html`
o `voice-connector-app.zip` (el mismo archivo como `index.html`). También se
puede abrir en el navegador del equipo.

Incluye la misma interfaz minimalista (círculo, texto y adjuntos): pide
micrófono y altavoz al conectar, escucha con Web Speech API, habla las
respuestas con `speechSynthesis` y envía al agente lo que dices o escribes.

### 1. Conecta el MCP a Freebuff

Agrega el servidor MCP en Freebuff (Desktop: Integraciones → Custom → «This
computer», o `~/.agents/mcp.json`) con la ruta absoluta al `dist`:

```json
{
  "mcpServers": {
    "voice-connector": {
      "command": "node",
      "args": ["/ruta/a/voice-connector/dist/mcp-main.js"],
      "env": {
        "VOICE_BRIDGE_HOST": "0.0.0.0",
        "VOICE_BRIDGE_TOKEN": "tu-codigo",
        "VOICE_OPEN": "0"
      }
    }
  }
}
```

- `VOICE_BRIDGE_HOST=0.0.0.0` hace que el puente escuche fuera de localhost, para
  que el teléfono llegue por internet o por la red local. Sin esa variable solo
  escucha en `127.0.0.1`.
- `VOICE_BRIDGE_TOKEN` es el código de acceso que pide la app a los clientes que
  no son el mismo equipo. Si no se indica, el puente genera uno y lo muestra en
  el registro.
- El puente usa el puerto `3012` (`VOICE_BRIDGE_PORT`) y al arrancar muestra su
  dirección. Si el teléfono va a entrar por internet, pon delante un proxy HTTPS
  o usa una dirección pública con TLS. La app no necesita ningún servicio en la
  nube propio.
- Freebuff no publica una API para manejar su agente desde fuera: el puente de
  voz es el mismo MCP que corre junto a Freebuff (Desktop o CLI) y la app habla
  con él. El agente sigue siendo Freebuff; el trabajo corre donde corre el MCP.

### 2. Conecta la app

En el chat de Freebuff pide el modo voz («hablemos por voz») para que llame a
`voice_listen`. Abre la app, escribe la dirección del puente (por ejemplo
`https://mi-equipo.example.com` o `http://192.168.1.50:3012`) y el código, y
pulsa **Conectar**. La app abre el flujo de eventos del puente y empieza a
escuchar.

- El círculo es naranja cuando hablas, verde cuando el agente responde, gris si
  no hay conexión y late mientras se envía.
- Toca el círculo para interrumpir: calla la voz y vuelve a escuchar.
- Mantén pulsado el círculo para cambiar de puente o de código.
- El botón de abajo abre el texto y los adjuntos (hasta 5 archivos de texto o
  imagen, 4 MB cada uno). Los adjuntos se suben al puente y Freebuff los recibe
  con la frase.
- El reconocimiento de voz usa `SpeechRecognition` del WebView. Si el WebView no
  lo incluye, el orbe abre el cuadro de texto y la app sigue funcionando con
  texto, adjuntos y voz de respuesta.
- La dirección y el código se guardan en el teléfono; si el puente no responde,
  la app reintenta cada 2,5 s.

### 3. Recompila el HTML

```bash
npm install
npm run app:build
# genera voice-connector.html y voice-connector-app.zip en la raíz
```

Fuentes en `app/` (`app/src/main.js`, `app/styles.css`, `app/template.html`).
La app no necesita ningún servicio en la nube propio ni OpenCode.

## Demo con agente de código local

La demo conserva dos endpoints y su página web en modo `worker`:

```bash
npm ci
npm run build
npm run demo        # endpoint 1 en :3002, endpoint 2 en :3001; abre http://127.0.0.1:3002/
npm run mcp         # servidor MCP por stdio
```

Variables: `AGENT` (`kilo` por defecto, `demo`, `opencode` o `freebuff`),
`DEMO_DELAY_MS`, `OPENCODE_URL`, `FREEBUFF_MCP_COMMAND`, `FREEBUFF_MCP_ARGS`,
`FREEBUFF_CWD`.

### Agente Kilo

Con `AGENT=kilo` (valor por defecto), el endpoint 2 ejecuta el CLI de Kilo
(`kilo run --format json`) en el directorio configurado. Mantiene el mismo
`sessionID` entre turnos y lee los eventos JSON para emitir progreso y el
resultado. Si se cancela el turno, termina el proceso de Kilo.

Variables de Kilo:

- `KILO_COMMAND`: ejecutable (`kilo` por defecto; debe estar en el `PATH`).
- `KILO_CWD`: directorio donde trabaja el agente (por defecto, el actual).
- `KILO_MODEL`: modelo opcional, por ejemplo `proveedor/modelo`.
- `KILO_AGENT`: agente de Kilo opcional, por ejemplo `code`.
- `KILO_AUTO_APPROVE`: `1` por defecto; con `0` Kilo pide confirmaciones (puede bloquearse sin interfaz). Con auto-aprobación, Kilo puede ejecutar comandos y editar archivos en `KILO_CWD`.

### Interfaz web y adjuntos

La página es minimalista: un círculo central que pulsa al hablar o mientras el
asistente responde, y un botón para abrir el cuadro de texto. Ahí se pueden
escribir instrucciones y adjuntar hasta 5 archivos de texto o imagen (máximo
4 MB cada uno). Los adjuntos se guardan en `ATTACHMENTS_DIR` y, en el modo voz en
vivo, su contenido (texto e imágenes) viaja en el resultado de `voice_listen` para
que Buffy los pueda leer aunque la app corra en otro equipo.

La interfaz detecta el habla del usuario, corta la respuesta en curso con
barge-in (al hablar de nuevo o pulsar el círculo) y hace que una nueva
instrucción abandone el trabajo en curso del endpoint 2. El endpoint 2 mantiene
la misma sesión/conversación entre turnos.

Empaquetar:

```bash
npm pack
```

El paquete incluye solo `dist/`, `package.json` y este README. Los ejecutables son:

- `voice-connector`: servidor MCP por stdio (herramientas `voice_listen`,
  `voice_say` y `voice_ask`).
- `voice-connector-ui`: abre la interfaz web con los dos endpoints de demo en un
  solo proceso (endpoint 1 voice en `:3002`, endpoint 2 agente en `:3001`).

Uso desde un proyecto consumidor con el tarball (el paquete no está publicado en npm, así que `npx voice-connector` por nombre dará 404):

```bash
# 1) Transfiere voice-connector-0.1.0.tgz a este equipo (scp, adjunto, montaje...).
# 2) Desde un proyecto:
npm install /ruta/real/voice-connector-0.1.0.tgz
npx voice-connector-ui      # demo en http://127.0.0.1:3002/
npx voice-connector         # servidor MCP stdio (modo voz en vivo y voice_ask)
```

Los bins quedan en `node_modules/.bin/`; también puedes ejecutarlos como
`./node_modules/.bin/voice-connector-ui` y `./node_modules/.bin/voice-connector`.

Para que `npx voice-connector` funcione por nombre desde el registro, el paquete
debe publicarse:

```bash
npm login
npm publish
```

## Endpoints HTTP y modo de voz

- `npm run demo`: arranca los dos endpoints en un proceso (endpoint 1 voice bot en `:3002`, endpoint 2 agente en `:3001`) y la página web en `http://127.0.0.1:3002/`.
- `npm run worker` / `npm run voice`: arranca cada endpoint por separado.
- `npm start`: modo voz/texto en vivo por consola (requiere VAD/Whisper/TTS local).
- `npm run mcp`: servidor MCP por stdio con la app de voz en vivo (`voice_listen` / `voice_say`).
