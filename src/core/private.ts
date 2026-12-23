// Finding private things in a picture's text: addresses (IPv4, IPv6, MAC), emails, phone numbers, card numbers,
// tokens and keys, serial numbers, IBANs, and whatever follows "password", "secret", "token" or "key". Only suggestions: the
// person reviews them before anything is blacked out.
import type { Word } from './ocr';

export type Kind = 'user' | 'ip' | 'host' | 'mac' | 'email' | 'phone' | 'card' | 'token' | 'serial' | 'secret' | 'url' | 'iban';
export interface Finding { kind: Kind; text: string; words: Word[]; x: number; y: number; w: number; h: number }

const IPV4 = /^\(?\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?(:\d+)?[),.;]?$/;
const IPV6 = /^\[?([0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}\]?(\/\d{1,3})?[,.;]?$/i;
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}[,.;]?$/i;
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+[,.;]?$/;
/* a United States social security number, written with its dashes */
const SSN = /^(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}$/;
const PHONE = /^\+?\(?\d[\d\s().-]{8,}\d$/;
/* 2026-12-23, with or without a time after it: Windows names screenshots like that, and it is no phone number */
const DATED = /^(19|20)\d\d[-./](0?[1-9]|1[0-2])[-./](0?[1-9]|[12]\d|3[01])(?!\d)/;
/* a link parameter whose name holds a secret-ish word: token, access_token, api_key, client_secret, X-Amz-Signature … */
const URL_KEY = /[?&#][^=&#]*(token|key|sig|signature|secret|auth|session|pass|code)[^=&#]*=/i;
/* labels that are only private when they label a value ("password: x", "psk=x"), compared without case, "_", "-" or
   a trailing number; key, pass and pin need the ":" or "=" */
/* the person's name in a path: "C:\Users\maria\…". Not the folders every PC has */
const USER = /(?:^|[\\/])Users[\\/]([^\\/<>:"|?*%$\s]{2,})/i, NO_USER = /^(public|default|all|user|username|you|name|administrator|admin|shared|guest)$/i;
const STRONG = new Set(['password', 'passwd', 'pwd', 'passcode', 'secret', 'token', 'apikey', 'community', 'psk', 'passphrase', 'clientsecret',
  'accesskey', 'accesstoken', 'authtoken', 'secretkey', 'privatekey', 'otp', 'authorization']);
/* labels whose value must hold a digit: "CVV: 123", "PIN code: 4821", "session=ab12…" */
const DIGIT = new Set(['cvv', 'cvc', 'cvv2', 'cvc2', 'pincode', 'session', 'sessionid', 'otpcode', 'authcode', 'mfacode',
  'ssn', 'nin', 'dob', 'birthdate', 'birthday', 'sortcode', 'expiry']);
/* "Verification code", "one-time code": the word before "code" that makes it a secret */
const CODE_KIND = new Set(['verification', 'security', 'time', 'auth', 'confirmation', 'pin', 'access', 'otp', 'sms', 'login', 'backup', 'recovery', 'mfa', 'sort', 'post', 'postal', 'zip']);
/* "Date of birth", "Expiry date": when "birth" and "date" name something about a person or a card */
const DATE_OF = new Set(['birth', 'expiry', 'expiration']);
/* "Customer name", "Billing address": a person's name or address. The word before keeps "File name" and "IP address" out */
const PERSON = new Set(['full', 'first', 'last', 'middle', 'maiden', 'family', 'given', 'customer', 'client', 'patient', 'contact', 'cardholder', 'holder', 'employee', 'member', 'beneficiary', 'payee', 'guest', 'student', 'tenant', 'your']);
const PLACE = new Set(['billing', 'home', 'street', 'postal', 'mailing', 'shipping', 'delivery', 'residential', 'customer', 'client', 'patient']);
const FIELD = new Set(['surname', 'forename', 'cardholder']);
/* "Basic dXNlcjpwYXNz", "Bearer eyJ…": a value that looks like a credential */
const SCHEME = new Set(['bearer', 'basic']);
const WEAK = new Set(['key', 'pass', 'pin', 'pw']);
type LabelKind = 'strong' | 'weak' | 'digit' | 'scheme' | 'field';
/* "MYSQL_ROOT_PASSWORD", "newPassword", "X-Api-Key", "Password1": the parts of a label, lower case, numbers dropped */
const parts = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[\s_.-]+/).map(p => p.toLowerCase().replace(/\d+$/, '')).filter(Boolean);

/** What kind of label a word is, judged by its last part or last two ("DB_PASSWORD", "X-Api-Key"), or null. `prev` is
 *  the word before it on its line, for "Verification code". */
function labelKind(bare: string, prev = ''): LabelKind | null {
  if (!/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(bare)) return null;
  const p = parts(bare);
  if (!p.length || p.length > 6) return null;
  const last = p[p.length - 1], two = p.slice(-2).join('');
  if (p.length === 1 && WEAK.has(last)) return 'weak';
  if (STRONG.has(two) || STRONG.has(last)) return 'strong';
  if (DIGIT.has(two) || DIGIT.has(last)) return 'digit';
  if (SCHEME.has(last) && p.length === 1) return 'scheme';
  const before = p.length > 1 ? p[p.length - 2] : parts(unwrap(prev)).pop() ?? '';
  if (last === 'code' && CODE_KIND.has(before)) return 'digit';
  if ((NUMBER.test(last) && NUMBER_OF.has(before)) || (last === 'date' && DATE_OF.has(before)) || (last === 'birth' && before === 'of')) return 'digit';
  if (FIELD.has(last) || (last === 'name' && PERSON.has(before)) || (last === 'address' && PLACE.has(before))) return 'field';
  /* "admin_pass", "user-pin"; a key only after a word that makes it one ("license_key", not "primaryKey") */
  if (p.length > 1 && (last === 'pass' || last === 'pin' || last === 'pw')) return 'weak';
  if (p.length > 1 && last === 'key' && KEY_KIND.test(before)) return 'strong';
  return null;
}
/* "Card number", "Account no", "Social security number": the word before "number" that makes what follows private */
const NUMBER_OF = new Set(['card', 'account', 'acct', 'security', 'insurance', 'passport', 'licence', 'license', 'routing', 'iban', 'tax', 'ssn', 'social', 'customer', 'patient', 'member']);
const NUMBERED = /^(account|acct|a\/c|sin|ssn|nin|iban)$/i;
const NUMBER = /^(number|no|nr|num|#)$/i;
/* what stands before a name in a command or a script: "--password", "-Token", "$env:DB_PASSWORD" */
const LEAD = /^[{("'`]*(?:\$env:|\$\{?|--?(?=[A-Za-z]))/i;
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

/** An address the reader dropped a dot of ("10.417.22", "104.17.22"): three groups, one of them too big for an address and
 *  two groups when it is cut. A version ("3.0.123") is none of these. */
function almostIpv4(s: string): boolean {
  const m = s.match(/^(\d{1,6})[.,](\d{1,6})[.,](\d{1,6})(?:\/\d{1,2})?(?::\d+)?$/);
  if (!m) return false;
  const g = m.slice(1, 4), big = g.filter(x => Number(x) > 255);
  return big.length === 1 && [1, 2, 3].some(n => { const a = big[0].slice(0, n), b = big[0].slice(n); return !!b && b.length < 4 && Number(a) <= 255 && Number(b) <= 255 && !/^0\d/.test(b); }) && !DATED.test(s);
}

function validIpv4(s: string): boolean {
  const m = s.match(/\d{1,3}(\.\d{1,3}){3}/);
  return !!m && m[0].split('.').every(o => Number(o) <= 255);
}

/* postgres://user:password@host */
const LOGIN_URL = /^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/i;

/** A Canadian social insurance number, in its three groups. */
const sin = (s: string) => /^\d{3}[ -]\d{3}[ -]\d{3}$/.test(s) && luhn(s.replace(/\D/g, ''));

/** What kind of private thing a single word is, if any. */
export function classify(raw: string): Kind | null {
  /* "ip=10.0.0.1", "<john@x.com>", "'10.0.0.1'": judge the value, not its wrapping */
  const s = unwrap(raw.trim().replace(/^[A-Za-z_-]{1,20}[:=](?=\S)(?!\/\/)/, ''));
  if (s.length < 4) return null;
  if (EMAIL.test(s)) return 'email';
  if (MAC.test(s)) return 'mac';
  if ((IPV4.test(s.replace(/,/g, '.')) && validIpv4(s.replace(/,/g, '.'))) || almostIpv4(s)) return 'ip';
  if (IPV6.test(s) && (s.match(/:/g)?.length ?? 0) >= 2 && /[0-9a-f]{2,}/i.test(s) && !/^\d+:\d+(:\d+)?$/.test(s)) return 'ip';
  if (LOGIN_URL.test(s) || (/^https?:\/\//i.test(s) && URL_KEY.test(s))) return 'url';
  if (SSN.test(s) || sin(s)) return 'secret';
  const digits = s.replace(/[\s()-]/g, '');
  if (/^\d{13,19}$/.test(digits) && luhn(digits)) return 'card';
  if (iban(s)) return 'iban';
  /* a phone number written as one word: 613-555-1234, +16135551234, (613)555-1234 */
  if (PHONE.test(s) && !DATED.test(s) && /^\+?\d{10,15}$/.test(digits) && /[-()+.]/.test(s)) return 'phone';
  /* long runs of letters and digits mixed (keys, hashes, JWTs) */
  if (s.length >= 20 && /^[A-Za-z0-9+/=_.-]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s) && !looksLikePath(s)) return 'token';
  if (/^[0-9a-f]{24,}$/i.test(s)) return 'token';
  /* the same with a letter or two read as a sign ("ghp_5CL7QEr9Zz)3eGa7", "ed)JmN…"), or its known start: letters, digits
     and capitals change places all along, as no word or name does */
  const clear = s.replace(/[()[\]{}?,;|¥€§~=—_]/g, '');
  if (s.length >= 18 && s.length - clear.length <= 4 && /^[A-Za-z0-9.:!-]+$/.test(clear) && !looksLikePath(s) && !DATED.test(s)
    && (clear.match(/[a-z](?=[A-Z0-9])|[0-9](?=[A-Za-z])|[A-Z](?=[0-9])/g)?.length ?? 0) >= (/^(gh[pousr]|sk|pk|xox|AKIA|eyJ)/.test(s) ? 3 : 6)) return 'token';
  /* serial numbers: 8+ characters, letters and digits, mostly upper case; not a code or a ticket (ORD-5031, PROJ-1234) */
  /* a date read with a letter in it ("2026-12-O1") is still a date */
  const day = /^\d{4}-\d\d-\d\d$/.test(s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5'));
  if (!CODE.test(s) && !TICKET.test(s) && !day && s.length >= 8 && s.length < 20 && /^[A-Z0-9-]+$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s) && (s.match(/\d/g)?.length ?? 0) >= 3) return 'serial';
  /* the reader ran two words together ("Gi0/110.0.1.0/30", "Mail:jo@x.com|"): an address inside is one all the same */
  if (/(?<=[a-z]\d+\/(?:\d+\/)*\d|[:=|([,;])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?![\w.])/i.test(s)) return 'ip';
  if (!looksLikePath(s)) {
    if (/[\w.+-]+@[\w-]+(\.[a-z]{2,})+/i.test(s)) return 'email';
  }
  return null;
}

/* a change or a fault by its number: what a report is about, not a serial */
const TICKET = /^(CHG|INC|REQ|RITM|PRB|TASK|CASE|TKT|SCTASK|WO|SR)-?\d{3,12}$/i;
const CODE = /^[A-Z]{2,6}-\d{1,5}$/;
/* "SN: ABC-12345" is a serial number all the same */
const SERIAL = /^(s\/n|sn|serial)$/i;

/** File names and paths (screenshot-2026-12-01.png, /home/user/project2) are long and mixed but not secrets. */
function looksLikePath(s: string): boolean {
  return /\.(png|jpe?g|gif|bmp|webp|pdf|txt|log|docx?|xlsx?|pptx?|zip|json|ya?ml|csv|html?|js|ts|py|exe)$/i.test(s)
    || (s.includes('/') && !/[+=]/.test(s) && s.split('/').every(p => /^[A-Za-z0-9._-]*$/.test(p) && !/^[A-Za-z0-9]{20,}$/.test(p)));
}

/** "password=hunter2", "DB_PASSWORD=x" in one word: the value after the label, or null. A label that needs a digit
 *  ("session=", "cvv=") gives no value without one. */
function labelled(word: string): { value: string } | null {
  /* "Server=db;User=sa;Password=x", "{\"token\":\"x\"": each part can be a label with its value */
  const cut = word.split(/[;&{?,]/).filter(Boolean);
  if (cut.length > 1) {
    const got = cut.map(labelled);
    return got.find(g => g && g.value.length >= 3) ?? got[got.length - 1];
  }
  const m = word.replace(LEAD, '').match(/^["'`]?([A-Za-z][A-Za-z0-9_.-]{1,39})["'`]?\s*[:=]\s*(.*)$/);
  const k = m ? labelKind(m[1]) : null;
  if (!m || !k) return null;
  const value = unwrap(m[2]);
  if (k === 'digit' && value && !/\d/.test(value)) return null;
  return { value };
}

/** A value with an IBAN's shape and check digits (DE89 3704 0044 0532 0130 00): letters and digits without spaces. */
function iban(s: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let r = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) for (const d of String(parseInt(ch, 36))) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

/* "Password is hunter22", "PIN = 4821", "Password — hunter22": the word between a label and its value */
const LINK = /^(is|was|=|:|-|–|—|:=)$/i;
/* words after a label with no ":" that make it a sentence, not a value ("Password is required", "token to use") */
const MESSAGE = /^(required|incorrect|invalid|wrong|too|not|missing|empty|correct|weak|strong|expired|optional|case|changed|saved|set|reset|hidden|shown|needed|the|a|an|to|for|and|or|of|in|on|at|by|with|from|must|should|will|can|cannot|has|have|does|do|manager|field|settings|policy|length|strength|hint|again|here|below|above)$/i;
/* "API key", "license key": a weak label that is a strong one after these words */
const KEY_KIND = /^(api|secret|private|access|license|licence|product|recovery|encryption|wifi|wi-fi|network|security|activation)$/i;
const bareOf = (s: string) => unwrap(s.replace(LEAD, '')).replace(/[:=]$/, '');
/* the next label on a line ends a value: "token:", "Password", but not "secret123", which is a value */
const nextLabel = (s: string) => labelKind(bareOf(s)) === 'strong' && (/[:=]$/.test(s) || !/\d/.test(s));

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
    if (nextLabel(n.s)) break;
    out.push(n); prev = n;
  }
  return { words: out, linked };
}

/** A label alone on its line ("Password" over a field): the words on the line directly below it, starting with one
 *  under the label, within two line heights. */
function valueBelow(words: Word[], i: number): Word[] {
  const lab = words[i];
  const below = words.filter(n => n.line !== lab.line && n.y > lab.y + lab.h / 2 && n.y - (lab.y + lab.h) <= 2.5 * lab.h);
  /* the nearest word under the label itself: a menu beside the form has lines of its own, often a little higher */
  const under = below.filter(n => n.x < lab.x + lab.w && n.x + n.w > lab.x).sort((a, b) => a.y - b.y)[0];
  if (!under) return [];
  const row = below.filter(n => n.line === under.line).sort((a, b) => a.x - b.x);
  let k = row.findIndex(n => n.x < lab.x + lab.w && n.x + n.w > lab.x);
  /* "Card number" over "4111 1111 …": the value starts under the label's first word */
  while (k && row[k].x - (row[k - 1].x + row[k - 1].w) <= 2 * Math.max(row[k].h, row[k - 1].h)) k--;
  const out = [row[k]];
  for (const n of row.slice(k + 1)) {
    const prev = out[out.length - 1];
    if (n.x - (prev.x + prev.w) > 3 * Math.max(prev.h, n.h) || nextLabel(n.s)) break;
    out.push(n);
  }
  return out;
}

/** A label that heads a column of a table: the values under it, row by row. Empty when it is no such heading. */
function columnBelow(words: Word[], i: number): Word[][] {
  const lab = words[i], row = words.filter(n => n.line === lab.line).sort((a, b) => a.x - b.x), k = row.indexOf(lab);
  const wide = (a?: Word, b?: Word) => !a || !b || b.x - (a.x + a.w) > 1.4 * Math.max(a.h, b.h);
  if (row.length < 2 || !wide(row[k - 1], lab) || !wide(lab, row[k + 1])) return [];
  const from = Math.max(lab.x - 2 * lab.h, k ? row[k - 1].x + row[k - 1].w : -Infinity), to = row[k + 1]?.x ?? Infinity;
  const lines = new Map<number, Word[]>();
  for (const n of words) if (n.line !== lab.line && n.y > lab.y + lab.h / 2) lines.set(n.line, [...(lines.get(n.line) ?? []), n]);
  const out: Word[][] = [];
  let end = lab.y + lab.h;
  for (const ws of [...lines.values()].sort((a, b) => a[0].y - b[0].y)) {
    if (ws[0].y - end > 2 * lab.h) break;
    end = Math.max(end, ws[0].y + ws[0].h);
    const mine = ws.filter(n => n.x >= from && n.x < to - lab.h / 2).sort((a, b) => a.x - b.x);
    /* a rule under the headings, an empty cell */
    if (/[\p{L}\p{N}]/u.test(mine.map(n => n.s).join(''))) out.push(mine);
  }
  return out;
}

/* "db-prod-02", "srv01.corp.example": a computer's name */
const HOST = /^(?=.*\d)[a-z][a-z0-9]*([-.][a-z0-9]+)+$/i;
const HOST_WORD = /^(server|servers|host|hostname|node|machine|computer|database)$/i;
/** Computer names, only where the words beside them say so (an address next to it, "server db-prod-02"), and an address
 *  the reader lost a dot of beside such a name ("db-prod-02 (10.47.22)"). */
function besideHosts(words: Word[]): Map<Word, Kind> {
  const out = new Map<Word, Kind>();
  words.forEach((w, i) => {
    const s = unwrap(w.s).replace(/:$/, '');
    if (!HOST.test(s) || looksLikePath(s) || CODE.test(s) || DATED.test(s)) return;
    const [prev, next] = [words[i - 1], words[i + 1]].map(n => (n && n.line === w.line ? n : undefined));
    const lost = (n?: Word) => !!n && /^\d{1,6}([.,]\d{1,6}){2,3}$/.test(unwrap(n.s));
    const named = !!prev && HOST_WORD.test(unwrap(prev.s).replace(/:$/, ''));
    if (!named && !lost(prev) && !lost(next)) return;
    out.set(w, 'host');
    for (const n of [prev, next]) if (n && lost(n)) out.set(n, 'ip');
  });
  return out;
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
  /* the reader was not sure of a single word ("4111 1111" in thin type came back as "AMM Im"): what it is can't be told */
  const unread = (ws: Word[]) => ws.length > 0 && ws.every(x => x.c < 30);
  const used = new Set<Word>(), hosts = besideHosts(words);
  const secret = (ws: Word[]) => { out.push({ kind: 'secret', text: ws.map(x => x.s).join(' '), words: ws, ...box(ws) }); ws.forEach(x => used.add(x)); };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (used.has(w)) continue;
    const lab = labelled(w.s);
    const bare = bareOf(w.s);
    /* "Expiry date: 11/28": the label is its last word */
    if (/^expiry$/i.test(bare) && /^date/i.test(words[i + 1]?.s ?? '')) continue;
    const prevWord = words[i - 1];
    const kind = labelKind(bare, prevWord && prevWord.line === w.line ? prevWord.s : '');
    const after = valueAfter(words, i);
    let value = after.words.filter(x => !used.has(x));
    /* "password=correct horse battery": the whole word goes, and the rest of the line with it */
    if (lab && lab.value.length >= 3) { secret([w, ...value]); continue; }
    /* "Password" alone on its line, its value on the line under it */
    if (!after.words.length && kind && kind !== 'weak') value = valueBelow(words, i).filter(x => !used.has(x));
    /* a name or an address: only what stands in its own field (after a ":", under the label, or a clear gap away), never
       the rest of a sentence */
    if (kind === 'field') {
      const next = after.words[0], own = /[:=]$/.test(w.s) || !next || next.x - (w.x + w.w) > 1.2 * w.h;
      const col = own ? columnBelow(words, i).map(ws => ws.filter(x => !used.has(x))).filter(ws => ws.length) : [];
      if (col.length) { col.forEach(secret); continue; }
      if (own && value.length && !nextLabel(value[0].s) && labelKind(bareOf(value[0].s)) === null && !MESSAGE.test(unwrap(value[0].s))) { secret(value); continue; }
    }
    /* "Account 00451277889", "SIN 046 454 286": the number straight after its name */
    if (NUMBERED.test(bare) && value[0] && /^\d[\d-]*[,.;)]?$/.test(value[0].s)) {
      const run = value.slice(0, value.findIndex(x => !/^\d[\d-]*[,.;)]?$/.test(x.s)) >>> 0);
      if (run.map(x => x.s.replace(/\D/g, '')).join('').length >= 6) { secret(run); continue; }
    }
    const long = value.map(x => unwrap(x.s)).join(' ').length >= 3;
    /* "password: correct horse battery staple", "PSK hunter22", "Password is hunter22": every word after the label on
       its line. Key, pass and pin count only with a ":", "=" or "is" and a value with a digit or sign ("the key point",
       "Pin on screen" are not secrets), or a number right after ("PIN 4821"), or as "API key". */
    const sep = /[:=]$/.test(w.s) || (lab !== null && !lab.value);
    /* "--password hunter" on a command line needs no sign in its value */
    const flag = /^["'`]?--?[A-Za-z]/.test(w.s);
    const first = value[0] ? unwrap(value[0].s) : '';
    const text = value.map(x => x.s).join(' ');
    const weak = kind === 'weak' && (
      sep
      || (after.linked && /[\d\W_]/.test(first))
      || (/^(pin|pass)$/i.test(bare) && /^\d{3,12}$/.test(first))
      || (!!prevWord && prevWord.line === w.line && KEY_KIND.test(unwrap(prevWord.s)) && /^key$/i.test(bare) && (after.linked || /\d/.test(first))));
    /* without ":", "=" or "is", a value must hold a digit or a sign: "Secret Santa party" and "Token ring" are words */
    const plain = sep || flag || after.linked || /[\d\p{P}\p{S}]/u.test(first);
    const strong = (kind === 'strong' && plain) || (kind === 'digit' && (/\d/.test(text) || unread(value)))
      || (kind === 'scheme' && /^[A-Za-z0-9+/=_.~-]{8,}$/.test(first)) || (lab !== null && !lab.value && (kind !== 'digit' || /\d/.test(text)));
    const message = !sep && MESSAGE.test(first);
    if (!sep && (kind === 'strong' || kind === 'digit')) {
      const col = columnBelow(words, i).map(ws => ws.filter(x => !used.has(x))).filter(ws => ws.map(x => x.s).join('').length >= 3 && (kind === 'strong' || ws.some(x => /\d/.test(x.s))));
      if (col.length) { col.forEach(secret); continue; }
    }
    if ((strong || weak) && value.length && long && !message) { secret(value); continue; }
    const user = USER.exec(w.s);
    if (user && !NO_USER.test(user[1]) && !classify(w.s)) {
      /* only the name is covered: the rest of the path says where the problem is */
      const from = user.index + user[0].length - user[1].length, ch = w.w / w.s.length;
      out.push({ kind: 'user', text: user[1], words: [w], ...box([{ ...w, x: w.x + from * ch, w: user[1].length * ch }]) }); used.add(w); continue;
    }
    const k = classify(w.s) ?? hosts.get(w) ?? (prevWord && prevWord.line === w.line && SERIAL.test(unwrap(prevWord.s).replace(/:$/, '')) && CODE.test(unwrap(w.s)) ? 'serial' : null);
    if (k) { out.push({ kind: k, text: w.s, words: [w], ...box([w]) }); used.add(w); continue; }
    /* an email read as two words: "buyer7" "@example.com" */
    const nx = words[i + 1];
    if (nx && nx.line === w.line && !used.has(nx) && nx.x - w.x - w.w < w.h * 0.6 && (nx.s.startsWith('@') || w.s.endsWith('@')) && /@[\w-]+(\.[a-z]{2,})+/i.test(w.s + nx.s)) { out.push({ kind: 'email', text: w.s + nx.s, words: [w, nx], ...box([w, nx]) }); used.add(w); used.add(nx); continue; }
    /* an IBAN in groups of four: "DE89 3704 0044 0532 0130 00", the whole run */
    if (/^[A-Z]{2}\d{2}$/.test(w.s)) {
      const run = [w];
      for (let j = i + 1; j < words.length && run.length < 9; j++) {
        const n = words[j], p = run[run.length - 1];
        if (n.line !== w.line || used.has(n) || !/^[A-Z0-9]{1,4}$/.test(n.s) || n.x - (p.x + p.w) > 2 * Math.max(p.h, n.h)) break;
        run.push(n);
        if (n.s.length < 4) break;
      }
      const joined = run.map(x => x.s).join('');
      if (iban(joined)) { out.push({ kind: 'iban', text: run.map(x => x.s).join(' '), words: run, ...box(run) }); run.forEach(x => used.add(x)); continue; }
    }
    /* phone numbers and card numbers split over two to four words on one line */
    for (let n = 4; n >= 2; n--) {
      const ws = words.slice(i, i + n);
      if (ws.length < n || ws.some(x => x.line !== w.line || used.has(x) || DATED.test(unwrap(x.s)))) continue;
      /* "… 0343 6467, jane@bank.example": the comma after the last group is no part of the number */
      const joined = ws.map(x => x.s).join(' ').replace(/[,.;:)\]]+$/, '');
      const digits = joined.replace(/[\s()-]/g, '');
      const kind: Kind | null = sin(joined) ? 'secret' : /^\d{13,19}$/.test(digits) && luhn(digits) ? 'card' : PHONE.test(joined) && digits.replace(/^\+/, '').length >= 10 && digits.replace(/^\+/, '').length <= 15 ? 'phone' : null;
      if (kind) { out.push({ kind, text: joined, words: ws, ...box(ws) }); ws.forEach(x => used.add(x)); break; }
    }
  }
  /* text that could not be read: covered when the guess looks private (an email's @, a long number, a key), or when it
     stands in a column under or over something that is */
  const open = words.filter(w => w.unsure && !used.has(w)), found = [...out];
  for (const w of open) {
    const t = w.s.replace(/\s/g, ''), key = t.length >= 14 && /\d/.test(t) && /\p{Lu}/u.test(t) && /\p{Ll}/u.test(t);
    const col = found.some(f => { const a = f.words[0]; return Math.abs(a.x - w.x) < a.h * 0.7 && Math.abs(a.y - w.y) < a.h * 4 && a.line !== w.line && w.w > a.w * 0.4; });
    if (/[\w.-]@[\w-]/.test(t) || (t.match(/\d/g)?.length ?? 0) >= 7 || key || col) { out.push({ kind: /@/.test(t) ? 'email' : 'secret', text: w.s, words: [w], ...box([w]) }); used.add(w); }
  }
  return out;
}
