const orb = document.getElementById('orb');
const composer = document.getElementById('composer');
const toggle = document.getElementById('toggle');
const form = document.getElementById('form');
const input = document.getElementById('text');
const attach = document.getElementById('attach');
const fileInput = document.getElementById('file');
const filesBox = document.getElementById('files');
const setup = document.getElementById('setup');
const setupForm = document.getElementById('setup-form');
const serverInput = document.getElementById('server');
const passwordInput = document.getElementById('password');
const setupError = document.getElementById('setup-error');
const setupSubmit = document.getElementById('setup-submit');
const setupCancel = document.getElementById('setup-cancel');

const MAX_FILES = 5;
const MAX_BYTES = 4 * 1024 * 1024;
const TEXT_EXT = ['.txt', '.md', '.markdown', '.json', '.csv', '.log', '.yml', '.yaml', '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.htm', '.css', '.xml', '.sh'];
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const WebRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let base = '';
let code = '';
let configSaved = false;
let setupOpen = false;
let retryTimer = null;
let source = null;
let connected = false;

let listening = false;
let micWantsListening = false;
let userSpeaking = false;
let speaking = false;
let active = false;
let speechSeq = 0;
let speechResolve = null;
let speechTimer = null;
let silenceTimer = null;
let resumeTimer = null;
let errorTimer = null;
let recognition = null;
let interim = '';
let committed = '';
let files = [];

/* ---------- almacenamiento (puede no estar disponible en WebView file://) ---------- */

function storeGet(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch (error) {
    return '';
  }
}

function storeSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {}
}

/* ---------- estado visual ---------- */

function refresh() {
  document.body.classList.toggle('user-speaking', userSpeaking);
  document.body.classList.toggle('assistant-speaking', speaking);
  document.body.classList.toggle('thinking', active && !speaking && !userSpeaking);
  document.body.classList.toggle('disconnected', Boolean(base) && !connected && !setupOpen);
}

function flashError() {
  if (errorTimer) clearTimeout(errorTimer);
  document.body.classList.remove('error');
  void document.body.offsetWidth;
  document.body.classList.add('error');
  errorTimer = setTimeout(() => {
    document.body.classList.remove('error');
    errorTimer = null;
  }, 900);
}

/* ---------- voz del asistente (speechSynthesis) ---------- */

function estimateSpeechMs(value) {
  return Math.max(5000, value.length * 170);
}

function cancelSpeech() {
  speechSeq += 1;
  if (speechTimer) {
    clearTimeout(speechTimer);
    speechTimer = null;
  }
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch (error) {}
  const resolve = speechResolve;
  speechResolve = null;
  if (speaking || resolve) {
    speaking = false;
    refresh();
  }
  if (resolve) resolve();
}

function speak(text) {
  const value = (text || '').trim();
  cancelSpeech();
  if (!value) return;
  const seq = speechSeq;
  speaking = true;
  refresh();
  const finish = () => {
    if (seq !== speechSeq) return;
    if (speechTimer) {
      clearTimeout(speechTimer);
      speechTimer = null;
    }
    const resolve = speechResolve;
    speechResolve = null;
    speaking = false;
    refresh();
    if (resolve) resolve();
    if (micWantsListening && !listening && !active) scheduleResume(200);
  };
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (error) {}
    const utter = new SpeechSynthesisUtterance(value);
    utter.lang = 'es-ES';
    utter.onend = finish;
    utter.onerror = finish;
    try {
      window.speechSynthesis.speak(utter);
    } catch (error) {
      finish();
      return;
    }
  } else {
    finish();
    return;
  }
  speechTimer = setTimeout(finish, estimateSpeechMs(value));
}

/* ---------- micrófono (Web Speech API) ---------- */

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
  interim = '';
  committed = '';
}

function currentTranscript() {
  return (committed + ' ' + interim).replace(/\s+/g, ' ').trim();
}

function scheduleResume(delay) {
  clearResume();
  if (!micWantsListening || listening || speaking || active || !connected) return;
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    if (micWantsListening && !listening && !speaking && !active && connected) startListening();
  }, delay === undefined ? 250 : delay);
}

