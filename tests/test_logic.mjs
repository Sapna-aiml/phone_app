// Run:  node tests/test_logic.mjs
// Tests the detection logic, storage and message helpers WITHOUT a camera or browser.
import { DriverMonitor, IDX, eyeAspectRatio, mouthAspectRatio, headRatios } from '../js/detector.js';
import { makeLandmarks } from '../js/synthetic.js';

// minimal localStorage so store.js works in Node
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const store = await import('../js/store.js');
const notify = await import('../js/notify.js');

const W = 640, H = 480;
let failed = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra ? '   ' + extra : ''));
  if (!cond) failed++;
}
const P = (lm) => (i) => [lm[i].x * W, lm[i].y * H];

function monitorReady() {
  const m = new DriverMonitor();
  m.setBaselineFrom(makeLandmarks({}), W, H);
  return m;
}
function runFor(m, seconds, face, { fps = 15, t0 = 0 } = {}) {
  const lm = makeLandmarks(face);
  let r;
  const n = Math.round(seconds * fps);
  for (let i = 0; i <= n; i++) r = m.update(lm, W, H, t0 + i / fps);
  return r;
}

console.log('--- EAR / MAR ---');
{
  const open = makeLandmarks({ eyeOpen: 0.30 }), closed = makeLandmarks({ eyeOpen: 0.10 });
  const e1 = eyeAspectRatio(IDX.rightEye.map(P(open))), e2 = eyeAspectRatio(IDX.rightEye.map(P(closed)));
  check('EAR open about 0.30', Math.abs(e1 - 0.30) < 0.02, e1.toFixed(3));
  check('EAR closed is smaller', e2 < e1 && Math.abs(e2 - 0.10) < 0.02, e2.toFixed(3));
  const mar = mouthAspectRatio(IDX.mouth.map(P(makeLandmarks({ mouthOpen: 0.05 }))));
  const mar2 = mouthAspectRatio(IDX.mouth.map(P(makeLandmarks({ mouthOpen: 0.9 }))));
  check('MAR closed small, yawn large', mar < 0.2 && mar2 > 0.8, `${mar.toFixed(2)} / ${mar2.toFixed(2)}`);
}

console.log('--- head ratios (change from straight) ---');
{
  const base = headRatios(P(makeLandmarks({})));
  const d = (face) => { const r = headRatios(P(makeLandmarks(face))); return { yaw: r.yaw - base.yaw, pitch: r.pitch - base.pitch }; };
  const down20 = d({ pitch: 20 }), up20 = d({ pitch: -20 }), r30 = d({ yaw: 30 }), l30 = d({ yaw: -30 });
  console.log(`      nod 20deg: pitchDev=${down20.pitch.toFixed(3)}   up 20deg: ${up20.pitch.toFixed(3)}`);
  console.log(`      turn +30deg: yawDev=${r30.yaw.toFixed(3)}   turn -30deg: ${l30.yaw.toFixed(3)}`);
  check('nodding down raises pitch ratio', down20.pitch > 0.08);
  check('looking up lowers pitch ratio', up20.pitch < -0.05);
  check('turning right raises yaw ratio', r30.yaw > 0.14);
  check('turning left lowers yaw ratio', l30.yaw < -0.14);
  const tilt = d({ roll: 25 });
  check('head tilt (roll) does not look like a nod or turn', Math.abs(tilt.pitch) < 0.03 && Math.abs(tilt.yaw) < 0.03,
    `pitchDev=${tilt.pitch.toFixed(3)} yawDev=${tilt.yaw.toFixed(3)}`);
  const small = d({ pitch: 8, yaw: 8 });
  check('small movements (8deg) are ignored', small.pitch < 0.08 && Math.abs(small.yaw) < 0.14);
}

