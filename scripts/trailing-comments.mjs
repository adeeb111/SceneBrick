// A `// note` after code on the same line is a trap: code added to the end of that line later becomes part of the
// note, still compiles, and silently does nothing. This finds every one with the TypeScript parser (so strings,
// templates and regular expressions holding // are never mistaken for comments).
//   node scripts/trailing-comments.mjs            list them and fail if there are any (CI)
//   node scripts/trailing-comments.mjs --fix      turn each into /* note */, which has a definite end
//   node scripts/trailing-comments.mjs --suspect  list notes whose text looks like code that was swallowed
// Uses the TypeScript parser from devDependencies.
import ts from 'typescript';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const mode = process.argv[2] ?? '';
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.ts', '*.mjs', '*.js'], { encoding: 'utf8' }).split('\n')
  .filter(f => f && existsSync(f) && !f.startsWith('node_modules/') && !f.endsWith('.d.ts') && !f.startsWith('public/') && !/\.min\.js$/.test(f));

/** Every `//` comment that has code before it on its line, as [start, end] offsets. */
function trailing(name, text) {
  const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const out = new Map();
  const visit = node => {
    for (const r of ts.getTrailingCommentRanges(text, node.end) ?? []) if (r.kind === ts.SyntaxKind.SingleLineCommentTrivia) out.set(r.pos, r.end);
    node.getChildren(sf).forEach(visit);
  };
  visit(sf);
  // a trailing range also starts right after a token at the start of a line in rare cases: keep only real "code before"
  return [...out].filter(([pos]) => { const lineStart = text.lastIndexOf('\n', pos - 1) + 1; return text.slice(lineStart, pos).trim() !== ''; }).sort((a, b) => b[0] - a[0]);
}

const CODEY = /;\s*[A-Za-z_$][\w$.]*\s*[(=.[]|\)\s*;|\)\s*\{|^\s*(const|let|var|await|return|if|for|while)\b[^:]*[=(;]|=>\s*[{(\w]|\b\w+\([^)]*\)\s*;/;
let total = 0, changed = 0;
const suspects = [];
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const found = trailing(f, text);
  if (!found.length) continue;
  total += found.length;
  if (mode === '--suspect') {
    for (const [pos, end] of found) { const note = text.slice(pos + 2, end); if (CODEY.test(note)) suspects.push(`${f}:${text.slice(0, pos).split('\n').length}: //${note}`); }
  } else if (mode === '--fix') {
    let t = text;
    for (const [pos, end] of found) t = `${t.slice(0, pos)}/*${t.slice(pos + 2, end).replace(/\*\//g, '* /').replace(/\s+$/, '')} */${t.slice(end)}`;
    writeFileSync(f, t); changed++;
  } else console.log(`${f}: ${found.length}`);
}
// Rust (the desktop shell): no parser here, so string literals are blanked first and a // left after code is flagged.
// Rare raw strings (r#"…"#) holding // would show up here and can be written another way.
for (const f of execFileSync('git', ['ls-files', 'src-tauri/src/*.rs'], { encoding: 'utf8' }).split('\n').filter(Boolean)) {
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)'/g, "''");
    const at = code.indexOf('//');
    if (at > 0 && code.slice(0, at).trim() && mode !== '--fix') { total++; if (mode !== '--suspect') console.log(`${f}:${i + 1}`); }
  });
}
if (mode === '--suspect') { console.log(suspects.join('\n')); console.log(`${suspects.length} of ${total} notes look like code`); }
else if (mode === '--fix') console.log(`${total} notes after code turned into /* */ in ${changed} files`);
else if (total) { console.error(`${total} // notes after code. Write them as /* note */ (or on their own line): code added after a // is silently ignored.`); process.exit(1); }
else console.log('No // notes after code.');
