# Changelog

Each version is a git tag (`v0.1.0`, `v0.1.1`). `npm run spec` prints the version on its first line, so a product that copies the kit can say which version it runs. A change to how the kit works gets a new minor version; a fix gets a new patch.

## 0.3.0, 2026-12-31

- The behaviour check also reads the text a person sees on every built screen, and warns (SYNC-02) where a label that left a decision still shows, with the evals it shows in. It catches a label written into the screen with no ID, which the sync cannot see. A warning, not a failure: the same word can mean something else there. In CI it compares with the branch the pull request merges into (`SYNC_BASE`).
- `harness/changed.mjs`: which decisions changed, and which labels left them, shared by the sync and the behaviour check.

## 0.2.0, 2026-12-30

- `npm run sync`: when a decision changes, it lists every line that uses it (lines that name it, the rules that cite it, the screen states that apply those rules, the code that draws them) and fails on one that still shows a quoted label the decision no longer says (SYNC-01). It runs on every pull request in `checks.yml`.
- `npm run sync -- --fix` swaps a one-for-one label, in its case, only in those lines. The same words elsewhere are counted, never changed.
- `.claude/agents/decision-sync.md`: the agent for rewording, labels that do not swap one for one, and a new label that already means something else.
- SPEC-11 names a glossary term instead of "undefined".

## 0.1.1, 2026-12-30

- The example runs on ai-ready-design-system 1.1.1 (a905bc8), which fixed a closed Dialog that still showed. The example's screen has three dialogs. The checks and the handoff give the same results as before.
- `npm run spec` prints the kit's version on its first line.
- `checks.yml` stops after 15 minutes, and a new push to a pull request cancels the run it replaces. The template `templates/.github/workflows/spec.yml` cancels the same way.
- README, "How to use it": a required check in a private repository needs GitHub Pro or Team.

## 0.1.0, 2026-12-01

The first version: the spec in two levels (product and feature), with IDs for every item; the spec check, the behaviour check and the look check; the handoff; `npm run context` for one feature; the spec review by a synthetic user, with light reviews for rewording; the rules watch; the optional design check and design log; decisions with Expected, Considered instead and what we learned. Up to commit 29ec8b2.
