# Builds docs/SceneBrick-Theory-of-Everything.pdf from docs/THEORY-OF-EVERYTHING.md.
# Python 3.11+ and Playwright's Chromium (`python -m playwright install chromium`). Nothing is fetched: the Markdown is
# turned into print HTML here (a small converter for what the document uses) and printed by the local Chromium.
#
#   python scripts/toe_pdf.py            writes the PDF
#   python scripts/toe_pdf.py --html X   also keeps the print HTML at X (to look at pages)
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'docs' / 'THEORY-OF-EVERYTHING.md'
OUT = ROOT / 'docs' / 'SceneBrick-Theory-of-Everything.pdf'
ACCENT = '#0b7a75'

CSS = f"""
@page {{ size: A4; margin: 20mm 18mm 20mm 18mm; }}
* {{ box-sizing: border-box; }}
html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
body {{ margin: 0; color: #16181d; font: 10.5pt/1.5 "Segoe UI", system-ui, -apple-system, sans-serif; }}
h1, h2, h3, h4 {{ color: {ACCENT}; line-height: 1.25; break-after: avoid; }}
h1 {{ font-size: 20pt; margin: 0 0 6pt; }}
h2 {{ font-size: 15pt; margin: 20pt 0 8pt; padding-bottom: 3pt; border-bottom: 0.6pt solid {ACCENT}; }}
h3 {{ font-size: 12pt; margin: 14pt 0 5pt; }}
h4 {{ font-size: 10.5pt; margin: 11pt 0 4pt; }}
h2.part {{ break-before: page; }}
p {{ margin: 0 0 7pt; }}
ul, ol {{ margin: 0 0 7pt; padding-left: 16pt; }}
li {{ margin: 1.5pt 0; }}
li > ul, li > ol {{ margin: 2pt 0 0; }}
hr {{ border: 0; border-top: 0.6pt solid {ACCENT}; margin: 12pt 0; }}
a {{ color: inherit; }}
code {{ font: 9pt Consolas, "Cascadia Mono", monospace; background: #f1f2f4; padding: 0.5pt 3pt; border-radius: 2pt; }}
pre {{ background: #f4f5f7; border: 0.5pt solid #e1e3e8; border-radius: 3pt; padding: 7pt 9pt; margin: 0 0 9pt;
       font: 8.6pt/1.35 "Cascadia Mono", Consolas, monospace; white-space: pre; overflow: hidden; break-inside: avoid; }}
pre code {{ background: none; padding: 0; font: inherit; }}
table {{ border-collapse: collapse; width: 100%; margin: 0 0 10pt; font-size: 9.6pt; }}
th, td {{ text-align: left; vertical-align: top; padding: 4pt 6pt; border-bottom: 0.5pt solid #d5d8de; }}
th {{ border-bottom: 0.8pt solid {ACCENT}; font-weight: 600; }}
tr {{ break-inside: avoid; }}
em {{ color: #3d4250; }}
.title {{ height: 250mm; display: flex; flex-direction: column; justify-content: center; break-after: page; }}
.title .rule {{ width: 40mm; border-top: 1.2pt solid {ACCENT}; margin: 0 0 14pt; }}
.title h1 {{ font-size: 32pt; color: #16181d; margin: 0 0 4pt; }}
.title .sub {{ font-size: 16pt; color: {ACCENT}; margin: 0 0 20pt; }}
.title p {{ color: #5d6273; font-size: 11pt; margin: 0 0 4pt; }}
"""

FOOTER = ('<div style="width:100%;font:8pt Segoe UI,system-ui,sans-serif;color:#5d6273;padding:0 18mm;'
          'display:flex;justify-content:space-between"><span>SceneBrick: The Theory of Everything</span>'
          '<span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>')


def inline(t: str) -> str:
    """Code spans first (their insides stay as typed), then links, bold and italics."""
    parts = re.split(r'(`[^`]+`)', t)
    out = []
    for p in parts:
        if p.startswith('`') and p.endswith('`') and len(p) > 1:
            out.append('<code>' + html.escape(p[1:-1]) + '</code>')
            continue
        p = html.escape(p, quote=False)
        p = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'<a href="\2">\1</a>', p)
        p = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', p)
        p = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])', r'<em>\1</em>', p)
        out.append(p)
    return ''.join(out)


def cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip('|').split('|')]


