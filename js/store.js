/**
 * store.js - saves settings and alert history on the phone (localStorage).
 * Nothing leaves the phone. If storage is blocked, it falls back to memory.
 */

const SETTINGS_KEY = 'driveralert.settings.v1';
const EVENTS_KEY = 'driveralert.events.v1';
const MAX_EVENTS = 1000;

export const DEFAULT_SETTINGS = {
  name: 'Driver',
  phone: '',
  tgToken: '',
  tgChat: '',
  optSound: true,
  optVoice: true,
  optVibrate: true,
  eyesClosedSec: 1.5,
  headDownDev: 0.08,
  headYawDev: 0.14,
};

const memory = new Map();
function read(key, fallback) {
  try {
    const raw = globalThis.localStorage.getItem(key);
    if (raw != null) return JSON.parse(raw);
  } catch (e) { /* blocked or corrupt */ }
  return memory.has(key) ? JSON.parse(memory.get(key)) : fallback;
}
function write(key, value) {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try { globalThis.localStorage.setItem(key, raw); } catch (e) { /* keep in memory only */ }
}

// ---------------------------------------------------------------- settings
export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...read(SETTINGS_KEY, {}) };
}
export function saveSettings(partial) {
  const s = { ...loadSettings(), ...partial };
  write(SETTINGS_KEY, s);
  return s;
}

// ---------------------------------------------------------------- events
export function getEvents(limit = 200) {
  return read(EVENTS_KEY, []).slice(0, limit);   // newest first
}

export function addEvent({ status, level, ear = null, mar = null, perclos = null, lat = null, lon = null, note = '' }) {
  const list = read(EVENTS_KEY, []);
  list.unshift({
    id: Date.now() + Math.random(),
    ts: new Date().toISOString(),
    status, level, ear, mar, perclos, lat, lon, note,
  });
  if (list.length > MAX_EVENTS) list.length = MAX_EVENTS;
  write(EVENTS_KEY, list);
}

export function clearEvents() { write(EVENTS_KEY, []); }

export function summary() {
  const byStatus = {};
  let last = null;
  const list = read(EVENTS_KEY, []);
  for (const e of list) {
    byStatus[e.status] = (byStatus[e.status] || 0) + 1;
    if (!last) last = e.ts;
  }
  return { total: list.length, byStatus, last };
}

export function toCSV() {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const rows = [['time', 'status', 'level', 'ear', 'mar', 'perclos', 'latitude', 'longitude', 'note']];
  for (const e of read(EVENTS_KEY, [])) {
    rows.push([e.ts, e.status, e.level, e.ear == null ? '' : e.ear.toFixed(3), e.mar == null ? '' : e.mar.toFixed(3),
      e.perclos == null ? '' : e.perclos.toFixed(3), e.lat, e.lon, e.note]);
  }
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}

/**
 * Writes ONE history row each time the status changes into an alert state
 * (a 10 second drowsiness episode = one row, not hundreds).
 */
export class EventLogger {
  constructor() { this.last = 'NORMAL'; }
  handle(r, note = '') {
    let logged = false;
    if (r.alertLevel >= 1 && r.status !== this.last) {
      addEvent({ status: r.status, level: r.alertLevel, ear: r.ear, mar: r.mar, perclos: r.perclos, note });
      logged = true;
    }
    if (r.alertLevel === 0 || r.status === 'NORMAL' || r.status === 'CALIBRATING') this.last = 'NORMAL';
    else this.last = r.status;
    return logged;
  }
}