function webStop() {
  clearSilence();
  clearResume();
  const current = recognition;
  recognition = null;
  listening = false;
  userSpeaking = false;
  refresh();
  if (!current) return;
  current.onend = null;
  current.onresult = null;
  current.onerror = null;
  current.onspeechstart = null;
  current.onspeechend = null;
  try {
    current.stop();
  } catch (error) {}
  try {
    current.abort();
  } catch (error) {}
}

function finalizeWebTurn() {
  clearSilence();
  const text = currentTranscript();
  resetTranscript();
  userSpeaking = false;
  if (!text) {
    refresh();
    return;
  }
  micWantsListening = true;
  webStop();
  send(text);
}

function webStart() {
  if (!WebRecognition || !connected) {
    listening = false;
    refresh();
    return;
  }
  if (listening || speaking) return;
  clearResume();
  if (recognition) webStop();
  resetTranscript();
  userSpeaking = false;
  recognition = new WebRecognition();
  recognition.lang = 'es-ES';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onspeechstart = () => {
    userSpeaking = true;
    refresh();
  };
  recognition.onspeechend = () => {
    userSpeaking = false;
    refresh();
  };
  recognition.onresult = (event) => {
    let got = false;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      let transcript = '';
      for (let j = 0; j < result.length; j++) transcript += result[j].transcript;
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
    silenceTimer = setTimeout(() => {
      silenceTimer = null;
      finalizeWebTurn();
    }, 700);
  };
  recognition.onerror = (event) => {
    if (!event || event.error === 'aborted' || event.error === 'no-speech') return;
    if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'].indexOf(event.error) >= 0) {
      micWantsListening = false;
      flashError();
    }
  };
  recognition.onend = () => {
    recognition = null;
    listening = false;
    userSpeaking = false;
    refresh();
    if (micWantsListening && !active && !speaking) scheduleResume(250);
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

function startListening() {
  if (!connected) return;
  webStart();
}

function stopListening() {
  webStop();
}

/* ---------- conexión con el puente de voz (Freebuff + MCP voice-connector) ---------- */

function parseServerInput(raw) {
  let value = (raw || '').trim();
  if (!value) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const host = value.split('/')[0].split(':')[0].toLowerCase();
    const local = host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.endsWith('.local');
    value = (local ? 'http://' : 'https://') + value;
  }
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  if (!url.port && url.protocol === 'http:') url.port = '3012';
  const basePath = url.pathname.replace(/\/+$/, '');
  return url.origin + (basePath === '/' ? '' : basePath);
}

function connectError(status) {
  if (status === 401 || status === 403) return 'Código incorrecto.';
  return 'No se pudo conectar con el puente de Freebuff. Revisa la dirección y que el MCP voice-connector esté en marcha.';
}

function tokenHeaders(extra) {
  const headers = extra || {};
  if (code) headers['x-vc-token'] = code;
  return headers;
}

