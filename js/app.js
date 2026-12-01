/**
 * app.js - connects camera, MediaPipe face landmarks, detector, alerts, history
 * and the emergency screen to the page.
 */
import { DriverMonitor, OVERLAY_IDX } from './detector.js';
import { Alerts } from './alerts.js';
import * as store from './store.js';
import * as notify from './notify.js';
import { makeLandmarks, SIM_KINDS } from './synthetic.js';

const $ = (id) => document.getElementById(id);

const VISION_JS = new URL('../vendor/vision_bundle.mjs', import.meta.url).href;
const WASM_DIR = new URL('../vendor/wasm', import.meta.url).href;
const MODEL_LOCAL = new URL('../models/face_landmarker.task', import.meta.url).href;   // optional offline copy
const MODEL_GOOGLE = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const alerts = new Alerts();

const S = {
  running: false, loopOn: false, stream: null, landmarker: null, delegate: '',
  monitor: null, logger: new store.EventLogger(),
  sim: null, simMonitor: null, simLogger: null,
  lastVT: -1, lastUI: 0, lastBright: 0, lowLight: false,
  lastCriticalAt: 0, detectErrors: 0, rebuilding: false, wake: null,
};

// ------------------------------------------------------------------ text
const BANNER = {
  NORMAL: ['Driver is alert', 'Eyes open, looking at the road'],
  CALIBRATING: ['Calibrating…', 'Look straight at the road, eyes open'],
  DROWSY: ['DROWSINESS ALERT', 'Eyes closed too long. Take a break!'],
  HEAD_DOWN: ['HEAD DOWN ALERT', 'Keep your head up'],
  DISTRACTED: ['Looking away', 'Keep your eyes on the road'],
  YAWNING: ['Yawning detected', 'Consider taking a break'],
  TIRED: ['Signs of tiredness', 'Eyes closing often. Take a break soon'],
  NO_FACE: ['Driver not visible', 'Face the camera'],
};
const HIST_LABEL = {
  DROWSY: 'Drowsy', HEAD_DOWN: 'Head down', DISTRACTED: 'Looking away', YAWNING: 'Yawning',
  TIRED: 'Tired', NO_FACE: 'Face not visible', CRITICAL: 'Emergency',
};

// ------------------------------------------------------------------ settings
function makeMonitor() {
  const s = store.loadSettings();
  return new DriverMonitor({
    eyesClosedSec: Number(s.eyesClosedSec) || 1.5,
    headDownDev: Number(s.headDownDev) || 0.08,
    headYawDev: Number(s.headYawDev) || 0.14,
  });
}

function applyAlertOptions() {
  const s = store.loadSettings();
  alerts.setOptions({ sound: s.optSound, voice: s.optVoice, vibrate: s.optVibrate });
}

function fillSettingsForm() {
  const s = store.loadSettings();
  $('fName').value = s.name;
  $('fPhone').value = s.phone;
  $('fTgToken').value = s.tgToken;
  $('fTgChat').value = s.tgChat;
  $('fSound').checked = !!s.optSound;
  $('fVoice').checked = !!s.optVoice;
  $('fVibrate').checked = !!s.optVibrate;
  $('fEyes').value = s.eyesClosedSec;
  $('fDown').value = s.headDownDev;
  $('fYaw').value = s.headYawDev;
}

$('settingsForm').addEventListener('submit', (e) => {
  e.preventDefault();
  store.saveSettings({
    name: $('fName').value.trim() || 'Driver',
    phone: $('fPhone').value.trim(),
    tgToken: $('fTgToken').value.trim(),
    tgChat: $('fTgChat').value.trim(),
    optSound: $('fSound').checked,
    optVoice: $('fVoice').checked,
    optVibrate: $('fVibrate').checked,
    eyesClosedSec: Number($('fEyes').value) || 1.5,
    headDownDev: Number($('fDown').value) || 0.08,
    headYawDev: Number($('fYaw').value) || 0.14,
  });
  applyAlertOptions();
  if (S.monitor) {   // apply the new sensitivity to the running monitor
    const s = store.loadSettings();
    Object.assign(S.monitor.cfg, { eyesClosedSec: s.eyesClosedSec, headDownDev: s.headDownDev, headYawDev: s.headYawDev });
  }
  const msg = $('saveMsg');
  msg.hidden = false;
  setTimeout(() => { msg.hidden = true; }, 2000);
});

