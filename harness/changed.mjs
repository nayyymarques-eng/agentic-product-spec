// Which decisions changed since an earlier commit, and which quoted labels left them. Read by the sync
// (harness/sync.mjs) and by the behaviour check, which looks for those labels on the built screens.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, tables } from './spec.mjs';

// git by its own path, not looked up in PATH. These are where Linux, macOS and Homebrew put it.
const gitPath = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find(p => existsSync(p));
export const git = (...a) => {
  if (!gitPath) throw new Error('git not found in /usr/bin, /usr/local/bin or /opt/homebrew/bin');
  return execFileSync(gitPath, a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
};
export const tryGit = (...a) => { try { return git(...a); } catch { return null; } };
export const readNow = f => { try { return readFileSync(join(root, f), 'utf8'); } catch { return null; } };

/** The commit to compare with. A hash given (--base, or SYNC_BASE in CI) is matched against the commits git lists,
 * so the argument never reaches a command. All zeros (a new branch on GitHub) or an unknown hash: null.
 * Without one: origin/main, or the last commit. Throws on a value that is not a hash. */
export function pickBase(given) {
  if (given !== undefined && given !== '') {
    const sha = /^[0-9a-f]{7,40}$/.exec(String(given).trim())?.[0];
    if (!sha) throw new Error(`a base must be a commit hash, not "${given}"`);
    if (/^0+$/.test(sha)) return null;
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

/** The decisions that changed since base: reworded, replaced or deleted, each with the quoted labels that left it
 * (gone) and the ones that came (came). The new text is the decision's own, or its replacement's. */
export function changedDecisions(base) {
  const flowsNow = (tryGit('ls-files', 'spec/flows/') ?? '').split('\n').filter(f => f.endsWith('.md'));
  const flowsThen = (tryGit('ls-tree', '--name-only', base, 'spec/flows/') ?? '').split('\n').filter(f => f.endsWith('.md'));
  const then = decisionsAt(f => tryGit('show', `${base}:${f}`), flowsThen);
  const now = decisionsAt(readNow, flowsNow);
  const replacedNow = new Map((tables(readNow('spec/decisions-replaced.md') ?? '')[0] ?? []).map(r => [r.ID, r]));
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
  return changed;
}
