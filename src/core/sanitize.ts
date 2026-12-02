// Rich text that goes into text boxes (typed, pasted from Word/Excel/web, or read from a PDF)
// is cleaned to a small, safe set of tags and styles. No scripts, events or remote images. Web and mail links are kept
// as links so they survive Word and Markdown, but they are never followed inside PDFBrick (see main.ts).
const TAGS = new Set(['P', 'H1', 'H2', 'H3', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'SUB', 'SUP', 'BR',
  'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'BLOCKQUOTE', 'PRE', 'CODE', 'IMG', 'FONT', 'COL', 'COLGROUP', 'A']);
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'TITLE', 'META', 'LINK', 'HEAD', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'XML', 'O:P']);
const STYLES = ['font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration-line', 'text-decoration', 'color', 'background-color',
  'text-align', 'line-height', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'border-top', 'border-bottom', 'border-left', 'border-right', 'border-collapse', 'width', 'vertical-align', 'letter-spacing', 'text-indent',
  'list-style-type', 'text-transform', 'white-space', 'font-variant-caps', 'font-variant', 'tab-size'];
const ATTRS = new Set(['style', 'data-style', 'data-code', 'data-break', 'data-shade', 'data-header', 'data-banded', 'colspan', 'rowspan', 'src', 'alt', 'width']);

/** keepLinks: web and mail links stay (Word and Markdown); everywhere else (mail, the web, PDFs) they become text. */
export function sanitizeHtml(html: string, keepLinks = false): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  links = keepLinks;
  clean(doc.body);
  return doc.body.innerHTML;
}

let links = false;
function clean(el: Element) {
  for (const child of [...el.children]) {
    const tag = child.tagName.toUpperCase();
    if (DROP_WITH_CONTENT.has(tag) || tag.includes(':')) { child.remove(); continue; }
    if (!TAGS.has(tag)) { clean(child); child.replaceWith(...child.childNodes); continue; }
    if (tag === 'FONT') { /* old Word/execCommand markup → span with styles */
      const span = el.ownerDocument.createElement('span');
      const f = child.getAttribute('face'), c = child.getAttribute('color');
      if (f) span.style.fontFamily = f;
      if (c) span.style.color = c;
      span.append(...child.childNodes); child.replaceWith(span); clean(span); keepStyles(span); continue;
    }
    if (tag === 'A') {
      const href = child.getAttribute('href') ?? '';
      if (!links || !/^(https?:\/\/|mailto:)[^\s"<>]+$/i.test(href)) { clean(child); child.replaceWith(...child.childNodes); continue; }
      for (const a of [...child.attributes]) if (a.name.toLowerCase() !== 'href') child.removeAttribute(a.name);
      clean(child); continue;
    }
    if (tag === 'IMG' && !/^data:image\/(png|jpeg);base64,/.test(child.getAttribute('src') || '')) { child.remove(); continue; }
    // src and alt belong to pictures only
    for (const a of [...child.attributes]) { const n = a.name.toLowerCase(); if (!ATTRS.has(n) || ((n === 'src' || n === 'alt') && tag !== 'IMG')) child.removeAttribute(a.name); }
    keepStyles(child as HTMLElement);
    clean(child);
  }
  // comments and processing instructions
  for (const n of [...el.childNodes]) if (n.nodeType === Node.COMMENT_NODE || n.nodeType === Node.PROCESSING_INSTRUCTION_NODE) n.remove();
}

function keepStyles(el: HTMLElement) {
  const st = el.style;
  if (!st || !el.getAttribute('style')) return;
  const keep: string[] = [];
  for (const k of STYLES) {
    const v = st.getPropertyValue(k);
    if (v && !/url\(|expression|javascript:/i.test(v)) keep.push(`${k}:${v}`);
  }
  if (keep.length) el.setAttribute('style', keep.join(';')); else el.removeAttribute('style');
}