// ------------------------------------------------------------------ tabs
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.navbtn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'history') renderHistory();
}
document.querySelectorAll('.navbtn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ------------------------------------------------------------------ history
function renderHistory() {
  const sum = store.summary();
  $('hTotal').textContent = sum.total;
  $('hDrowsy').textContent = (sum.byStatus.DROWSY || 0) + (sum.byStatus.HEAD_DOWN || 0);
  $('hCritical').textContent = sum.byStatus.CRITICAL || 0;
  const list = $('eventList');
  list.textContent = '';
  const events = store.getEvents(100);
  $('eventEmpty').hidden = events.length > 0;
  for (const e of events) {
    const li = document.createElement('li');
    li.className = 'l' + e.level;
    const top = document.createElement('div');
    top.className = 'ev-top';
    const a = document.createElement('span');
    a.textContent = HIST_LABEL[e.status] || e.status;
    const b = document.createElement('span');
    b.className = 'ev-time';
    b.textContent = new Date(e.ts).toLocaleString('en-IN', { hour12: true });
    top.append(a, b);
    li.append(top);
    const bits = [];
    if (e.ear != null) bits.push('EAR ' + e.ear.toFixed(2));
    if (e.lat != null) bits.push(`GPS ${e.lat.toFixed(4)}, ${e.lon.toFixed(4)}`);
    if (e.note) bits.push(e.note);
    if (bits.length) {
      const n = document.createElement('div');
      n.className = 'ev-note';
      n.textContent = bits.join(' · ');
      li.append(n);
    }
    list.append(li);
  }
}

$('btnClear').addEventListener('click', () => {
  if (confirm('Delete all saved alerts?')) { store.clearEvents(); renderHistory(); }
});
$('btnCsv').addEventListener('click', () => {
  const blob = new Blob([store.toCSV()], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'driver_alert_history.csv';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ------------------------------------------------------------------ face model
async function pickModel() {
  try {
    const r = await fetch(MODEL_LOCAL, { method: 'HEAD' });
    if (r.ok) return MODEL_LOCAL;
  } catch (e) { /* use the online copy */ }
  return MODEL_GOOGLE;
}

async function buildLandmarker(delegate) {
  const vision = await import(VISION_JS);
  const fileset = await vision.FilesetResolver.forVisionTasks(WASM_DIR);
  const modelAssetPath = await pickModel();
  S.landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
  });
  S.delegate = delegate;
}

async function ensureLandmarker() {
  if (S.landmarker) return;
  try { await buildLandmarker('GPU'); }
  catch (e) { console.warn('GPU not available, using CPU', e); await buildLandmarker('CPU'); }
}

async function rebuildOnCpu() {
  if (S.rebuilding) return;
  S.rebuilding = true;
  try { S.landmarker = null; await buildLandmarker('CPU'); S.detectErrors = 0; }
  catch (e) { setVideoMsg('Face model failed to run on this phone.'); }
  S.rebuilding = false;
}

// ------------------------------------------------------------------ camera
function setVideoMsg(text) {
  const el = $('videoMsg');
  el.textContent = text || '';
  el.classList.toggle('hide', !text);
}

function cameraErrorText(e) {
  if (!navigator.mediaDevices) return 'Camera needs a secure page (https). Open the https link of this app.';
  switch (e && e.name) {
    case 'NotAllowedError': return 'Camera permission was denied. Allow the camera for this site in the browser settings, then tap Start again.';
    case 'NotFoundError': return 'No camera found on this device.';
    case 'NotReadableError': return 'The camera is being used by another app. Close it and try again.';
    default: return 'Could not start the camera: ' + (e && e.message ? e.message : e);
  }
}

async function requestWakeLock() {
  try { if ('wakeLock' in navigator) S.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.running) requestWakeLock();
});

async function startMonitoring() {
  await alerts.unlock();
  applyAlertOptions();
  setVideoMsg('Starting camera…');
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
    });
  } catch (e) {
    setVideoMsg(cameraErrorText(e));
    return;
  }
  video.srcObject = S.stream;
  try { await video.play(); } catch (e) { /* autoplay handled by muted + playsinline */ }

  setVideoMsg('Loading face model… (first time needs internet)');
  try { await ensureLandmarker(); }
  catch (e) {
    console.error(e);
    stopCamera();
    setVideoMsg('Could not load the face model. Check the internet connection (needed only the first time) and try again.');
    return;
  }
  setVideoMsg('');
  S.monitor = makeMonitor();
  S.logger = new store.EventLogger();
  S.running = true;
  S.lastVT = -1;
  $('btnStart').textContent = 'Stop monitoring';
  requestWakeLock();
  notify.getLocation(15000);   // asks for the location permission now, not during an emergency
  startLoop();
}

function stopCamera() {
  if (S.stream) { S.stream.getTracks().forEach((t) => t.stop()); S.stream = null; }
  video.srcObject = null;
}

