---
name: finalize
description: "Finish the change this session made: review it through Codex (the codex-review skill), fix what the review confirms, run the tests the final review calls for, and commit it as one commit of only this change. Never pushes. Use when the user says \"финализируй\", \"финализируй в fast\", \"finalize\" or /finalize — the command is itself the explicit request to commit."
user-invocable: true
argument-hint: "[fast]"
---

# /finalize — review, fix, commit

"Финализируй" asks for three things at once: a review, fixes for what it finds,
and a commit. It is the explicit request that AGENTS.md's "never commit on your
own initiative" rule waits for, and it covers only the change at hand.

**A fix that needs no answer is made right away.** A finding whose fix is
settled by the finding itself, the code and the repo's rules is fixed at once,
without asking, even when the review phrases it as a question.

**A question holds the commit.** Sometimes the review, a fix or a test raises a
question that only the user can answer: how something should behave, which of
two fixes to take when nothing in the code or the rules decides between them,
whether a finding is wanted at all. When that happens:

1. Finish everything that does not depend on the answer.
2. Do not commit.
3. Report what is done and ask the question.
4. Commit only once the user has answered **and** said to commit ("коммить",
   "финализируй" again). An answer alone is not that.

## 1. Pin down what is being finalized

The change this session made for the current task: its own files, and its own
hunks in files other sessions also changed. Nothing else in the tree belongs to
it.

- **Ask first** if it is unclear what belongs: the session worked on several
  things, or part of the work is already committed.
- **Nothing of this session's is uncommitted:** say so and stop.

## 2. Review it — the codex-review skill

Follow `.claude/skills/codex-review/SKILL.md`, steps 1–5:

- Pick a target that covers exactly this change.
- Pass an `--about` that says what the change is for.
- Add `--fast` when the request says "fast" ("финализируй в fast", "быстро").
- When Codex is unavailable, review the change yourself, as that skill says.
- The first round includes the duplicate check, once per change, as that skill
  says. When that check did not answer, check the change for duplicated code
  yourself.

## 3. Fix what the review confirms

- Fix the confirmed findings that step 6 of the codex-review skill says get
  fixed, and the way it says: a duplicate always, by reusing or extending the
  existing code instead of the copy; on round 2+, fix only P1s, real
  user-facing P2s, and AGENTS.md violations (set aside P3 nits and synthetic
  multi-factor races). Keep the reason for each rejected or set-aside one, for
  the report, and note deliberate out-of-scope choices in `--about`.
- Before sending any fix round back to Codex, run every unit test in `src/tests/`
  referencing the edited modules or methods (found via `grep`, never `vitest
  related`) plus `node_modules/.bin/tsc --noEmit` when types changed so a broken
  test or mock never reaches Codex as a `[P1]`.
- Review and fix in rounds, as step 6 of the codex-review skill says:
  - every round on the whole change, with fixes after each — never one on only
    the fixes since the round before (`--since`);
  - only production logic fixes for a **P1 or P2** (or a substantial duplicate
    refactor) trigger another full round; fixing only P3, comment, or test-only
    items ends the review once tests/tsc/lint pass;
  - **round caps and automatic gate:** at most **3** reviews for small changes
    (≤150 prod lines in round 1) and **5** for larger changes; also stop if
    `scripts/codex-review.sh` exits **5** (prod-diff bloat ≥2× of R1 by ≥120
    lines, 3 rounds without fewer findings, or cap exceeded), if a fix would
    require new stateful machinery beyond R1/reference clients, or if findings
    recur. Never pass `--continue` on your own — hold the commit, open with the
    3-line Review health summary (trend, prod-diff growth, how many findings
    came from earlier review fixes, recommendation), and let the user decide.
- A finding that needs a redesign, or whose fix could go more than one way with
  nothing in the code or the rules to choose between them: a question for the
  user, so the commit waits (see the top). Every other fix is made right away.

## 4. Run the tests

Run what AGENTS.md's final review calls for, for what the change touches:

- the test files that cover it (`node_modules/.bin/vitest run <files>`);
- `node_modules/.bin/tsc --noEmit` when types changed (`node scss-types.js` only if `*.module.scss` changed);
- `node_modules/.bin/oxlint --type-aware <changed-files>` (during iterations, plain `node_modules/.bin/oxlint <changed-files>` checks all syntax/style/a11y rules in ~1 s without spawning `tsgolint`);
- a heavy suite only when it can observe the change. Run it directly in the
  background so the harness notifies on completion — never wrap it in
  `nohup ... &` + `sleep` / `while` polling loops.

Then act on the results:

- **The change broke a test:** fix it and run the test again. Never commit with
  a failure the change caused.
- **A failure that is not the change's** (it fails on HEAD too, or it is flaky):
  commit, and name it in the report.

## 5. Commit — this change only, never pushed

- **Where:** one commit on the branch the checkout is on. In the main checkout
  that is master. In a worktree it is the worktree's branch; merging that into
  master is a separate request.
- **Only this change goes in:**
  - Files that are wholly yours: `git commit --only -F <message> -- <paths>`.
    Anything else that is staged stays staged.
  - Files that also carry other sessions' hunks: build the commit from HEAD plus
    only your hunks, in a temporary index, never with `git add -A` or a bare
    `git commit`.
  - Afterwards, `git status` must still show the other sessions' changes as they
    were.
- **Message:** the repo's style. The title says what changed for the user, and
  the body says why and what, with bullets for the parts. End it with the
  attribution trailer the session's instructions give.
- **Local rules:** run whatever check the local, untracked notes require before
  a commit (`AGENTS.local.md`).
- **Never** push, amend a commit that is not this change's, or force anything.

## 6. Report

When a round cap, review gate (exit 5), or non-convergence held the commit,
**start with the 3-line Review health block** from step 7 of the `codex-review`
skill (findings trend, prod-diff growth from R1, how many findings came from
earlier review fixes + recommendation) before anything else.

The user typed one word, but the answer is as full as for the whole request it
stands for: what was reviewed, what was found and done about it, what was
tested, and what was committed. A bare "Финализировал." or "Done." is not a
report.

- **The change:** what it does and why, in a few sentences, as the commit
  message tells it.
- **The commit:** its hash and title.
- **The review:** who reviewed (Codex with its model, and fast if it was, or this
  session because Codex was unavailable), and who made the duplicate check. Each
  finding of either, marked as one of:
  - fixed;
  - confirmed but set aside, and why;
  - rejected, and why;
  - fixed without another review round.
- **The tests:** what ran with its result, what was skipped and why.
- **Anything left open.** When a question held the commit, the questions, with
  what each answer would change.
