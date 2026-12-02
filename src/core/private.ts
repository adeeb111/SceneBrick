// Finding private things in a picture's text: addresses (IPv4, IPv6, MAC), emails, phone numbers, card numbers,
// tokens and keys, serial numbers, and whatever follows "password", "secret", "token" or "key". Only suggestions: the
// person reviews them before anything is blacked out.
import type { Word } from './ocr';

export type Kind = 'ip' | 'mac' | 'email' | 'phone' | 'card' | 'token' | 'serial' | 'secret' | 'url';
export interface Finding { kind: Kind; text: string; words: Word[]; x: number; y: number; w: number; h: number }

export const KIND_NAMES: Record<Kind, string> = {
  ip: 'IP address', mac: 'MAC address', email: 'Email', phone: 'Phone number', card: 'Card number', token: 'Token or key',
  serial: 'Serial number', secret: 'Password or secret', url: 'Link with a key',
};

const IPV4 = /^\(?\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?(:\d+)?[),.;]?$/;
const IPV6 = /^\[?([0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]?(\/\d{1,3})?[,.;]?$/i;
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}[,.;]?$/i;
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+[,.;]?$/;
const PHONE = /^\+?\(?\d[\d\s().-]{8,}\d$/;
const URL_KEY = /[?&](token|key|sig|signature|code|auth|session|password|secret)=/i;
const SECRET_WORD = /^(password|passwd|pwd|pass|secret|token|apikey|api[-_]?key|key|pin|community|psk)[:=]?$/i;

function luhn(d: string): boolean {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

function validIpv4(s: string): boolean {
  const m = s.match(/\d{1,3}(\.\d{1,3}){3}/);
  return !!m && m[0].split('.').every(o => Number(o) <= 255);
}

/** What kind of private thing a single word is, if any. */
export function classify(raw: string): Kind | null {
  const s = raw.trim();
  if (s.length < 4) return null;
  if (EMAIL.test(s)) return 'email';
  if (MAC.test(s)) return 'mac';
  if (IPV4.test(s) && validIpv4(s)) return 'ip';
  if (IPV6.test(s) && (s.match(/:/g)?.length ?? 0) >= 2 && /[0-9a-f]{2,}/i.test(s) && !/^\d+:\d+(:\d+)?$/.test(s)) return 'ip';
  if (/^https?:\/\//i.test(s) && URL_KEY.test(s)) return 'url';
  const digits = s.replace(/[\s-]/g, '');
  if (/^\d{13,19}$/.test(digits) && luhn(digits)) return 'card';
  /* long runs of letters and digits mixed (keys, hashes, JWTs) */
  if (s.length >= 20 && /^[A-Za-z0-9+/=_.-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)) return 'token';
  if (/^[0-9a-f]{24,}$/i.test(s)) return 'token';
  /* serial numbers: 8+ characters, letters and digits, mostly upper case */
  if (s.length >= 8 && s.length < 20 && /^[A-Z0-9-]+$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3) return 'serial';
  return null;
}

/** Everything private on the page, each with the box to black out. */
export function findPrivate(words: Word[]): Finding[] {
  const out: Finding[] = [];
  const box = (ws: Word[]) => {
    const x = Math.min(...ws.map(w => w.x)), y = Math.min(...ws.map(w => w.y));
    const x2 = Math.max(...ws.map(w => w.x + w.w)), y2 = Math.max(...ws.map(w => w.y + w.h));
    const pad = Math.max(2, (y2 - y) * 0.15);
    return { x: x - pad, y: y - pad, w: x2 - x + 2 * pad, h: y2 - y + 2 * pad };
  };
  const used = new Set<Word>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (used.has(w)) continue;
    /* "password: hunter2" / "key abc123": the word after the label, on the same line */
    if (SECRET_WORD.test(w.s.replace(/[:=]$/, '') + (w.s.endsWith(':') || w.s.endsWith('=') ? ':' : ''))) {
      const inline = w.s.match(/^[^:=]+[:=](.+)$/);
      const next = words[i + 1];
      if (inline && inline[1].length >= 3) { out.push({ kind: 'secret', text: w.s, words: [w], ...box([w]) }); used.add(w); continue; }
      if (next && next.line === w.line && next.s.length >= 3 && !SECRET_WORD.test(next.s)) {
        out.push({ kind: 'secret', text: next.s, words: [next], ...box([next]) }); used.add(next); continue;
      }
    }
    const k = classify(w.s);
    if (k) { out.push({ kind: k, text: w.s, words: [w], ...box([w]) }); used.add(w); continue; }
    /* phone numbers and card numbers split over two to four words on one line */
    for (let n = 4; n >= 2; n--) {
      const ws = words.slice(i, i + n);
      if (ws.length < n || ws.some(x => x.line !== w.line || used.has(x))) continue;
      const joined = ws.map(x => x.s).join(' ');
      const digits = joined.replace(/[\s()-]/g, '');
      const kind: Kind | null = /^\d{13,19}$/.test(digits) && luhn(digits) ? 'card' : PHONE.test(joined) && digits.replace(/^\+/, '').length >= 10 && digits.replace(/^\+/, '').length <= 15 ? 'phone' : null;
      if (kind) { out.push({ kind, text: joined, words: ws, ...box(ws) }); ws.forEach(x => used.add(x)); break; }
    }
  }
  return out;
}