function stopMonitoring() {
  S.running = false;
  stopCamera();
  try { if (S.wake) S.wake.release(); } catch (e) { /* ignore */ }
  S.wake = null;
  $('btnStart').textContent = 'Start monitoring';
  if (!S.sim) { setVideoMsg('Camera is off'); showIdle(); }
}

$('btnStart').addEventListener('click', () => (S.running ? stopMonitoring() : startMonitoring()));
$('btnCalib').addEventListener('click', () => { if (S.monitor) S.monitor.resetCalibration(); });

// ------------------------------------------------------------------ simulation (demo without a face)
async function startSim(kind) {
  const k = SIM_KINDS[kind];
  if (!k) return;
  await alerts.unlock();
  applyAlertOptions();
  S.simMonitor = makeMonitor();
  S.simMonitor.setBaselineFrom(makeLandmarks({}), 640, 480);
  S.simLogger = new store.EventLogger();
  S.sim = { ...k, until: performance.now() / 1000 + k.seconds };
  $('simTag').hidden = false;
  if (!S.running) setVideoMsg('Simulation: ' + k.label);
  showTab('monitor');
  startLoop();
}

function endSim() {
  S.sim = null;
  S.simMonitor = null;
  $('simTag').hidden = true;
  alerts.handle({ alertLevel: 0 }, performance.now());
  if (S.running) {
    const old = S.monitor, fresh = makeMonitor();   // keep calibration, clear old timers
    Object.assign(fresh, { earThreshold: old.earThreshold, baseYaw: old.baseYaw, basePitch: old.basePitch, calibrated: old.calibrated });
    S.monitor = fresh;
  } else {
    setVideoMsg('Camera is off');
    showIdle();
    octx.clearRect(0, 0, overlay.width, overlay.height);
  }
  renderHistory();
}

document.querySelectorAll('.sim').forEach((b) => b.addEventListener('click', () => startSim(b.dataset.sim)));
$('btnTestSound').addEventListener('click', () => { applyAlertOptions(); alerts.test(); });

// ------------------------------------------------------------------ main loop
function startLoop() {
  if (S.loopOn) return;
  S.loopOn = true;
  requestAnimationFrame(tick);
}

const bCanvas = document.createElement('canvas');
bCanvas.width = 32; bCanvas.height = 24;
const bctx = bCanvas.getContext('2d', { willReadFrequently: true });
function sampleBrightness() {
  bctx.drawImage(video, 0, 0, 32, 24);
  const d = bctx.getImageData(0, 0, 32, 24).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4);
}

function tick() {
  if (!S.running && !S.sim) { S.loopOn = false; return; }
  requestAnimationFrame(tick);
  const nowMs = performance.now();
  const now = nowMs / 1000;

  let lm = null, w = 640, h = 480, monitor = S.monitor, logger = S.logger, simulated = false;
  if (S.sim) {
    if (now >= S.sim.until) { endSim(); return; }
    monitor = S.simMonitor; logger = S.simLogger; simulated = true;
    lm = makeLandmarks(S.sim.face, 640, 480);
  } else {
    if (video.readyState < 2 || video.currentTime === S.lastVT || !S.landmarker) return;
    S.lastVT = video.currentTime;
    w = video.videoWidth; h = video.videoHeight;
    try {
      const res = S.landmarker.detectForVideo(video, nowMs);
      lm = (res.faceLandmarks && res.faceLandmarks[0]) || null;
    } catch (e) {
      console.warn('detect error', e);
      if (++S.detectErrors >= 3 && S.delegate === 'GPU') rebuildOnCpu();
      return;
    }
    if (nowMs - S.lastBright > 500) {
      S.lastBright = nowMs;
      try { S.lowLight = sampleBrightness() < 45; } catch (e) { /* ignore */ }
      $('lowlight').hidden = !S.lowLight;
    }
  }

  const r = monitor.update(lm, w, h, now);
  alerts.handle(r, nowMs);
  if (logger.handle(r, simulated ? 'SIMULATED' : '')) renderHistoryIfVisible();
  if (r.alertLevel >= 3) maybeCritical(r, simulated);
  if (simulated) octx.clearRect(0, 0, overlay.width, overlay.height);   // no fake dots on the video
  else drawOverlay(lm, w, h, r);
  updateUI(r, nowMs, simulated);
}

function drawOverlay(lm, w, h, r) {
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  octx.clearRect(0, 0, w, h);
  if (!lm) return;
  octx.fillStyle = r.alertLevel >= 2 ? '#F87171' : r.alertLevel === 1 ? '#FBBF24' : '#4ADE80';
  const rad = Math.max(2, w / 200);
  for (const i of OVERLAY_IDX) {
    octx.beginPath();
    octx.arc(lm[i].x * w, lm[i].y * h, rad, 0, Math.PI * 2);
    octx.fill();
  }
}

