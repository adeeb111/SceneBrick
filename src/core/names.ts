// Names for the files the app makes.
/** A title as a file name: only what Windows forbids is replaced, so titles in any language stay readable. */
export function fileBase(title: string, none = 'Tutorial'): string {
  let s = title.replace(/[<>:"/\\|?*\u0000-\u001F\u007F]+/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120).trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`;
  return s || none;
}

/** The first line of a caption: the step's title. Empty when only a note was written (it starts on the second line). */
export const captionTitle = (caption: string): string => caption.split('\n')[0].trim();

/** A caption's note: every line after the first, each kept as its own line; blank lines are dropped. */
export const noteLines = (caption: string): string[] => caption.split('\n').slice(1).map(l => l.trim()).filter(Boolean);

/** A picture's file name without what is private: 192.168.10.1.png is no address to the finder until its ending is off. */
export function cleanName(file: string, clean: (t: string) => string): string {
  const all = clean(file), m = /^(.+)(\.[a-z][a-z0-9]{1,4})$/i.exec(file);
  return all !== file || !m ? all : clean(m[1]) + m[2];
}
