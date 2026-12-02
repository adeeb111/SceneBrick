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
/* a link parameter whose name holds a secret-ish word: token, access_token, api_key, client_secret, X-Amz-Signature … */
const URL_KEY = /[?&#][^=&#]*(token|key|sig|signature|secret|auth|session|pass|code)[^=&#]*=/i;
/* labels that are only private when they label a value ("password: x", "psk=x"); key, pass and pin need the ":" or "=" */
const STRONG_LABEL = /^(password|passwd|pwd|secret|token|apikey|api[-_]?key|community|psk|passphrase|client[-_]?secret|access[-_]?key)$/i;
const WEAK_LABEL = /^(key|pass|pin)$/i;
/* brackets, quotes and trailing punctuation around a word, as OCR reads them in mail headers and code */
const unwrap = (s: string) => s.replace(/^[<(\[{"'`]+/, '').replace(/[>)\]}"'`,.;]+$/, '');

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
  /* "ip=10.0.0.1", "<john@x.com>", "'10.0.0.1'": judge the value, not its wrapping */
  const s = unwrap(raw.trim().replace(/^[A-Za-z_-]{1,20}[:=](?=\S)(?!\/\/)/, ''));
  if (s.length < 4) return null;
  if (EMAIL.test(s)) return 'email';
  if (MAC.test(s)) return 'mac';
  if (IPV4.test(s) && validIpv4(s)) return 'ip';
  if (IPV6.test(s) && (s.match(/:/g)?.length ?? 0) >= 2 && /[0-9a-f]{2,}/i.test(s) && !/^\d+:\d+(:\d+)?$/.test(s)) return 'ip';
  if (/^https?:\/\//i.test(s) && URL_KEY.test(s)) return 'url';
  const digits = s.replace(/[\s()-]/g, '');
  if (/^\d{13,19}$/.test(digits) && luhn(digits)) return 'card';
  /* a phone number written as one word: 613-555-1234, +16135551234, (613)555-1234 */
  if (PHONE.test(s) && /^\+?\d{10,15}$/.test(digits) && /[-()+.]/.test(s)) return 'phone';
  /* long runs of letters and digits mixed (keys, hashes, JWTs) */
  if (s.length >= 20 && /^[A-Za-z0-9+/=_.-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s) && !looksLikePath(s)) return 'token';
  if (/^[0-9a-f]{24,}$/i.test(s)) return 'token';
  /* serial numbers: 8+ characters, letters and digits, mostly upper case */
  if (s.length >= 8 && s.length < 20 && /^[A-Z0-9-]+$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3) return 'serial';
  return null;
}

/** File names and paths (screenshot-2026-12-01.png, /home/user/project2) are long and mixed but not secrets. */
function looksLikePath(s: string): boolean {
  return /\.(png|jpe?g|gif|bmp|webp|pdf|txt|log|docx?|xlsx?|pptx?|zip|json|ya?ml|csv|html?|js|ts|py|exe)$/i.test(s)
    || (s.includes('/') && !/[+=]/.test(s) && s.split('/').every(p => /^[A-Za-z0-9._-]*$/.test(p) && !/^[A-Za-z0-9]{20,}$/.test(p)));
}

/** "password=hunter2" in one word: the label, and the value after it (3 characters or more), or null. */
function labelled(word: string): { value: string } | null {
  const m = word.match(/^["'`]?([A-Za-z_-]{2,24})["'`]?\s*[:=]\s*(.*)$/);
  if (!m || !(STRONG_LABEL.test(m[1]) || WEAK_LABEL.test(m[1]))) return null;
  return { value: unwrap(m[2]) };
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
    /* "password=hunter2" in one word: the whole word goes */
    const lab = labelled(w.s);
    if (lab && lab.value.length >= 3) { out.push({ kind: 'secret', text: w.s, words: [w], ...box([w]) }); used.add(w); continue; }
    /* "password: hunter2" / "PSK hunter2": the word after the label, on the same line. Key, pass and pin count only
       with a ":" or "=" ("the key point" is not a secret). */
    const bare = unwrap(w.s).replace(/[:=]$/, '');
    const strong = STRONG_LABEL.test(bare) || (WEAK_LABEL.test(bare) && /[:=]$/.test(w.s)) || (lab !== null && !lab.value);
    const next = words[i + 1];
    if (strong && next && next.line === w.line && unwrap(next.s).length >= 3 && !STRONG_LABEL.test(unwrap(next.s))) {
      out.push({ kind: 'secret', text: next.s, words: [next], ...box([next]) }); used.add(next); continue;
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