function showIdle() {
  const b = $('banner');
  b.className = 'banner idle';
  $('bannerTitle').textContent = 'Ready';
  $('bannerSub').textContent = 'Tap Start monitoring';
  $('calibBar').hidden = true;
  for (const id of ['mEar', 'mMar', 'mPerclos', 'mHead', 'mClosed']) $(id).textContent = '-';
}

function updateUI(r, nowMs, simulated) {
  if (nowMs - S.lastUI < 150) return;
  S.lastUI = nowMs;
  const [title, sub] = BANNER[r.status] || [r.status, ''];
  const b = $('banner');
  b.className = 'banner ' + (r.status === 'CALIBRATING' ? 'calib' : 'lvl' + r.alertLevel);
  $('bannerTitle').textContent = title;
  $('bannerSub').textContent = simulated ? sub + ' (simulation)' : sub;
  $('calibBar').hidden = r.status !== 'CALIBRATING';
  $('calibFill').style.width = Math.round((r.calibProgress || 0) * 100) + '%';
  $('mEar').textContent = r.faceFound ? r.ear.toFixed(2) : '-';
  $('mMar').textContent = r.faceFound ? r.mar.toFixed(2) : '-';
  $('mPerclos').textContent = r.calibrated ? Math.round(r.perclos * 100) + '%' : '-';
  $('mHead').textContent = r.faceFound ? r.headPose : '-';
  $('mClosed').textContent = r.faceFound ? r.eyesClosedSec.toFixed(1) + ' s' : '-';
  $('mCount').textContent = `${r.drowsyEvents} / ${r.yawnCount}`;
}

function renderHistoryIfVisible() {
  if ($('tab-history').classList.contains('active')) renderHistory();
}

// ------------------------------------------------------------------ emergency (alert level 3)
function maybeCritical(r, simulated) {
  const t = Date.now();
  if (t - S.lastCriticalAt < 60000) return;      // at most one emergency message per minute
  S.lastCriticalAt = t;
  handleCritical(r, simulated);
}

function showEmergency({ msg = '', phone = '', notes = [], pending = false }) {
  $('emergency').hidden = false;
  $('emMsg').textContent = pending ? 'Getting your location…' : msg;
  $('emStatus').textContent = notes.join(' · ');
  const hasPhone = !!notify.normalizePhone(phone);
  $('emButtons').hidden = !hasPhone || pending;
  $('emNoPhone').hidden = hasPhone || pending;
  if (hasPhone && !pending) {
    $('emSms').href = notify.smsLink(phone, msg);
    $('emWa').href = notify.whatsappLink(phone, msg);
    $('emCall').href = notify.callLink(phone);
  }
}

async function handleCritical(r, simulated) {
  const s = store.loadSettings();
  showEmergency({ pending: true });
  const loc = await notify.getLocation(8000);
  const msg = notify.buildMessage(s, r.status, loc, simulated);
  const notes = [];
  if (s.tgToken && s.tgChat) {
    try { await notify.sendTelegram(s.tgToken, s.tgChat, msg); notes.push('Telegram message sent'); }
    catch (e) { notes.push('Telegram failed (' + e.message + ')'); }
  }
  notes.push(loc ? `GPS accuracy ${Math.round(loc.acc)} m` : 'GPS location unavailable');
  store.addEvent({
    status: 'CRITICAL', level: 3, ear: r.ear, mar: r.mar, perclos: r.perclos,
    lat: loc ? loc.lat : null, lon: loc ? loc.lon : null,
    note: (simulated ? 'SIMULATED. ' : '') + 'Emergency message prepared. ' + notes.join('; '),
  });
  renderHistoryIfVisible();
  showEmergency({ msg, phone: s.phone, notes });
}

$('emOk').addEventListener('click', () => { $('emergency').hidden = true; });

// ------------------------------------------------------------------ app install, offline, startup
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  $('btnInstall').hidden = false;
});
$('btnInstall').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('btnInstall').hidden = true;
});

function updateNet() {
  const chip = $('netChip');
  chip.textContent = navigator.onLine ? 'online' : 'offline';
  chip.classList.toggle('off', !navigator.onLine);
}
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('service worker', e));
}

fillSettingsForm();
applyAlertOptions();
updateNet();
showIdle();
renderHistory();

// handy hooks for automatic tests
window.__driverAlert = { S, startSim, handleCritical, store };
