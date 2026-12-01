/**
 * detector.js - drowsiness / distraction logic (port of the Python detector).
 *
 * Pure JavaScript, no DOM, no camera. It receives face landmarks for each frame
 * and returns a status + alert level. This makes it easy to test.
 *
 *   const monitor = new DriverMonitor();
 *   const result = monitor.update(landmarks, frameWidth, frameHeight, nowInSeconds);
 *
 * landmarks = MediaPipe Face Landmarker points: [{x, y}, ...] with x,y in 0..1.
 */

// MediaPipe face landmark indices
export const IDX = {
  // p1 outer corner, p2, p3 upper lid, p4 inner corner, p5, p6 lower lid
  rightEye: [33, 160, 158, 133, 153, 144],
  leftEye: [362, 385, 387, 263, 373, 380],
  // top inner lip, bottom inner lip, left corner, right corner
  mouth: [13, 14, 78, 308],
  nose: 1,
  chin: 152,
  eyeOuterR: 33,
  eyeOuterL: 263,
};
export const OVERLAY_IDX = [...IDX.rightEye, ...IDX.leftEye, ...IDX.mouth, IDX.nose, IDX.chin];

// Settings (can be overridden: new DriverMonitor({eyesClosedSec: 2}))
export const DEFAULTS = {
  earDefault: 0.21,       // eye-closed threshold until calibration finishes
  earCalibRatio: 0.75,    // threshold = driver's normal EAR * this
  eyesClosedSec: 1.5,     // eyes closed this long -> DROWSY (a blink is ~0.3 s)
  marTh: 0.55,            // mouth open wider than this
  yawnSec: 1.2,           // ... for this long -> yawn
  headDownDev: 0.08,      // nod down (pitch ratio change vs calibration)
  headUpDev: 0.10,        // head up
  headYawDev: 0.14,       // head turned left / right (yaw ratio change)
  awaySec: 2.0,           // head away this long -> DISTRACTED / HEAD_DOWN
  noFaceSec: 3.0,         // face missing this long -> alert
  calibSec: 6.0,          // calibration time (driver looks at the road)
  calibMinSamples: 20,    // frames needed for a good calibration
  escalateSec: 5.0,       // level 2 lasting this long -> level 3 (emergency)
  perclosWindow: 60,      // seconds used for PERCLOS
  perclosTired: 0.20,     // PERCLOS above this -> TIRED
  perclosMinCover: 30,    // need this many seconds of data before TIRED
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function percentile(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  const k = (s.length - 1) * (p / 100);
  const lo = Math.floor(k), hi = Math.ceil(k);
  return s[lo] + (s[hi] - s[lo]) * (k - lo);
}
const median = (arr) => percentile(arr, 50);

/** EAR = (|p2-p6| + |p3-p5|) / (2*|p1-p4|) */
export function eyeAspectRatio(pts) {
  const [p1, p2, p3, p4, p5, p6] = pts;
  return (dist(p2, p6) + dist(p3, p5)) / (2 * dist(p1, p4) + 1e-9);
}

/** MAR = lip opening / mouth width */
export function mouthAspectRatio(pts) {
  const [top, bottom, left, right] = pts;
  return dist(top, bottom) / (dist(left, right) + 1e-9);
}

/**
 * Head turn / nod from 4 landmarks (works without OpenCV):
 *   yaw   = how far the nose is from the middle of the eyes, / eye distance
 *   pitch = nose position between eyes and chin (grows when the head nods down)
 * Measured along the eye line, so a tilted head does not disturb it.
 * Only the CHANGE from the calibrated "looking at the road" value is used.
 */
export function headRatios(P) {
  const eR = P(IDX.eyeOuterR), eL = P(IDX.eyeOuterL), nose = P(IDX.nose), chin = P(IDX.chin);
  const mid = [(eR[0] + eL[0]) / 2, (eR[1] + eL[1]) / 2];
  const eyeDist = dist(eR, eL) + 1e-9;
  const u = [(eL[0] - eR[0]) / eyeDist, (eL[1] - eR[1]) / eyeDist]; // along eyes
  const v = [-u[1], u[0]];                                         // downwards
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const n = [nose[0] - mid[0], nose[1] - mid[1]];
  const c = [chin[0] - mid[0], chin[1] - mid[1]];
  return { yaw: dot(n, u) / eyeDist, pitch: dot(n, v) / (dot(c, v) + 1e-9) };
}

export class DriverMonitor {
  constructor(cfg = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.resetAll();
  }

  resetAll() {
    this.yawnCount = 0;
    this.drowsyEvents = 0;
    this.resetCalibration();
    this._eyesClosedSince = null;
    this._mouthOpenSince = null;
    this._awaySince = null;
    this._noFaceSince = null;
    this._alertSince = null;
    this._yawnActive = false;
    this._drowsyActive = false;
    this._earHist = [];
    this._perclos = [];
  }

  resetCalibration() {
    this.calibrated = false;
    this._calib = null;
    this.earThreshold = this.cfg.earDefault;
    this.baseYaw = 0;
    this.basePitch = 0.4;
  }

  /** Calibrate from one good frame (used by the demo/simulation and tests). */
  setBaselineFrom(lm, w, h) {
    const P = (i) => [lm[i].x * w, lm[i].y * h];
    const ear = (eyeAspectRatio(IDX.rightEye.map(P)) + eyeAspectRatio(IDX.leftEye.map(P))) / 2;
    const hr = headRatios(P);
    this.earThreshold = clamp(ear * this.cfg.earCalibRatio, 0.15, 0.27);
    this.baseYaw = hr.yaw;
    this.basePitch = hr.pitch;
    this.calibrated = true;
    this._calib = null;
  }

  update(lm, w, h, now) {
    const c = this.cfg;
    const out = {
      faceFound: !!lm, status: 'NORMAL', alertLevel: 0,
      ear: 0, mar: 0, perclos: 0, headPose: 'CENTER', yawDev: 0, pitchDev: 0,
      eyesClosedSec: 0, calibrated: this.calibrated, calibProgress: this.calibrated ? 1 : 0,
      yawnCount: this.yawnCount, drowsyEvents: this.drowsyEvents,
    };

    // ---- no face ----
    if (!lm) {
      this._eyesClosedSince = null;
      this._mouthOpenSince = null;
      this._awaySince = null;
      if (this._noFaceSince == null) this._noFaceSince = now;
      if (this.calibrated && now - this._noFaceSince >= c.noFaceSec) {
        out.status = 'NO_FACE';
        out.alertLevel = 1;
      }
      return this._finish(out, now);
    }
    this._noFaceSince = null;

    const P = (i) => [lm[i].x * w, lm[i].y * h];
    const right = IDX.rightEye.map(P), left = IDX.leftEye.map(P), mouth = IDX.mouth.map(P);

    this._earHist.push((eyeAspectRatio(right) + eyeAspectRatio(left)) / 2);
    if (this._earHist.length > 5) this._earHist.shift();
    const ear = this._earHist.reduce((a, b) => a + b, 0) / this._earHist.length;
    const mar = mouthAspectRatio(mouth);
    const hr = headRatios(P);
    out.ear = ear;
    out.mar = mar;

    // ---- calibration: first seconds, driver looks at the road, eyes open ----
    if (!this.calibrated) {
      if (!this._calib) this._calib = { start: now, ears: [], yaws: [], pitches: [] };
      const k = this._calib;
      if (ear > 0.15) { k.ears.push(ear); k.yaws.push(hr.yaw); k.pitches.push(hr.pitch); }
      out.calibProgress = clamp((now - k.start) / c.calibSec, 0, 1);
      if (now - k.start >= c.calibSec && k.ears.length >= c.calibMinSamples) {
        this.earThreshold = clamp(percentile(k.ears, 60) * c.earCalibRatio, 0.15, 0.27);
        this.baseYaw = median(k.yaws);
        this.basePitch = median(k.pitches);
        this.calibrated = true;
        this._perclos = [];
      } else {
        out.status = 'CALIBRATING';
        out.calibrated = false;
        return this._finish(out, now);
      }
      out.calibrated = true;
      out.calibProgress = 1;
    }

    // ---- eyes closed ----
    const closed = ear < this.earThreshold;
    if (closed) { if (this._eyesClosedSince == null) this._eyesClosedSince = now; }
    else this._eyesClosedSince = null;
    const closedFor = closed ? now - this._eyesClosedSince : 0;
    out.eyesClosedSec = closedFor;
    const drowsy = closedFor >= c.eyesClosedSec;
    if (drowsy && !this._drowsyActive) this.drowsyEvents++;
    this._drowsyActive = drowsy;

    // ---- PERCLOS: share of the last minute with eyes closed ----
    this._perclos.push({ t: now, closed });
    while (this._perclos.length > 1 && this._perclos[1].t < now - c.perclosWindow) this._perclos.shift();
    let cover = 0, closedTime = 0;
    if (this._perclos.length > 1) {
      cover = now - this._perclos[0].t;
      for (let i = 0; i < this._perclos.length - 1; i++) {
        if (this._perclos[i].closed) closedTime += this._perclos[i + 1].t - this._perclos[i].t;
      }
    }
    out.perclos = cover > 0 ? closedTime / cover : 0;
    const tired = cover >= c.perclosMinCover && out.perclos >= c.perclosTired;

    // ---- yawn ----
    if (mar > c.marTh) { if (this._mouthOpenSince == null) this._mouthOpenSince = now; }
    else this._mouthOpenSince = null;
    const yawning = this._mouthOpenSince != null && now - this._mouthOpenSince >= c.yawnSec;
    if (yawning && !this._yawnActive) this.yawnCount++;
    this._yawnActive = yawning;

    // ---- head pose (change from calibrated position) ----
    const yawDev = hr.yaw - this.baseYaw;
    const pitchDev = hr.pitch - this.basePitch;
    out.yawDev = yawDev;
    out.pitchDev = pitchDev;
    let pose = 'CENTER';
    if (pitchDev > c.headDownDev) pose = 'DOWN';
    else if (pitchDev < -c.headUpDev) pose = 'UP';
    else if (yawDev > c.headYawDev) pose = 'RIGHT';
    else if (yawDev < -c.headYawDev) pose = 'LEFT';
    out.headPose = pose;
    if (pose !== 'CENTER') { if (this._awaySince == null) this._awaySince = now; }
    else this._awaySince = null;
    const away = this._awaySince != null && now - this._awaySince >= c.awaySec;

    // ---- decide status (priority order) ----
    if (drowsy) { out.status = 'DROWSY'; out.alertLevel = 2; }
    else if (away && pose === 'DOWN') { out.status = 'HEAD_DOWN'; out.alertLevel = 2; }
    else if (away) { out.status = 'DISTRACTED'; out.alertLevel = 1; }
    else if (yawning) { out.status = 'YAWNING'; out.alertLevel = 1; }
    else if (tired) { out.status = 'TIRED'; out.alertLevel = 1; }

    out.yawnCount = this.yawnCount;
    out.drowsyEvents = this.drowsyEvents;
    return this._finish(out, now);
  }

  _finish(out, now) {
    // level 2 that keeps going for escalateSec -> level 3 (send emergency message)
    if (out.alertLevel >= 2) {
      if (this._alertSince == null) this._alertSince = now;
      if (now - this._alertSince >= this.cfg.escalateSec) out.alertLevel = 3;
    } else {
      this._alertSince = null;
    }
    out.calibrated = this.calibrated;
    return out;
  }
}
