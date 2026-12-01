/**
 * notify.js - emergency message: real GPS location + SMS / WhatsApp / call links
 * + optional automatic Telegram message.
 *
 * A web page cannot send an SMS or WhatsApp silently (the phone does not allow it),
 * so those are one-tap buttons on the emergency screen. Telegram is sent automatically.
 */

export const DEFAULT_COUNTRY_CODE = '91';   // India; used when a 10 digit number is typed

export function normalizePhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '');
  if (raw.startsWith('+')) return '+' + digits;
  if (digits.length === 10) return '+' + DEFAULT_COUNTRY_CODE + digits;
  return '+' + digits;
}

/** Phone GPS. Resolves to {lat, lon, acc} or null (denied / timeout / no GPS). */
export function getLocation(timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 },
    );
  });
}

export function mapsLink(loc) {
  if (!loc) return 'location unavailable';
  return `https://maps.google.com/?q=${loc.lat.toFixed(6)},${loc.lon.toFixed(6)}`;
}

export function buildMessage(settings, status, loc, test = false, when = new Date()) {
  const name = (settings && settings.name) || 'Driver';
  const time = when.toLocaleString('en-IN', { hour12: true });
  const body = `EMERGENCY ALERT: ${name} may be asleep or unresponsive while driving ` +
    `(detected: ${status}). Time: ${time}. Location: ${mapsLink(loc)}`;
  return test ? '[TEST] ' + body : body;
}

export const smsLink = (phone, body) => `sms:${normalizePhone(phone)}?body=${encodeURIComponent(body)}`;
export const whatsappLink = (phone, body) =>
  `https://wa.me/${normalizePhone(phone).replace(/[^\d]/g, '')}?text=${encodeURIComponent(body)}`;
export const callLink = (phone) => `tel:${normalizePhone(phone)}`;

/** Sends a Telegram message through a bot. Throws on failure. */
export async function sendTelegram(token, chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!res.ok) throw new Error('Telegram HTTP ' + res.status);
  return true;
}
