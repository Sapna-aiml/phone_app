/**
 * alerts.js - beep, voice and vibration for the 3 alert levels.
 *   level 1 : soft beep
 *   level 2 : loud alarm + voice message + vibration
 *   level 3 : same as level 2 (the emergency message is handled in app.js)
 *
 * Browsers only allow sound after a tap, so call unlock() from the Start button.
 */

const VOICE = {
  DROWSY: 'Warning! You look sleepy. Please stop and take a rest.',
  HEAD_DOWN: 'Wake up! Please keep your head up and eyes on the road.',
  DISTRACTED: 'Please focus on the road.',
  YAWNING: 'You seem tired. Consider taking a break.',
  TIRED: 'You seem tired. Please take a break soon.',
  NO_FACE: 'Driver not visible. Please face the camera.',
};

export class Alerts {
  constructor() {
    this.ctx = null;
    this.opts = { sound: true, voice: true, vibrate: true };
    this._lastBeep = 0;
    this._lastVoice = 0;
  }

  setOptions(o) { this.opts = { ...this.opts, ...o }; }

  async unlock() {
    try {
      if (!this.ctx) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    } catch (e) { /* no audio available */ }
  }

  beep(freq, seconds, volume, type = 'sine') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    gain.gain.setValueAtTime(volume, t + seconds - 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }

  speak(text) {
    try {
      const synth = globalThis.speechSynthesis;
      if (!synth || synth.speaking) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-IN';
      u.rate = 1;
      synth.speak(u);
    } catch (e) { /* voice not available */ }
  }

  vibrate(pattern) {
    try { if (this.opts.vibrate && navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* ignore */ }
  }

  /** Call for every frame/result. nowMs = performance.now(). */
  handle(result, nowMs) {
    const level = result.alertLevel;
    if (level === 0) {
      try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) { /* ignore */ }
      return;
    }
    if (this.opts.sound) {
      if (level === 1 && nowMs - this._lastBeep > 1500) {
        this._lastBeep = nowMs;
        this.beep(700, 0.25, 0.35);
      } else if (level >= 2 && nowMs - this._lastBeep > 800) {
        this._lastBeep = nowMs;
        this.beep(1400, 0.5, 0.9, 'square');
        this.vibrate([400, 150, 400]);
      }
    } else if (level >= 2 && nowMs - this._lastBeep > 800) {
      this._lastBeep = nowMs;
      this.vibrate([400, 150, 400]);
    }
    if (this.opts.voice && level >= 2 && nowMs - this._lastVoice > 6000) {
      this._lastVoice = nowMs;
      this.speak(VOICE[result.status] || 'Please stay alert.');
    }
  }

  /** Short sound + voice check (Settings > Test sound). */
  async test() {
    await this.unlock();
    this.beep(900, 0.3, 0.5);
    this.speak('Alert test. Driver alert is working.');
    this.vibrate([200, 100, 200]);
  }
}