async function probe(url, token) {
  const headers = token ? { 'x-vc-token': token } : {};
  let timer = null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      if (controller) controller.abort();
      resolve({ ok: false, status: 0 });
    }, 8000);
  });
  const request = fetch(url + '/bridge/info', {
    headers,
    cache: 'no-store',
    signal: controller ? controller.signal : undefined,
  })
    .then(async (res) => {
      if (!res.ok) return { ok: false, status: res.status };
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true || data.role !== 'voice-bridge') return { ok: false, status: 0 };
      return { ok: true, status: res.status };
    })
    .catch(() => ({ ok: false, status: 0 }));
  try {
    return await Promise.race([request, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function stopRetry() {
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setInterval(async () => {
    if (!base || connected) return;
    const check = await probe(base, code);
    if (!check.ok) return;
    stopRetry();
    openEvents();
    if (setupOpen && configSaved) {
      hideSetup();
      void startVoiceSession();
    }
  }, 2500);
}

function closeEvents() {
  const current = source;
  source = null;
  connected = false;
  if (!current) {
    refresh();
    return;
  }
  current.onopen = null;
  current.onmessage = null;
  current.onerror = null;
  try {
    current.close();
  } catch (error) {}
  refresh();
}

function handleBridgeEvent(data) {
  if (!data || typeof data !== 'object') return;
  if (data.type === 'say' && typeof data.text === 'string' && data.text.trim()) {
    micWantsListening = true;
    if (listening) stopListening();
    speak(data.text);
    return;
  }
  if (data.type === 'listen') {
    micWantsListening = true;
    if (!listening && !speaking && !active) scheduleResume(120);
  }
}

function openEvents() {
  closeEvents();
  if (!base) return;
  const url = base + '/bridge/events' + (code ? '?token=' + encodeURIComponent(code) : '');
  let es;
  try {
    es = new EventSource(url);
  } catch (error) {
    flashError();
    scheduleRetry();
    return;
  }
  source = es;
  es.onopen = () => {
    if (source !== es) return;
    connected = true;
    refresh();
  };
  es.onmessage = (event) => {
    if (source !== es) return;
    let data = null;
    try {
      data = JSON.parse(event.data);
    } catch (error) {
      data = null;
    }
    handleBridgeEvent(data);
  };
  es.onerror = () => {
    if (source !== es) return;
    connected = false;
    refresh();
    if (es.readyState === 2) {
      closeEvents();
      scheduleRetry();
    }
  };
  refresh();
}

async function startVoiceSession() {
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices();
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
    }
  } catch (error) {
    // Sin micrófono la app sigue sirviendo con texto y adjuntos.
  }
  micWantsListening = true;
  if (!speaking) scheduleResume(80);
}

/* ---------- pantalla de conexión ---------- */

function setSetupError(message) {
  setupError.textContent = message || '';
}

function showSetup(message, allowCancel) {
  setupOpen = true;
  setup.hidden = false;
  requestAnimationFrame(() => setup.classList.add('open'));
  serverInput.value = base || '';
  passwordInput.value = code || '';
  setSetupError(message);
  setupCancel.hidden = !allowCancel;
  if (listening) {
    micWantsListening = false;
    stopListening();
  }
  if (speaking) cancelSpeech();
  closeEvents();
  refresh();
}

function hideSetup() {
  stopRetry();
  setupOpen = false;
  setup.classList.remove('open');
  setup.hidden = true;
  refresh();
}

setupCancel.addEventListener('click', () => {
  if (!configSaved) return;
  hideSetup();
  if (base) {
    openEvents();
    micWantsListening = true;
    scheduleResume(150);
  }
});

setupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = parseServerInput(serverInput.value);
  const token = (passwordInput.value || '').trim();
  if (!url) {
    setSetupError('Escribe una dirección válida, por ejemplo http://192.168.1.50:3012.');
    return;
  }
  setSetupError('');
  setupSubmit.disabled = true;
  setupSubmit.textContent = 'Conectando…';
  const check = await probe(url, token);
  setupSubmit.disabled = false;
  setupSubmit.textContent = 'Conectar';
  if (!check.ok) {
    setSetupError(connectError(check.status));
    return;
  }
  stopRetry();
  base = url;
  code = token;
  configSaved = true;
  storeSet('vc_bridge', base);
  storeSet('vc_bridge_code', code);
  openEvents();
  hideSetup();
  void startVoiceSession();
});

/* ---------- envío de frases al puente ---------- */

function send(text) {
  text = (text || '').trim();
  if (!text && files.length === 0) return;
  if (!base || !connected) {
    showSetup(base ? 'Sin conexión con el puente de Freebuff.' : '', configSaved);
    return;
  }
  if (speaking) cancelSpeech();
  if (listening) stopListening();
  const payload = files.slice();
  files = [];
  input.value = '';
  renderFiles();
  const body = { text };
  if (payload.length > 0) {
    body.attachments = payload.map((file) => ({ name: file.name, mime: file.mime, data: file.data }));
  }
  micWantsListening = true;
  void postUtterance(body);
}

