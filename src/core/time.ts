// Times written so they read the same anywhere.
/** A time with its zone, so it reads the same anywhere: "2026-12-21 17:05:09 -05:00". */
export function zoned(ms: number): string {
  if (!ms) return 'Time not known';
  const d = new Date(ms), off = -d.getTimezoneOffset(), p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19).replace('T', ' ')} ${off < 0 ? '-' : '+'}${p(off / 60)}:${p(off % 60)}`;
}
