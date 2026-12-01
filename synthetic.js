/**
 * synthetic.js - builds fake face landmarks from a simple 3D face model.
 * Used by (1) the automatic tests and (2) the "Simulate" buttons in Settings,
 * so the whole alert chain can be demonstrated without a real face.
 */

// generic 3D face (mm), camera axes: x right, y DOWN, z away from camera
const MODEL = [
  [0, 0, 0],          // 1   nose tip
  [0, 63.6, 12.5],    // 152 chin
  [43.3, -32.7, 26],  // 263 eye outer corner (image right)
  [-43.3, -32.7, 26], // 33  eye outer corner (image left)
  [28.9, 28.9, 24.1], // 291 mouth corner (image right)
  [-28.9, 28.9, 24.1],// 61  mouth corner (image left)
];
const POSE_IDX = [1, 152, 263, 33, 291, 61];
const RIGHT_EYE = [33, 160, 158, 133, 153, 144];
const LEFT_EYE = [362, 385, 387, 263, 373, 380];

function rot(pitchDeg, yawDeg, rollDeg) {
  const [rx, ry, rz] = [pitchDeg, -yawDeg, rollDeg].map((d) => (d * Math.PI) / 180);
  const Rx = [[1, 0, 0], [0, Math.cos(rx), -Math.sin(rx)], [0, Math.sin(rx), Math.cos(rx)]];
  const Ry = [[Math.cos(ry), 0, Math.sin(ry)], [0, 1, 0], [-Math.sin(ry), 0, Math.cos(ry)]];
  const Rz = [[Math.cos(rz), -Math.sin(rz), 0], [Math.sin(rz), Math.cos(rz), 0], [0, 0, 1]];
  const mul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
  return mul(Rz, mul(Ry, Rx));
}

/**
 * pitch > 0 : head nods down.   yaw > 0 : nose turns towards image-right.
 * eyeOpen   : EAR value of the eyes (0.30 open, 0.05 closed).
 * mouthOpen : MAR value of the mouth (0.05 closed, 0.9 yawning).
 * Returns 478 landmarks [{x, y, z}] normalised to 0..1.
 */
export function makeLandmarks({ eyeOpen = 0.30, mouthOpen = 0.05, pitch = 0, yaw = 0, roll = 0 } = {}, W = 640, H = 480) {
  const R = rot(pitch, yaw, roll);
  const px = Array.from({ length: 478 }, () => [0, 0]);
  MODEL.forEach((p, i) => {
    const x = R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2];
    const y = R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2];
    const z = R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2] + 600;
    px[POSE_IDX[i]] = [(W * x) / z + W / 2, (W * y) / z + H / 2];
  });

  const eye = (indices, p1, p4) => {
    const w = Math.hypot(p4[0] - p1[0], p4[1] - p1[1]);
    const mid = [(p1[0] + p4[0]) / 2, (p1[1] + p4[1]) / 2];
    const gap = eyeOpen * w;
    const d = [(p4[0] - p1[0]) / 4, (p4[1] - p1[1]) / 4];
    const up = [0, -gap / 2], dn = [0, gap / 2];
    const pts = [
      p1,
      [mid[0] - d[0] + up[0], mid[1] - d[1] + up[1]],
      [mid[0] + d[0] + up[0], mid[1] + d[1] + up[1]],
      p4,
      [mid[0] + d[0] + dn[0], mid[1] + d[1] + dn[1]],
      [mid[0] - d[0] + dn[0], mid[1] - d[1] + dn[1]],
    ];
    indices.forEach((idx, k) => { px[idx] = pts[k]; });
  };
  const rOuter = px[33];
  eye(RIGHT_EYE, rOuter, [rOuter[0] + 40, rOuter[1]]);
  const lOuter = px[263];
  eye(LEFT_EYE, [lOuter[0] - 40, lOuter[1]], lOuter);

  const mc = [(px[61][0] + px[291][0]) / 2, (px[61][1] + px[291][1]) / 2];
  const mw = 60;
  px[78] = [mc[0] - mw / 2, mc[1]];
  px[308] = [mc[0] + mw / 2, mc[1]];
  px[13] = [mc[0], mc[1] - (mouthOpen * mw) / 2];
  px[14] = [mc[0], mc[1] + (mouthOpen * mw) / 2];

  return px.map(([x, y]) => ({ x: x / W, y: y / H, z: 0 }));
}

export const SIM_KINDS = {
  drowsy: { face: { eyeOpen: 0.05 }, seconds: 10, label: 'drowsy (eyes closed)' },
  yawn: { face: { mouthOpen: 0.9 }, seconds: 4, label: 'yawning' },
  head: { face: { pitch: 35 }, seconds: 10, label: 'head down' },
  away: { face: { yaw: 45 }, seconds: 5, label: 'looking away' },
};
