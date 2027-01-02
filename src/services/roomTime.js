import { officeToday } from './officeDate.js';

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const isBookingTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export function officeDateTime(now = Date.now()) {
  const parts = Object.fromEntries(clock.formatToParts(now).map(({ type, value }) => [type, value]));
  return { date: officeToday(now), time: parts.hour + ':' + parts.minute };
}
/** Read legacy PostgreSQL TIME precision without turning it into a local timezone date. */
export function storedTimeMicroseconds(value) {
  if (typeof value !== 'string' || value.length > 15) return null;
  const m = /^(\d{2}):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?$/.exec(value);
  if (!m) return null;
  const time = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0)) * 1_000_000 + Number((m[4] ?? '').padEnd(6, '0'));
  return Number(m[1]) <= 24 && time <= 86_400_000_000 ? time : null;
}

export function bookingCursor({ date, startTime, id }) {
  return btoa(JSON.stringify({ date, startTime, id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
