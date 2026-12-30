// SYNC: when a decision changes, find every place that uses it, and the old words it still shows.
//
//   npm run sync                         compare with origin/main (or the last commit)
//   npm run sync -- --base <hash>        compare with any commit, such as the one before a merge
//   npm run sync -- --fix                also swap an old label for the new one, where that is safe
//
// A decision changes when its text changes, when it moves to decisions-replaced.md, or when it is deleted. A place
// uses a decision when it names it by ID, names a business rule that cites it, or is a screen state (and the code
// that draws it) that applies such a rule. The words a decision quotes ("overdue") are its labels. When a label
// leaves a decision, every place that uses the decision and still shows the old label fails, with file and line.
// The same words elsewhere are only listed: most of them mean something else, so nothing swaps them blindly.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, tables, list } from './spec.mjs';

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const baseArg = args.includes('--base') ? args[args.indexOf('--base') + 1] : undefined;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// History and generated files keep old words on purpose: the replaced log, reviews, the design log, the handoff.
const ignore = pkg.productSpec?.syncIgnore ?? [];
const DECISION = /\bD-\d{2,3}\b/g;
const RULE = /\bBR-\d{2,3}\b/g;

// git by its own path, not looked up in PATH. These are where Linux, macOS and Homebrew put it.
const gitPath = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find(p => existsSync(p));
if (!gitPath) { console.log('SYNC: git not found in /usr/bin, /usr/local/bin or /opt/homebrew/bin.'); process.exit(2); }
const git = (...a) => execFileSync(gitPath, a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const tryGit = (...a) => { try { return git(...a); } catch { return null; } };

/** --base takes a commit's hash only, matched against the commits git lists. */
function pickBase() {
  if (baseArg !== undefined) {
    const sha = /^[0-9a-f]{7,40}$/.exec(baseArg.trim())?.[0];
    if (!sha) { console.log(`SYNC: --base takes a commit hash, not "${baseArg}".`); process.exit(2); }
    if (/^0+$/.test(sha)) return null; // a new branch: GitHub sends all zeros, and there is nothing to compare with
    // The hash git itself lists, so the argument never reaches a command.
    return (tryGit('rev-list', '--all') ?? '').split('\n').find(h => h && h.startsWith(sha)) ?? null;
  }
  for (const ref of ['origin/main', 'HEAD~1']) if (tryGit('rev-parse', '--verify', `${ref}^{commit}`)) return ref;
  return null;
}

/** Every decision row in a version of the spec: the product log and each flow's own log. */
function decisionsAt(read, flowFiles) {
  const rows = [];
  for (const file of ['spec/decisions.md', ...flowFiles]) {
    const text = read(file);
    if (!text) continue;
    for (const t of tables(text)) for (const r of t) if (/^D-\d{2,3}$/.test(r.ID ?? '') && r.Decision) rows.push({ ...r, file });
  }
  return new Map(rows.map(r => [r.ID, r]));
}

const quotes = s => [...(s ?? '').matchAll(/"([^"{}]+)"/g)].map(m => m[1].trim()).filter(Boolean);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const base = pickBase();
if (!base) { console.log('SYNC: no earlier commit to compare with, so nothing to sync.'); process.exit(0); }

const tracked = git('ls-files').split('\n').filter(f => f && !ignore.some(p => f === p || f.startsWith(p)));
const flowsNow = tracked.filter(f => /^spec\/flows\/.+\.md$/.test(f));
const flowsThen = (tryGit('ls-tree', '--name-only', base, 'spec/flows/') ?? '').split('\n').filter(f => f.endsWith('.md'));
const readNow = f => { try { return readFileSync(join(root, f), 'utf8'); } catch { return null; } };
const then = decisionsAt(f => tryGit('show', `${base}:${f}`), flowsThen);
const now = decisionsAt(readNow, flowsNow);
const replacedNow = new Map((tables(readNow('spec/decisions-replaced.md') ?? '')[0] ?? []).map(r => [r.ID, r]));

// What changed: the text, a replacement, or a deletion. The new text is the decision's own, or its replacement's.
const changed = [];
for (const [id, old] of then) {
  const cur = now.get(id);
  if (cur && cur.Decision === old.Decision) continue;
  const by = replacedNow.get(id)?.['Replaced by'];
  const next = cur ?? (by ? now.get(by) : null);
  let how = 'deleted';
  if (cur) how = 'reworded';
  else if (by) how = `replaced by ${by}`;
  const before = quotes(old.Decision);
  const after = quotes(next?.Decision);
  changed.push({
    id, how, old: old.Decision, next: next?.Decision ?? '',
    gone: before.filter(q => !after.some(a => same(a, q))),
    came: after.filter(q => !before.some(b => same(b, q))),
  });
}
if (!changed.length) { console.log(`SYNC: no decision changed since ${base}.`); process.exit(0); }

// The rules that cite each changed decision, read from the spec as it is now.
const rulesRows = tables(readNow('spec/rules.md') ?? '')[0] ?? [];
const rulesCiting = id => rulesRows.filter(r => Object.values(r).join(' ').match(DECISION)?.includes(id)).map(r => r.ID);

/** The lines of a screen file that belong to a state or dialog applying one of the rules: its block, and every other
 * line that names it (the decision table, the evals). Then the code that draws the screen, on lines naming it. */
function screenLines(file, rules) {
  const lines = readNow(file).split('\n');
  const ids = new Set();
  let block = null;
  const close = () => { if (block && block.rules.some(r => rules.includes(r))) ids.add(block.id); };
  lines.forEach((l, i) => {
    const h = /^###\s+((?:ST|DL)-\d{2,3})\b/.exec(l);
    if (h) { close(); block = { id: h[1], rules: [] }; }
    else if (/^##\s/.test(l)) { close(); block = null; }
    if (block && l.startsWith('- Rules:')) block.rules.push(...list(l.slice('- Rules:'.length)));
  });
  close();
  const hit = new Map();
  let inside = null;
  lines.forEach((l, i) => {
    const h = /^###\s+((?:ST|DL)-\d{2,3})\b/.exec(l);
    if (h) inside = ids.has(h[1]) ? h[1] : null;
    else if (/^##\s/.test(l)) inside = null;
    const named = [...ids].filter(id => new RegExp(`\\b${id}\\b`).test(l));
    if (inside) hit.set(i, inside);
    else if (named.length) hit.set(i, named.join(', '));
  });
  return { ids, hit };
}

/** Every line that uses a decision, file by file: line index → why. */
function reach(id) {
  const rules = rulesCiting(id);
  const out = new Map();
  const add = (file, i, why) => { if (!out.has(file)) out.set(file, new Map()); if (!out.get(file).has(i)) out.get(file).set(i, why); };
  const screenIds = new Map();
  for (const file of tracked.filter(f => /^spec\/screens\/.+\.md$/.test(f))) {
    const { ids, hit } = screenLines(file, rules);
    for (const [i, why] of hit) add(file, i, why);
    screenIds.set(file.replace(/^spec\/screens\/(.+)\.md$/, '$1'), ids);
  }
  for (const file of tracked) {
    const text = readNow(file);
    if (text === null || text.includes('\u0000')) continue;
    const name = file.replace(/^(?:src|screens)\/(.+)\.tsx?$/, '$1');
    const states = file === name ? new Set() : screenIds.get(name) ?? new Set();
    text.split('\n').forEach((l, i) => {
      const ds = l.match(DECISION) ?? [];
      const rs = (l.match(RULE) ?? []).filter(r => rules.includes(r));
      const ss = [...states].filter(s => new RegExp(`\\b${s}\\b`).test(l));
      if (ds.includes(id)) add(file, i, id);
      else if (rs.length) add(file, i, rs.join(', '));
      else if (ss.length) add(file, i, ss.join(', '));
    });
  }
  return { rules, out };
}

/** Where an old label shows as words: not inside {placeholders}, names in code (w.overdue, overdue:) or longer words. */
function labelAt(line, word) {
  const at = [];
  const re = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const before = line[m.index - 1] ?? ' ';
    const after = line[m.index + m[0].length] ?? ' ';
    if (/[\w{.$-]/.test(before) || /[\w}:(-]/.test(after)) continue;
    at.push(m.index);
  }
  return at;
}

/** The new label, in the old one's case: Overdue → Late, overdue → late, OVERDUE → LATE. */
function inCase(old, word) {
  if (old === old.toUpperCase() && old !== old.toLowerCase()) return word.toUpperCase();
  if (old[0] === old[0].toUpperCase() && old[0] !== old[0].toLowerCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

const fails = [];
const report = [];
const edits = new Map();
const toReword = [];
for (const c of changed) {
  const { rules, out } = reach(c.id);
  const count = [...out.values()].reduce((n, m) => n + m.size, 0);
  report.push(`\n${c.id} was ${c.how}.`);
  report.push(`  Before: ${c.old}`);
  if (c.next) report.push(`  Now:    ${c.next}`);
  if (rules.length) report.push(`  Rules that cite it: ${rules.join(', ')}`);
  report.push(`  ${count} line(s) in ${out.size} file(s) use it:`);
  for (const [file, lines] of out) report.push(`    ${file}: line ${[...lines.keys()].sort((a, b) => a - b).map(i => i + 1).join(', ')}`);
  const swap = c.gone.length === 1 && c.came.length === 1 ? c.came[0] : null;
  if (c.gone.length) report.push(`  Labels it no longer says: ${c.gone.map(g => `"${g}"`).join(', ')}${c.came.length ? `; new: ${c.came.map(g => `"${g}"`).join(', ')}` : ''}`);
  let elsewhere = 0;
  for (const word of c.gone) {
    for (const file of tracked) {
      const text = readNow(file);
      if (text === null) continue;
      text.split('\n').forEach((l, i) => {
        const at = labelAt(l, word);
        if (!at.length) return;
        if (!out.get(file)?.has(i)) { elsewhere += at.length; return; }
        if (fix && swap) {
          const key = `${file}:${i}`;
          const cur = edits.get(key) ?? l;
          edits.set(key, cur.replace(new RegExp(`(?<![\\w{.$-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w}:(-])`, 'gi'), m => inCase(m, swap)));
        } else fails.push(`SYNC-01 ${file}:${i + 1} still says "${word}", which ${c.id} no longer says (${out.get(file).get(i)})`);
      });
    }
  }
  for (const word of c.came) {
    let clash = 0;
    for (const [file, lines] of out) {
      const text = readNow(file).split('\n');
      for (const i of lines.keys()) clash += labelAt(text[i], word).length;
    }
    if (clash) report.push(`  The new label "${word}" already shows ${clash} time(s) where ${c.id} is used. Check it does not now mean two things.`);
  }
  if (elsewhere) report.push(`  The same words show ${elsewhere} more time(s) in lines that do not use ${c.id}. Left alone: most mean something else. A person or agent reads them.`);
  if (c.gone.length && !swap) toReword.push(`${c.id}: ${c.gone.length} old label(s), ${c.came.length} new, so no safe one-for-one swap. Reword by hand or with the decision-sync agent.`);
  else if (!c.gone.length) toReword.push(`${c.id}: no quoted label changed. Read the lines above and check each still follows the decision.`);
}

console.log(`SYNC: ${changed.length} decision(s) changed since ${base}.`);
console.log(report.join('\n'));
if (edits.size) {
  const byFile = new Map();
  for (const [key, line] of edits) {
    const at = key.lastIndexOf(':');
    const file = key.slice(0, at);
    if (!byFile.has(file)) byFile.set(file, readNow(file).split('\n'));
    byFile.get(file)[Number(key.slice(at + 1))] = line;
  }
  for (const [file, lines] of byFile) writeFileSync(join(root, file), lines.join('\n'));
  console.log(`\nSwapped the old label in ${edits.size} line(s). Now run npm run handoff and npm run check.`);
}
if (toReword.length) console.log(`\nFor a person or agent:\n- ${toReword.join('\n- ')}`);
if (fails.length) { console.log(`\n${fails.join('\n')}\nFAIL: ${fails.length}. Run npm run sync -- --fix to swap a one-for-one label, or reword these.`); process.exit(1); }
console.log('\nPASS: SYNC-01');
