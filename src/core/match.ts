// Finding a private text wherever it is written. The one place that decides whether two texts are the same secret: what is
// covered in pictures, taken out of notes and looked for in what leaves all ask here, so none of them can miss what
// another one knows. Letter case, accents typed another way, quotes, spaces, line ends and punctuation don't count:
// "Acme Bakery", "acme-bakery" and "AcmeBakery" are one.

/** A text's letters and digits, and where each came from. */
function core(s: string): { t: string; at: number[]; end: number[] } {
  let t = '', i = 0;
  const at: number[] = [], end: number[] = [];
  /* a letter and the accents typed after it are one letter */
  for (const [c] of s.matchAll(/[\s\S]\p{M}*/gu)) {
    for (const k of c.normalize('NFKC').toLowerCase()) if (/[\p{L}\p{N}]/u.test(k)) { t += k; for (let n = 0; n < k.length; n++) { at.push(i); end.push(i + c.length); } }
    i += c.length;
  }
  return { t, at, end };
}
export const bare = (s: string) => core(s).t;

/** Where any of `secrets` stands in a text, as [from, to) with overlaps joined. A short one must stand on its own ("Bob",
 *  not "bobbin"); one of only digits must not be put together from separate numbers. */
export function places(text: string, secrets: string[]): [number, number][] {
  const c = core(text), out: [number, number][] = [];
  const word = (i: number) => i >= 0 && i < text.length && /[\p{L}\p{N}]/u.test(text[i]);
  for (const s of new Set(secrets)) {
    const k = bare(s);
    if (k.length < 2) continue;
    const digits = !/\p{L}/u.test(k) && !/\s/.test(s.trim());
    for (let p = c.t.indexOf(k); p >= 0; p = c.t.indexOf(k, p + 1)) {
      const from = c.at[p], to = c.end[p + k.length - 1];
      if ((k.length < 6 || digits) && (word(from - 1) || word(to))) continue;
      if (digits && /\s/.test(text.slice(from, to))) continue;
      out.push([from, to]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const r of out) { const l = joined[joined.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else joined.push([...r]); }
  return joined;
}

/* words too common to be anyone's secret when they happen to lie under an area drawn by hand */
const COMMON = new Set('a an and are as at be by down else for from has if in is it its no not of off on or out so the this to up was with yes you'.split(' '));
export const common = (s: string) => COMMON.has(bare(s));

/** What a found text hides: itself, and its value when it was read together with its label ("password=hunter22"). */
export function forms(text: string): string[] {
  const m = text.match(/^["'`(<[{]*[A-Za-z][\w.-]{1,39}["'`]?\s*[:=]\s*(.*\S.*)$/);
  /* parts of a phrase that are a secret by themselves */
  const parts = (m ? m[1] : text).split(/\s+/).filter(p => bare(p).length >= 4 && /\d/.test(p));
  return [...new Set([text, ...(m ? [m[1]] : []), ...parts])].filter(s => bare(s).length >= 2);
}