console.log('--- state machine ---');
{
  let r = runFor(monitorReady(), 3, { eyeOpen: 0.30 });
  check('normal driver -> NORMAL level 0', r.status === 'NORMAL' && r.alertLevel === 0, r.status);

  r = runFor(monitorReady(), 0.3, { eyeOpen: 0.05 });
  check('blink (0.3 s) -> no alert', r.alertLevel === 0, r.status);

  r = runFor(monitorReady(), 2.0, { eyeOpen: 0.05 });
  check('eyes closed 2 s -> DROWSY level 2', r.status === 'DROWSY' && r.alertLevel === 2, `${r.status} ${r.alertLevel}`);
  check('drowsy event counted once', r.drowsyEvents === 1, String(r.drowsyEvents));

  r = runFor(monitorReady(), 8.0, { eyeOpen: 0.05 });
  check('eyes closed 8 s -> level 3 (emergency)', r.alertLevel === 3, String(r.alertLevel));

  r = runFor(monitorReady(), 2.0, { mouthOpen: 0.9 });
  check('mouth wide 2 s -> YAWNING level 1', r.status === 'YAWNING' && r.alertLevel === 1, r.status);

  r = runFor(monitorReady(), 3.0, { yaw: 45 });
  check('looking away 3 s -> DISTRACTED level 1', r.status === 'DISTRACTED' && r.alertLevel === 1, `${r.status} dev=${r.yawDev.toFixed(2)}`);

  r = runFor(monitorReady(), 3.0, { pitch: 35 });
  check('head down 3 s -> HEAD_DOWN level 2', r.status === 'HEAD_DOWN' && r.alertLevel === 2, `${r.status} dev=${r.pitchDev.toFixed(2)}`);

  let m = monitorReady(), res;
  for (let i = 0; i <= 4 * 15; i++) res = m.update(null, W, H, i / 15);
  check('no face 4 s -> NO_FACE level 1', res.status === 'NO_FACE' && res.alertLevel === 1, res.status);

  // alert clears when the driver recovers
  m = monitorReady();
  runFor(m, 2.0, { eyeOpen: 0.05 }, { t0: 0 });
  r = runFor(m, 1.0, { eyeOpen: 0.30 }, { t0: 2.1 });
  check('alert clears when eyes open again', r.alertLevel === 0 && r.status === 'NORMAL', r.status);

  // yawn followed by drowsy must not jump to level 3 immediately
  m = monitorReady();
  runFor(m, 3.0, { mouthOpen: 0.9 }, { t0: 0 });
  r = runFor(m, 2.0, { eyeOpen: 0.05 }, { t0: 3.1 });
  check('yawn then drowsy stays level 2 (no instant escalation)', r.status === 'DROWSY' && r.alertLevel === 2, String(r.alertLevel));
}

console.log('--- PERCLOS / tired ---');
{
  // 5 s cycle: eyes closed for 1.2 s (shorter than 1.5 s, so no DROWSY), open for 3.8 s -> 24 % closed
  const m = monitorReady();
  const open = makeLandmarks({ eyeOpen: 0.30 }), shut = makeLandmarks({ eyeOpen: 0.05 });
  let r, sawTired = false, sawDrowsy = false;
  const fps = 15;
  for (let i = 0; i < 70 * fps; i++) {
    const t = i / fps;
    r = m.update(t % 5 < 1.2 ? shut : open, W, H, t);
    if (r.status === 'TIRED') sawTired = true;
    if (r.status === 'DROWSY') sawDrowsy = true;
  }
  check('PERCLOS about 24 %', Math.abs(r.perclos - 0.24) < 0.04, (r.perclos * 100).toFixed(1) + ' %');
  check('frequent eye closing -> TIRED level 1 (not DROWSY)', sawTired && !sawDrowsy, `tired=${sawTired} drowsy=${sawDrowsy}`);
  const m2 = monitorReady();
  r = runFor(m2, 70, { eyeOpen: 0.30 });
  check('normal blinking-free driver has PERCLOS 0', r.perclos === 0 && r.status === 'NORMAL');
}

