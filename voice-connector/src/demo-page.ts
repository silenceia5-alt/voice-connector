/** Página web de voz. La sirven el endpoint 1 (worker) o el puente MCP (bridge). */
const DEMO_PAGE_TEMPLATE = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>voice-connector</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon-192.png" type="image/png">
<link rel="apple-touch-icon" href="/icon-192.png">
<meta name="theme-color" content="#f4f2ed">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<script>window.__VC_MODE__ = '__VC_MODE__';</script>
<style>
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    background: #f4f2ed;
    color: #171614;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    display: grid;
    place-items: center;
    overflow: hidden;
    transition: background .3s;
  }
  main {
    position: relative;
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    padding: 24px;
  }
  .orb-wrap { display: grid; place-items: center; }
  .orb {
    position: relative;
    width: 112px;
    height: 112px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: #171614;
    cursor: pointer;
    box-shadow: 0 18px 40px -20px rgba(0, 0, 0, .45);
    transition: background .25s, transform .15s, opacity .25s;
    -webkit-tap-highlight-color: transparent;
  }
  .orb:active { transform: scale(.96); }
  .orb:focus-visible { outline: 2px solid #b4532a; outline-offset: 8px; }
  .orb::before, .orb::after {
    content: "";
    position: absolute;
    inset: -18px;
    border-radius: 50%;
    border: 1px solid currentColor;
    color: rgba(23, 22, 20, .25);
    opacity: 0;
    pointer-events: none;
  }
  body.user-speaking .orb { background: #b4532a; animation: breathe .7s ease-in-out infinite; }
  body.user-speaking .orb::before { animation: ping 1.5s ease-out infinite; }
  body.user-speaking .orb::after { animation: ping 1.5s ease-out .45s infinite; }
  body.assistant-speaking .orb { background: #3d6b52; animation: breathe .95s ease-in-out infinite; }
  body.assistant-speaking .orb::before { animation: ping 1.8s ease-out infinite; }
  body.assistant-speaking .orb::after { animation: ping 1.8s ease-out .6s infinite; }
  body.thinking .orb { animation: breathe 1.7s ease-in-out infinite; opacity: .82; }
  body.error .orb { background: #9a2f1f; }

  @keyframes breathe {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.07); }
  }
  @keyframes ping {
    0% { transform: scale(.92); opacity: .55; }
    100% { transform: scale(1.5); opacity: 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .orb, .orb::before, .orb::after { animation: none !important; }
  }

  .composer-toggle {
    position: absolute;
    left: 50%;
    bottom: 26px;
    transform: translateX(-50%);
    width: 42px;
    height: 42px;
    padding: 0;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 1px solid rgba(23, 22, 20, .14);
    background: rgba(255, 255, 255, .55);
    color: #55524a;
    cursor: pointer;
    transition: background .18s, color .18s, opacity .18s;
  }
  .composer-toggle:hover { background: #fff; color: #171614; }
  .composer-toggle:focus-visible { outline: 2px solid #b4532a; outline-offset: 2px; }

  .composer {
    position: absolute;
    left: 50%;
    bottom: 80px;
    width: min(620px, calc(100vw - 32px));
    padding: 10px;
    border-radius: 22px;
    border: 1px solid rgba(23, 22, 20, .12);
    background: rgba(255, 255, 255, .88);
    box-shadow: 0 24px 60px -36px rgba(0, 0, 0, .4);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    opacity: 0;
    transform: translateX(-50%) translateY(10px);
    pointer-events: none;
    transition: opacity .18s, transform .18s;
  }
  .composer.open {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
    pointer-events: auto;
  }
  .row { display: flex; align-items: center; gap: 6px; }
  .icon {
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: #6b675d;
    cursor: pointer;
    transition: background .15s, color .15s;
  }
  .icon:hover { background: rgba(23, 22, 20, .06); color: #171614; }
  .icon.send { background: #171614; color: #f9f6ee; }
  .icon.send:hover { background: #33312b; }
  .icon:focus-visible { outline: 2px solid #b4532a; outline-offset: 2px; }
  input[type="text"] {
    flex: 1;
    min-width: 0;
    height: 40px;
    padding: 0 8px;
    border: 0;
    background: transparent;
    color: #171614;
    font: inherit;
    font-size: 16px;
  }
  input[type="text"]:focus { outline: none; }
  input[type="text"]::placeholder { color: #9a9484; }
  .files {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 2px 6px 8px;
  }
  .files[hidden] { display: none; }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 4px 6px 4px 10px;
    border-radius: 999px;
    background: #f1ece0;
    color: #55524a;
    font-size: 12.5px;
  }
  .chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
  .chip-remove {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: #8a8578;
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }
  .chip-remove:hover { background: rgba(23, 22, 20, .08); color: #171614; }

  @media (max-width: 520px) {
    .orb { width: 96px; height: 96px; }
    .composer { bottom: 76px; }
  }
</style>
</head>
<body>
<main>
  <div class="orb-wrap">
    <button id="orb" class="orb" type="button" aria-label="Hablar" title="Hablar"></button>
  </div>

  <section id="composer" class="composer" aria-label="Mensaje escrito">
    <div id="files" class="files" hidden></div>
    <form id="form" class="row">
      <button id="attach" class="icon" type="button" aria-label="Adjuntar texto o imagen" title="Adjuntar texto o imagen">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.05 12.25 20.2a6 6 0 0 1-8.49-8.49l9.2-9.2a4 4 0 0 1 5.66 5.66l-9.2 9.2a2 2 0 0 1-2.83-2.83l8.49-8.49"/></svg>
      </button>
      <input id="file" type="file" hidden multiple accept="text/*,.txt,.md,.json,.csv,.log,.yaml,.yml,.ts,.tsx,.js,.jsx,.py,.html,.css,.xml,.sh,.png,.jpg,.jpeg,.gif,.webp,image/png,image/jpeg,image/gif,image/webp">
      <input id="text" type="text" autocomplete="off" placeholder="Escribe..." aria-label="Texto">
      <button id="send" class="icon send" type="submit" aria-label="Enviar" title="Enviar">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>
      </button>
    </form>
  </section>

  <button id="toggle" class="composer-toggle" type="button" aria-label="Escribir o adjuntar" aria-expanded="false" title="Escribir o adjuntar">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="11" rx="2"/><path d="M7 11h.01M11 11h.01M15 11h.01M8 15h8"/></svg>
  </button>
</main>
<script>
(function () {
  var orb = document.getElementById('orb');
  var composer = document.getElementById('composer');
  var toggle = document.getElementById('toggle');
  var form = document.getElementById('form');
  var input = document.getElementById('text');
  var attach = document.getElementById('attach');
  var fileInput = document.getElementById('file');
  var filesBox = document.getElementById('files');

  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var recognition = null;
  var listening = false;
  var micWantsListening = false;
  var committed = '';
  var interim = '';
  var silenceTimer = null;
  var resumeTimer = null;
  var userSpeaking = false;
  var speaking = false;
  var active = null;
  var files = [];
  var errorTimer = null;
  var BRIDGE = window.__VC_MODE__ === 'bridge';
  var bridgeEvents = null;
  var bridgeToken = '';
  try { bridgeToken = new URLSearchParams(window.location.search).get('token') || ''; } catch (error) {}

  var MAX_FILES = 5;
  var MAX_BYTES = 4 * 1024 * 1024;
  var TEXT_EXT = ['.txt', '.md', '.markdown', '.json', '.csv', '.log', '.yml', '.yaml', '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.htm', '.css', '.xml', '.sh'];
  var IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

  if (!Recognition) {
    orb.title = 'Escribe o adjunta un archivo';
  }

  function refresh() {
    document.body.classList.toggle('user-speaking', userSpeaking);
    document.body.classList.toggle('assistant-speaking', speaking);
    document.body.classList.toggle('thinking', Boolean(active) && !speaking && !userSpeaking);
  }

  function flashError() {
    if (errorTimer) clearTimeout(errorTimer);
    document.body.classList.remove('error');
    void document.body.offsetWidth;
    document.body.classList.add('error');
    errorTimer = setTimeout(function () {
      document.body.classList.remove('error');
      errorTimer = null;
    }, 900);
  }

  var speechResolve = null;
  var speechTimer = null;
  var speechDone = Promise.resolve();

  function endSpeech() {
    if (speechTimer) {
      clearTimeout(speechTimer);
      speechTimer = null;
    }
    if (!speechResolve) return;
    var resolve = speechResolve;
    speechResolve = null;
    speaking = false;
    refresh();
    resolve();
    if (BRIDGE && micWantsListening && !active && !listening) scheduleResume();
  }

  function speak(text) {
    endSpeech();
    var value = (text || '').trim();
    if (!value || !('speechSynthesis' in window)) {
      speechDone = Promise.resolve();
      return speechDone;
    }
    try { window.speechSynthesis.cancel(); } catch (error) {}
    speechDone = new Promise(function (resolve) {
      speechResolve = resolve;
      var utter = new SpeechSynthesisUtterance(value);
      utter.lang = 'es-ES';
      utter.onend = endSpeech;
      utter.onerror = endSpeech;
      speaking = true;
      refresh();
      speechTimer = setTimeout(endSpeech, Math.max(5000, value.length * 160));
      try {
        window.speechSynthesis.speak(utter);
      } catch (error) {
        endSpeech();
      }
    });
    return speechDone;
  }

  function cancelActive() {
    if (!active) return;
    var turn = active;
    active = null;
    try { turn.abort.abort(); } catch (error) {}
    if (turn.turnId) {
      try {
        fetch('/voice/cancel', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ turnId: turn.turnId }),
          keepalive: true
        }).catch(function () {});
      } catch (error) {}
    }
    endSpeech();
    try { window.speechSynthesis.cancel(); } catch (error) {}
    refresh();
  }

  function clearSilence() {
    if (silenceTimer) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  }

  function clearResume() {
    if (resumeTimer) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }

  function resetTranscript() {
    committed = '';
    interim = '';
  }

  function currentTranscript() {
    return (committed + ' ' + interim).replace(/\\s+/g, ' ').trim();
  }

  function stopRecognition() {
    clearSilence();
    if (!recognition) {
      listening = false;
      userSpeaking = false;
      refresh();
      return;
    }
    var current = recognition;
    recognition = null;
    listening = false;
    userSpeaking = false;
    current.onend = null;
    current.onresult = null;
    current.onerror = null;
    current.onspeechstart = null;
    current.onspeechend = null;
    try { current.stop(); } catch (error) {}
    try { current.abort(); } catch (error) {}
    refresh();
  }

  function scheduleResume() {
    clearResume();
    if (!micWantsListening || active || listening || speaking) return;
    resumeTimer = setTimeout(function () {
      resumeTimer = null;
      if (micWantsListening && !active && !listening && !speaking) startListening();
    }, 300);
  }

  function startListening() {
    if (!Recognition) {
      openComposer();
      return;
    }
    if (listening || active) return;
    clearResume();
    if (recognition) stopRecognition();
    resetTranscript();
    userSpeaking = false;

    recognition = new Recognition();
    recognition.lang = 'es-ES';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onspeechstart = function () {
      userSpeaking = true;
      refresh();
    };
    recognition.onspeechend = function () {
      userSpeaking = false;
      refresh();
    };
    recognition.onresult = function (event) {
      var got = false;
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var result = event.results[i];
        var transcript = '';
        for (var j = 0; j < result.length; j++) transcript += result[j].transcript;
        transcript = transcript.trim();
        if (!transcript) continue;
        if (result.isFinal) {
          committed = (committed + ' ' + transcript).trim();
          interim = '';
        } else {
          interim = transcript;
        }
        got = true;
      }
      if (!got) return;

      userSpeaking = true;
      refresh();
      clearSilence();
      silenceTimer = setTimeout(function () {
        silenceTimer = null;
        var text = currentTranscript();
        resetTranscript();
        userSpeaking = false;
        if (active) cancelActive();
        if (!text) {
          refresh();
          return;
        }
        micWantsListening = true;
        stopRecognition();
        send(text);
      }, 700);
    };
    recognition.onerror = function (event) {
      if (event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        micWantsListening = false;
        flashError();
      }
    };
    recognition.onend = function () {
      recognition = null;
      listening = false;
      userSpeaking = false;
      refresh();
      if (micWantsListening && active === null) scheduleResume();
    };

    try {
      recognition.start();
      listening = true;
      refresh();
    } catch (error) {
      recognition = null;
      listening = false;
      micWantsListening = false;
      refresh();
    }
  }

  function connectBridge() {
    if (!BRIDGE || bridgeEvents) return;
    bridgeEvents = new EventSource('/bridge/events' + (bridgeToken ? '?token=' + encodeURIComponent(bridgeToken) : ''));
    bridgeEvents.onmessage = function (event) {
      var data = null;
      try { data = JSON.parse(event.data); } catch (error) { data = null; }
      if (!data) return;
      if (data.type === 'say' && typeof data.text === 'string' && data.text.trim()) {
        micWantsListening = true;
        if (listening) stopRecognition();
        speak(data.text);
        return;
      }
      if (data.type === 'listen') {
        micWantsListening = true;
        if (!listening && !active && !speaking) scheduleResume();
      }
    };
  }

  function requestMicPermission() {
    try {
      if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        var ctx = new AudioCtx();
        if (ctx.resume) ctx.resume();
      }
    } catch (error) {}
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      micWantsListening = true;
      startListening();
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      stream.getTracks().forEach(function (track) { track.stop(); });
      micWantsListening = true;
      if (!speaking) startListening();
      else scheduleResume();
    }).catch(function () {
      micWantsListening = false;
      flashError();
    });
  }

  function send(text) {
    text = (text || '').trim();
    if (!text && files.length === 0) return;

    cancelActive();
    if (recognition) stopRecognition();

    var payloadFiles = files.slice();
    files = [];
    input.value = '';
    renderFiles();

    var turn = { abort: new AbortController(), turnId: null };
    active = turn;
    refresh();
    var gotResult = false;

    var body = { text: text };
    if (payloadFiles.length > 0) {
      body.attachments = payloadFiles.map(function (file) {
        return { name: file.name, mime: file.mime, data: file.data };
      });
    }

    if (BRIDGE) {
      refresh();
      var bridgeHeaders = { 'content-type': 'application/json' };
      if (bridgeToken) bridgeHeaders['x-vc-token'] = bridgeToken;
      fetch('/bridge/utterance', {
        method: 'POST',
        headers: bridgeHeaders,
        body: JSON.stringify(body)
      }).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        micWantsListening = true;
        if (!speaking) scheduleResume();
      }).catch(function () {
        flashError();
      });
      return;
    }

    fetch('/voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: turn.abort.signal
    }).then(function (res) {
      var type = res.headers.get('content-type') || '';
      if (!res.ok || type.indexOf('ndjson') === -1) {
        return res.json().catch(function () { return null; }).then(function (data) {
          if (active !== turn) return;
          gotResult = true;
          flashError();
          speak('No pude completar la solicitud.');
          if (data && data.error) console.warn(data.error);
        });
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
          speak(event.text);
          return;
        }
        if (event.type === 'result' || event.type === 'error') {
          gotResult = true;
          if (typeof event.reply === 'string' && event.reply.trim()) {
            speak(event.reply);
          } else if (typeof event.error === 'string') {
            flashError();
            speak('Error: ' + event.error);
          }
        }
      }

      function pump() {
        return reader.read().then(function (chunk) {
          if (chunk.done) {
            if (buffer.trim()) {
              var last = null;
              try { last = JSON.parse(buffer); } catch (error) { last = null; }
              handleEvent(last);
            }
            return;
          }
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
          return pump();
        });
      }

      return pump().then(function () {
        if (active === turn && !gotResult) {
          flashError();
          speak('No pude completar la solicitud.');
        }
      });
    }).catch(function (error) {
      if (error && error.name === 'AbortError') return;
      if (active === turn) {
        flashError();
        speak('No pude contactar el servidor.');
      }
    }).then(function () {
      if (active === turn) active = null;
      refresh();
      var waitSpeech = speechDone;
      waitSpeech.then(function () {
        if (!active && micWantsListening) scheduleResume();
      });
    });
  }

  function renderFiles() {
    filesBox.innerHTML = '';
    filesBox.hidden = files.length === 0;
    files.forEach(function (file, index) {
      var chip = document.createElement('span');
      chip.className = 'chip';
      var label = document.createElement('span');
      label.textContent = file.name;
      chip.appendChild(label);
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'chip-remove';
      remove.setAttribute('aria-label', 'Quitar ' + file.name);
      remove.textContent = '×';
      remove.addEventListener('click', function () {
        files.splice(index, 1);
        renderFiles();
      });
      chip.appendChild(remove);
      filesBox.appendChild(chip);
    });
  }

  function openComposer() {
    composer.classList.add('open');
    toggle.setAttribute('aria-expanded', 'true');
    setTimeout(function () { input.focus(); }, 40);
  }

  function closeComposer() {
    composer.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  }

  function isAllowed(file) {
    var mime = (file.type || '').toLowerCase();
    if (mime.indexOf('text/') === 0) return true;
    if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].indexOf(mime) >= 0) return true;
    var name = (file.name || '').toLowerCase();
    var dot = name.lastIndexOf('.');
    var ext = dot >= 0 ? name.slice(dot) : '';
    if (!mime) return TEXT_EXT.indexOf(ext) >= 0 || IMAGE_EXT.indexOf(ext) >= 0;
    return false;
  }

  orb.addEventListener('click', function () {
    if (speaking) {
      endSpeech();
      try { window.speechSynthesis.cancel(); } catch (error) {}
    }
    if (active) {
      cancelActive();
      micWantsListening = true;
      startListening();
      return;
    }
    if (listening) {
      micWantsListening = false;
      stopRecognition();
      return;
    }
    micWantsListening = true;
    startListening();
  });

  toggle.addEventListener('click', function () {
    if (composer.classList.contains('open')) closeComposer();
    else openComposer();
  });

  attach.addEventListener('click', function () {
    fileInput.click();
  });

  fileInput.addEventListener('change', function () {
    var picked = Array.prototype.slice.call(fileInput.files || []);
    fileInput.value = '';
    picked.forEach(function (file) {
      if (files.length >= MAX_FILES || file.size > MAX_BYTES || !isAllowed(file)) {
        flashError();
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var data = String(reader.result || '');
        var comma = data.indexOf(',');
        if (comma >= 0) data = data.slice(comma + 1);
        files.push({ name: file.name, mime: file.type || '', data: data });
        renderFiles();
      };
      reader.onerror = function () { flashError(); };
      reader.readAsDataURL(file);
    });
    openComposer();
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var text = input.value.trim();
    if (!text && files.length === 0) return;
    if (listening) micWantsListening = true;
    stopRecognition();
    send(text);
    closeComposer();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeComposer();
  });

  if (BRIDGE) {
    connectBridge();
    requestMicPermission();
  }

  refresh();
})();
</script>
</body>
</html>
`;

export const DEMO_PAGE = DEMO_PAGE_TEMPLATE;

/** Devuelve la página en modo `worker` (demo con Kilo) o `bridge` (voz en vivo con Buffy). */
export function renderDemoPage(mode: 'worker' | 'bridge' = 'worker'): string {
  return DEMO_PAGE_TEMPLATE.replace("'__VC_MODE__'", `'${mode}'`);
}
