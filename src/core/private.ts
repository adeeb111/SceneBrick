// Finding private things in a picture's text: addresses (IPv4, IPv6, MAC), emails, phone numbers, card numbers,
// tokens and keys, serial numbers, and whatever follows "password", "secret", "token" or "key". Only suggestions: the
// person reviews them before anything is blacked out.
import type { Word } from './ocr';

export type Kind = 'ip' | 'mac' | 'email' | 'phone' | 'card' | 'token' | 'serial' | 'secret' | 'url';
export interface Finding { kind: Kind; text: string; words: Word[]; x: number; y: number; w: number; h: number }

const IPV4 = /^\(?\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?(:\d+)?[),.;]?$/;
const IPV6 = /^\[?([0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]?(\/\d{1,3})?[,.;]?$/i;
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}[,.;]?$/i;
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+[,.;]?$/;
const PHONE = /^\+?\(?\d[\d\s().-]{8,}\d$/;
/* a link parameter whose name holds a secret-ish word: token, access_token, api_key, client_secret, X-Amz-Signature … */
const URL_KEY = /[?&#][^=&#]*(token|key|sig|signature|secret|auth|session|pass|code)[^=&#]*=/i;
/* labels that are only private when they label a value ("password: x", "psk=x"); key, pass and pin need the ":" or "=" */
const STRONG_LABEL = /^(password|passwd|pwd|passcode|secret|token|apikey|api[-_]?key|community|psk|passphrase|client[-_]?secret|access[-_]?key|access[-_]?token|auth[-_]?token|secret[-_]?key|private[-_]?key|otp)$/i;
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

/* "Password is hunter22", "PIN = 4821": the word between a label and its value */
const LINK = /^(is|was|=|:|-|:=)$/i;
/* words after a label with no ":" that make it a sentence, not a value ("Password is required", "token to use") */
const MESSAGE = /^(required|incorrect|invalid|wrong|too|not|missing|empty|correct|weak|strong|expired|optional|case|changed|saved|set|reset|hidden|shown|needed|the|a|an|to|for|and|or|of|in|on|at|by|with|from|must|should|will|can|cannot|has|have|does|do|manager|field|settings|policy|length|strength|hint|again|here|below|above)$/i;
/* "API key", "license key": a weak label that is a strong one after these words */
const KEY_KIND = /^(api|secret|private|access|license|licence|product|recovery|encryption|wifi|wi-fi|network|security|activation)$/i;
const bareOf = (s: string) => unwrap(s).replace(/[:=]$/, '');

/** The value after a label at i: every word after it on the same line, up to a gap wide enough to be another column
 *  or the next label. A "is" or "=" right after the label is skipped. */
function valueAfter(words: Word[], i: number): { words: Word[]; linked: boolean } {
  const lab = words[i], out: Word[] = [];
  let prev = lab, linked = false;
  for (let j = i + 1; j < words.length; j++) {
    const n = words[j];
    if (n.line !== lab.line) break;
    if (out.length && n.x - (prev.x + prev.w) > 3 * Math.max(prev.h, n.h)) break;
    if (!out.length && !linked && LINK.test(unwrap(n.s) || n.s)) { linked = true; prev = n; continue; }
    if (STRONG_LABEL.test(bareOf(n.s))) break;
    out.push(n); prev = n;
  }
  return { words: out, linked };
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
  const secret = (ws: Word[]) => { out.push({ kind: 'secret', text: ws.map(x => x.s).join(' '), words: ws, ...box(ws) }); ws.forEach(x => used.add(x)); };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (used.has(w)) continue;
    const lab = labelled(w.s);
    const after = valueAfter(words, i);
    const value = after.words.filter(x => !used.has(x));
    const long = value.map(x => unwrap(x.s)).join(' ').length >= 3;
    /* "password=correct horse battery": the whole word goes, and the rest of the line with it */
    if (lab && lab.value.length >= 3) { secret([w, ...value]); continue; }
    /* "password: correct horse battery staple", "PSK hunter22", "Password is hunter22": every word after the label on
       its line. Key, pass and pin count only with a ":", "=" or "is" and a value with a digit or sign ("the key point",
       "Pin on screen" are not secrets), or a number right after ("PIN 4821"), or as "API key". */
    const bare = bareOf(w.s);
    const sep = /[:=]$/.test(w.s) || (lab !== null && !lab.value);
    const first = value[0] ? unwrap(value[0].s) : '';
    const prevWord = words[i - 1];
    const weak = WEAK_LABEL.test(bare) && (
      sep
      || (after.linked && /[\d\W_]/.test(first))
      || (/^(pin|pass)$/i.test(bare) && /^\d{3,12}$/.test(first))
      || (!!prevWord && prevWord.line === w.line && KEY_KIND.test(unwrap(prevWord.s)) && /^key$/i.test(bare) && (after.linked || /\d/.test(first))));
    const strong = STRONG_LABEL.test(bare) || (lab !== null && !lab.value);
    const message = !sep && MESSAGE.test(first);
    if ((strong || weak) && value.length && long && !message) { secret(value); continue; }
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