console.log('--- calibration ---');
{
  const m = new DriverMonitor();
  const lm = makeLandmarks({ eyeOpen: 0.34 });
  let r = m.update(lm, W, H, 0);
  for (let i = 1; i <= 3 * 15; i++) r = m.update(lm, W, H, i / 15);
  check('during calibration -> CALIBRATING', r.status === 'CALIBRATING' && !r.calibrated, `${r.status} ${(r.calibProgress * 100).toFixed(0)}%`);
  for (let i = 3 * 15 + 1; i <= 7 * 15; i++) r = m.update(lm, W, H, i / 15);
  check('calibration finishes after about 6 s', m.calibrated && r.status === 'NORMAL', r.status);
  check('threshold adapts to the driver (0.75 x EAR)', Math.abs(m.earThreshold - 0.255) < 0.01, m.earThreshold.toFixed(3));
  // a driver who sits slightly off-centre/looking a bit down is still "CENTER" after calibration
  const m2 = new DriverMonitor();
  const tilted = makeLandmarks({ pitch: 12, yaw: 10 });
  for (let i = 0; i <= 7 * 15; i++) m2.update(tilted, W, H, i / 15);
  r = runFor(m2, 2, { pitch: 12, yaw: 10 }, { t0: 8 });
  check('own sitting position is the reference (no false head alert)', r.headPose === 'CENTER' && r.alertLevel === 0, `${r.headPose} ${r.status}`);
  // no face at all -> never "calibrates"
  const m3 = new DriverMonitor();
  for (let i = 0; i <= 10 * 15; i++) r = m3.update(null, W, H, i / 15);
  check('calibration waits for a face', !m3.calibrated);
}

console.log('--- history storage ---');
{
  store.clearEvents();
  const lg = new store.EventLogger();
  const R = (status, alertLevel) => ({ status, alertLevel, ear: 0.2, mar: 0.1, perclos: 0.1 });
  [R('NORMAL', 0), R('CALIBRATING', 0), R('DROWSY', 2), R('DROWSY', 2), R('DROWSY', 3),
    R('NORMAL', 0), R('YAWNING', 1), R('YAWNING', 1), R('DROWSY', 2)].forEach((r) => lg.handle(r));
  const ev = store.getEvents();
  check('one row per alert episode (3 rows)', ev.length === 3, ev.map((e) => e.status).join(','));
  check('newest first', ev[0].status === 'DROWSY' && ev[1].status === 'YAWNING');
  const s = store.summary();
  check('summary counts', s.total === 3 && s.byStatus.DROWSY === 2, JSON.stringify(s.byStatus));
  store.addEvent({ status: 'CRITICAL', level: 3, lat: 23.26, lon: 77.41, note: 'say "hi", ok' });
  const csv = store.toCSV();
  check('CSV has header and escapes quotes', csv.split('\n')[0].startsWith('time,status') && csv.includes('"say ""hi"", ok"'));
  store.saveSettings({ name: 'Riya', phone: '9876543210' });
  const st = store.loadSettings();
  check('settings save and keep defaults', st.name === 'Riya' && st.optSound === true);
  for (let i = 0; i < 1100; i++) store.addEvent({ status: 'YAWNING', level: 1 });
  check('history is capped at 1000 rows', store.getEvents(5000).length === 1000);
  store.clearEvents();
  check('clear history', store.getEvents().length === 0);
}

console.log('--- emergency message helpers ---');
{
  const loc = { lat: 23.2599, lon: 77.4126 };
  check('maps link', notify.mapsLink(loc) === 'https://maps.google.com/?q=23.259900,77.412600');
  check('maps link without GPS', notify.mapsLink(null) === 'location unavailable');
  check('10 digit number gets +91', notify.normalizePhone('98765 43210') === '+919876543210');
  check('number with country code is kept', notify.normalizePhone('+1 415 555 0100') === '+14155550100');
  const msg = notify.buildMessage({ name: 'Riya' }, 'DROWSY', loc, false, new Date('2026-01-01T10:00:00Z'));
  check('message has name, status and map link', msg.includes('Riya') && msg.includes('DROWSY') && msg.includes('maps.google.com'));
  check('test messages are marked', notify.buildMessage({ name: 'R' }, 'DROWSY', null, true).startsWith('[TEST]'));
  check('SMS link', notify.smsLink('+919876543210', 'a b').startsWith('sms:+919876543210?body=a%20b'));
  check('WhatsApp link has digits only', notify.whatsappLink('+91 98765-43210', 'x') === 'https://wa.me/919876543210?text=x');
  check('call link', notify.callLink('+91 98765 43210') === 'tel:+919876543210');
}

console.log();
console.log(failed === 0 ? 'ALL TESTS PASSED' : `${failed} TEST(S) FAILED`);
process.exit(failed ? 1 : 0);