def lists(lines: list[str]) -> str:
    """Bullets and numbered items, nested by indent."""
    out, stack = [], []
    for raw in lines:
        if not raw.strip():
            continue
        m = re.match(r'^(\s*)([-*]|\d+\.)\s+(.*)$', raw)
        if not m:
            out.append(' ' + inline(raw.strip()))
            continue
        ind, mark, text = len(m.group(1)), m.group(2), m.group(3)
        tag = 'ol' if mark[0].isdigit() else 'ul'
        while stack and stack[-1][0] > ind:
            out.append(f'</li></{stack.pop()[1]}>')
        if stack and stack[-1][0] == ind:
            out.append('</li>')
        else:
            stack.append((ind, tag))
            out.append(f'<{tag}>')
        out.append('<li>' + inline(text))
    while stack:
        out.append(f'</li></{stack.pop()[1]}>')
    return ''.join(out)


def convert(md: str) -> str:
    lines = md.splitlines()
    out, i, n = [], 0, len(lines)
    is_item = re.compile(r'^\s*([-*]|\d+\.)\s+')
    while i < n:
        line = lines[i]
        if line.startswith('```'):
            j = i + 1
            while j < n and not lines[j].startswith('```'):
                j += 1
            out.append('<pre><code>' + html.escape('\n'.join(lines[i + 1:j])) + '</code></pre>')
            i = j + 1
        elif m := re.match(r'^(#{1,4})\s+(.*)$', line):
            lvl = len(m.group(1))
            cls = ' class="part"' if lvl == 2 and re.match(r'\d+\.', m.group(2)) and m.group(2).split('.')[0] in ('5', '7', '11', '13') else ''
            out.append(f'<h{lvl}{cls}>{inline(m.group(2))}</h{lvl}>')
            i += 1
        elif line.strip() == '---':
            # a rule in the Markdown: the h2 rule already separates parts in print
            pass
            i += 1
        elif line.lstrip().startswith('|') and i + 1 < n and re.match(r'^\s*\|[\s:|-]+\|\s*$', lines[i + 1]):
            head = cells(line)
            j = i + 2
            rows = []
            while j < n and lines[j].lstrip().startswith('|'):
                rows.append(cells(lines[j]))
                j += 1
            t = '<table><thead><tr>' + ''.join(f'<th>{inline(c)}</th>' for c in head) + '</tr></thead><tbody>'
            t += ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in rows)
            out.append(t + '</tbody></table>')
            i = j
        elif is_item.match(line):
            j = i
            block = []
            while j < n and (is_item.match(lines[j]) or (lines[j].startswith('  ') and lines[j].strip())):
                block.append(lines[j])
                j += 1
            out.append(lists(block))
            i = j
        elif not line.strip():
            i += 1
        else:
            j = i
            para = []
            while j < n and lines[j].strip() and not re.match(r'^(#{1,4}\s|```|\||---\s*$)', lines[j]) and not is_item.match(lines[j]):
                para.append(lines[j].strip())
                j += 1
            out.append('<p>' + inline(' '.join(para)) + '</p>')
            i = j
    return '\n'.join(out)


def page(md: str) -> str:
    version = re.search(r'Version ([\d.]+)', md)
    body = md
    first = body.find('\n---')
    if body.startswith('# ') and first > 0:
        body = body[first + 4:]
    title = ('<section class="title"><div class="rule"></div><h1>SceneBrick</h1>'
             '<div class="sub">The Theory of Everything</div>'
             '<p>How every part of SceneBrick works, in plain words.</p>'
             f'<p>Version {version.group(1) if version else ""}</p></section>')
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SceneBrick: The Theory of Everything'
            f'</title><style>{CSS}</style></head><body>{title}{convert(body)}</body></html>')


def main() -> None:
    from playwright.sync_api import sync_playwright
    doc = page(SRC.read_text(encoding='utf-8'))
    if '--html' in sys.argv:
        Path(sys.argv[sys.argv.index('--html') + 1]).write_text(doc, encoding='utf-8')
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        p = b.new_page()
        p.set_content(doc, wait_until='load')
        p.pdf(path=str(OUT), format='A4', print_background=True, display_header_footer=True,
              header_template='<div></div>', footer_template=FOOTER,
              margin={'top': '20mm', 'bottom': '20mm', 'left': '18mm', 'right': '18mm'})
        b.close()
    print(f'Wrote {OUT}')


if __name__ == '__main__':
    main()