async function postUtterance(body) {
  active = true;
  refresh();
  try {
    const res = await fetch(base + '/bridge/utterance', {
      method: 'POST',
      headers: tokenHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let message = '';
      try {
        const data = await res.json();
        if (data && typeof data.error === 'string') message = data.error;
      } catch (error) {}
      throw new Error(message || 'HTTP ' + res.status);
    }
  } catch (error) {
    flashError();
    console.warn('[voice-connector] error:', error);
  } finally {
    active = false;
    refresh();
    if (micWantsListening && !speaking) scheduleResume(200);
  }
}

/* ---------- adjuntos y compositor ---------- */

function renderFiles() {
  filesBox.innerHTML = '';
  filesBox.hidden = files.length === 0;
  files.forEach((file, index) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const label = document.createElement('span');
    label.textContent = file.name;
    chip.appendChild(label);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chip-remove';
    remove.setAttribute('aria-label', 'Quitar ' + file.name);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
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
  setTimeout(() => input.focus(), 40);
}

function closeComposer() {
  composer.classList.remove('open');
  toggle.setAttribute('aria-expanded', 'false');
}

function isAllowed(file) {
  const mime = (file.type || '').toLowerCase();
  if (mime.indexOf('text/') === 0) return true;
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].indexOf(mime) >= 0) return true;
  const name = (file.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot) : '';
  if (!mime) return TEXT_EXT.indexOf(ext) >= 0 || IMAGE_EXT.indexOf(ext) >= 0;
  return false;
}

/* ---------- eventos de la interfaz ---------- */

let pressTimer = null;
let longPressed = false;

orb.addEventListener('pointerdown', () => {
  longPressed = false;
  if (!configSaved) return;
  pressTimer = setTimeout(() => {
    pressTimer = null;
    longPressed = true;
    showSetup('', true);
  }, 700);
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((name) => {
  orb.addEventListener(name, () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  });
});

orb.addEventListener('click', () => {
  if (longPressed) {
    longPressed = false;
    return;
  }
  if (setupOpen) return;
  if (speaking) {
    cancelSpeech();
    micWantsListening = true;
    scheduleResume(150);
    return;
  }
  if (listening) {
    micWantsListening = false;
    stopListening();
    return;
  }
  if (!WebRecognition) {
    openComposer();
    return;
  }
  if (!connected) {
    showSetup('Sin conexión con el puente de Freebuff.', configSaved);
    return;
  }
  micWantsListening = true;
  startListening();
});

toggle.addEventListener('click', () => {
  if (composer.classList.contains('open')) closeComposer();
  else openComposer();
});

attach.addEventListener('click', () => {
  fileInput.click();
});

fileInput.addEventListener('change', () => {
  const picked = Array.prototype.slice.call(fileInput.files || []);
  fileInput.value = '';
  picked.forEach((file) => {
    if (files.length >= MAX_FILES || file.size > MAX_BYTES || !isAllowed(file)) {
      flashError();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      let data = String(reader.result || '');
      const comma = data.indexOf(',');
      if (comma >= 0) data = data.slice(comma + 1);
      files.push({ name: file.name, mime: file.type || '', data });
      renderFiles();
    };
    reader.onerror = () => flashError();
    reader.readAsDataURL(file);
  });
  openComposer();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text && files.length === 0) return;
  closeComposer();
  input.blur();
  send(text);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeComposer();
});

/* ---------- arranque ---------- */

function updateViewport() {
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--app-height', Math.round(height) + 'px');
}

async function init() {
  updateViewport();
  window.addEventListener('resize', updateViewport);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', updateViewport);
  if (!WebRecognition) orb.title = 'Escribe o adjunta un archivo';

  const savedBase = storeGet('vc_bridge');
  const savedCode = storeGet('vc_bridge_code');
  refresh();

  if (!savedBase) {
    showSetup('', false);
    return;
  }
  base = savedBase;
  code = savedCode;
  configSaved = true;
  const check = await probe(base, code);
  if (check.ok) {
    openEvents();
    hideSetup();
    void startVoiceSession();
    return;
  }
  showSetup(connectError(check.status), true);
  scheduleRetry();
}

void init();
