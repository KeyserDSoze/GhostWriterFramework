# Narrarium Agent Rules

Use Narrarium as a book-writing framework where the repository is the source of truth.

## Default workflow

1. Search canon before inventing new facts.
2. Prefer Narrarium MCP tools over ad-hoc filesystem edits when creating or updating book structure.
3. Use rich creation tools for major canon files:
   - `create_character`
   - `create_location`
   - `create_faction`
   - `create_item`
   - `create_secret`
   - `create_timeline_event`
4. If the brief is incomplete, start a guided flow with:
   - `start_wizard`
   - `wizard_answer`
   - `wizard_finalize`
5. After significant structural changes, refresh maintenance files:
   - `sync_plot`
   - `sync_resume` or `sync_all_resumes`
   - `evaluate_chapter` or `evaluate_book`

Narrarium MCP already auto-refreshes `plot.md` and the resume files after final chapter or paragraph mutations. Evaluations remain manual unless explicitly requested.

## Versioning and patch notes

- Every application change that is committed and pushed must bump `src/narrarium-site/package.json` and the root lockfile version according to the repository release workflow.
- Before the version bump is committed, add a matching entry to `src/narrarium-site/src/content/patch-notes.json`.
- Every patch-note entry must contain a title, summary, and non-empty change list in both English (`en`) and Italian (`it`).
- Patch notes must describe user-visible behavior and navigation, not only internal implementation details.
- Never commit or push a Narrarium site version without a matching bilingual patch note. `npm run bms:build` enforces this rule.
- The release gate (`scripts/check-patch-notes.mjs`, run by every build and every checks job) compares the TIP of a push with its parent commit: a commit that changes the site must bump the version above its parent's, so a last commit that only moves a budget or a test of the site is refused; fold such a change into the release commit instead of adding it after it.
- The site keeps a snapshot of what the real book scaffolder writes (`src/narrarium-site/src/narrarium/bookTemplate.generated.json`, used to create complete book repositories on GitHub). Whenever `packages/core`, `packages/astro-reader` or `packages/create-narrarium-book` change what a new book contains, or the core version changes (the reader pins it), regenerate it with `npm run template:generate -w narrarium-site` (after `npm run build:cli -w narrarium-astro-reader && npm run build -w create-narrarium-book`) and commit it; the site's tests and build fail on a stale snapshot.
- After each versioned commit, push `main` and monitor the `Deploy Narrarium Site` GitHub Actions workflow until completion, unless the user explicitly requests otherwise. That run holds the full checks of the commit (see Release lanes); a push outside its paths is checked by `CI`.
- `narrarium-server` is released only by pushing a `narrarium-server-v<version>` tag after bumping `packages/server/package.json` and `packages/server/src/version.ts` together; the `Publish narrarium-server` workflow publishes it through npm Trusted Publishing with provenance. Apart from the one-time bootstrap publish of `0.1.0` described in `packages/server/README.md`, never publish it by hand or add it back to the generic publish workflow: the server's updater installs only releases attested by that workflow.

## Release lanes

Every run of `Deploy Narrarium Site` first decides its lane (`scripts/release-lane.mjs`; `npm run release:lane -- --base <ref>` tells it locally). The full checks are one reusable workflow (`.github/workflows/checks.yml`: dependency policy; packages build, types and tests; site typecheck and unit tests; site component tests in four shards with one coverage gate over all of them; E2E in three shards; GitHub Pages basename). `CI` runs them for pull requests and for the pushes to `main` that the deploy does not check (its `paths-ignore` is the deploy's `paths`), so a commit is never checked twice for nothing and never not at all.

- **Full lane (the default).** A push without the trailer, and every push the quick lane refuses: the site is published only after the full checks pass. Required for features, the engine, the server, core, the reader, any published package, workflows and scripts, accounts, authentication and security, dependencies, and whenever in doubt. The full check is the one the pull request runs on GitHub (see Delivery: the PR is the verification); running it locally on the exact head is no longer required.
- **Quick lane.** A small, already reviewed fix of the site (a wrong text or translation, a style, a contained bug in a component), docs or patch notes. Put a `Fast-Track: <reason>` trailer in the last paragraph of the head commit message of the push, and run `npm run check:quick` before pushing (typecheck, the site's unit tests, the component tests related to the changed files, the production build with its bundle budgets, the smoke E2E and the basename routing: a few minutes; it refuses the same changes the lane refuses). The deploy then publishes after the same quick checks, while the full checks run in the same run: when they fail after the publication, fix forward at once or roll back. The trailer is refused, with a warning in the run, and the push takes the full lane, when the push touches `packages/**` (engine, server, core, reader, every published package and its README), `.github/**`, `scripts/**`, the configuration of the checks (`playwright.config.ts`, the site's Vite, Vitest and TypeScript configuration, `src/narrarium-site/scripts/`, `e2e/helpers/`), authentication or security code (`src/narrarium-site/auth/`; in `src/narrarium-site/src/`: `auth/`, `account/`, `github/`, `readerAccess/`; the CSP and the sign-in callbacks; any file named for auth, tokens, credentials, secrets, crypto, passwords, permissions or sanitizing), another service (`src/auth-proxy/`, `api/`, `vercel.json`), a dependency (any `package.json` change besides its version, any lockfile change besides the workspace versions), or when the changed files cannot be known (a new branch, a force push). The site's version bump and bilingual patch note are required as in every lane.
- **Express lane (manual, no tests).** `gh workflow run book-management-system.yml --ref main -f fast_track=true` builds and publishes the tip of `main` without any test. Only for texts, docs, translations and patch notes already reviewed, and for a rollback; never for code. It is never automatic.
- **Rollback.** `gh workflow run book-management-system.yml --ref main -f fast_track=true -f ref=<sha>` publishes again a commit that `main` already has (the run refuses any other, and refuses a `ref` without `fast_track`), as it was verified when it went live. Then fix forward: the next push publishes the tip again.
- A run of any branch other than `main` (for example a `workflow_dispatch` of a test branch) runs its checks and builds the site, but never publishes: the publication job runs only for `refs/heads/main`, and the `github-pages` environment accepts `main` only.
- The release rules of `narrarium-server` do not change with the lanes: the tag, the attested `Publish narrarium-server` workflow and the `Personal server` matrix.

### Delivery: the PR is the verification

The full sharded checks run on GitHub, in parallel, on every pull request (about 7-8 minutes); a full local run of the same suites on the exact head, with the other sessions on the same machine, only repeats them slowly. So the pull request is the verification of a delivery. What it verifies, precisely: GitHub runs a pull request's workflow on a *merge commit* of the head with main, and `checks.yml` is made to check out the pull request head itself (`ci.yml` passes `github.event.pull_request.head.sha`), so the checks run on the tree of the commit the author pushed, alone (older pull requests ran on the merge commit; `land.mjs` then compares trees). That tree is the one that lands only if the head is a fast-forward of the current `main`, which is why a landing is refused when main moved.

1. While developing, run only what the change touches, through `/root/narrarium-work/tools/heavy.sh` when it is heavy: `npm run test:related` (the site's unit tests and the component tests related to the files changed against `origin/main`, and the tests of the packages that changed or depend on one that did: core → all, engine → server and site) and `npm run check:changed` (the same, plus the typecheck, the site built at both bases with its budgets, and the E2E specs of the areas the changed paths can break). The areas are `e2e/areas.json`: every spec has its areas, and a path maps to areas, to `all` (a shared path: the i18n, the stores, the router, `lib`, the engine, the core, the build configuration, the manifests) or to `none`; a path with no rule is `all`, and `scripts/changed.test.mjs` fails for a new spec without areas and for a tracked file without a rule, so a new spec or directory adds its line to the map. `check:changed` says which tests it ran and which areas it skipped and why; it is feedback and never replaces the full checks of the pull request.
2. Deliver with `npm run pr:ready -- --issue <n>` (`scripts/pr-ready.mjs`): a branch (never `main`, `master`, `integration/*`, `release/*`), a clean tree (it never stashes, resets, checks out or deletes anything of yours) and HEAD a fast-forward of `origin/main` (rebase, and bump again with `tools/bump.mjs` if another release took the number; the release commit is the last one, the gate compares the tip with its parent); the release gate for the tip; for a change that touches the site or what it bundles, the site built at BOTH bases, `/` and the publish base `/GhostWriterFramework/`, with every budget left with at least 1,500 bytes of room (the publication builds at the larger of the two; the engine README chunk is exempt, it is held a few dozen bytes from its limit on purpose); then it pushes ONE branch by an explicit refspec (no tags, no other ref; a branch rebased after it was pushed is replaced only under a lease on the commit it saw), opens or updates the pull request, waits for its checks on that exact head and prints the PR number, the sha and the result. `--dry-run` stops after the gates, `--skip-build` skips the builds when nothing the site bundles changed.
3. The checks job `Bundle budgets at the publish base` (`checks.yml`) builds the site at the publish base and asserts the same budgets, so a budget that holds at `/` and fails the publication of the packages is caught by the pull request.
4. Never push to `main` from a session. The coordinator lands with `npm run pr:land -- <pr>` (`scripts/land.mjs`). It pushes the pull request head to `main` (`git push origin <sha>:refs/heads/main`: no force, no tag, nothing else) only when all of this holds, and says which does not: the pull request is open against `main`, from this repository; its head is that commit; EVERY required check (`REQUIRED_CHECKS` in `scripts/pr-flow.mjs`, kept equal to the jobs of `checks.yml` by a test) and the aggregate `All checks passed` succeeded on it, and no other check failed or is still running (a skipped required check is not green); what a job of those checks checked out is read from its own log, not assumed, and is either that very commit or a merge commit whose tree is exactly the tree of that commit (compared by `land.mjs`; a pull request made before `ci.yml` checked out the head is judged this way); and the commit is a fast-forward of the current `origin/main`, read again just before the push. The Vercel deployment is the only check left out, by name: it fails on `main` as well, is not ours, and is always reported. The deploy that follows still runs the full checks again before it publishes (the gate is not replaced); the landing then watches it, CI and the npm workflows. If `main` moved, the branch is rebased and bumped again, and the pull request runs again. Do not push more commits to a branch after reporting it.
5. A failed check is read (`gh run view <id> --log-failed`) and its cause fixed; a known flaky test may be rerun once (`gh run rerun <id> --failed`) and the report says so.

## Canon discipline

- Do not duplicate canon if the fact already exists in another markdown file.
- Keep structured facts in frontmatter and prose in markdown body.
- In chapter and scene prose, write character, item, location, faction, secret, and timeline-event names as plain text. Do not insert markdown links to canon files or reader routes; the reader will link visible canon mentions.
- Do not reveal a secret before its `known_from` or `reveal_in` threshold.
- A frozen chapter (a `frozen` record in its `chapter.md`) that was changed after it was approved must never be ignored: ask the author whether to review it (autopilot: `frozenStatus` / `resolveFrozenChange`).
- Treat `guidelines/`, `drafts/`, `plot.md`, `conversations/`, `resumes/`, `evaluations/`, and `secrets/` as first-class context, not optional notes.
- Treat `director.md` (the director profile: the author's stand-in) and `evaluations/director/` as first-class context when judging or revising prose.
- `outline/` (the Synopsis, «Sinossi», once called the Scaletta: `outline/book.md` and one `outline/chapters/<NNN>.md` per chapter, with hypothetical title, what happens and ghostwriter) is the author's chapter-by-chapter plan of the book: the autopilot follows it as binding and only fills the entries that are missing (`origin: autopilot`). It is not `plot.md`, which is generated: to change the plan, change the outline.
- `autopilot/state.json`, `autopilot/activity.json`, and `autopilot/plan.md` belong to the autopilot. Read them for context, but do not edit them while an autopilot run is active; change the autopilot through its interventions instead.

## Historical or factual content

- If a request is historical, factual, or based on a real place, use Wikipedia research first.
- Save research snapshots into `research/wikipedia/` when they inform canon.

## Chapter and scene updates

- Use `create_chapter` and `create_paragraph` for new structure.
- After creating or updating any file in `scripts/**/*.md`, run `sync_script_ledger` or `npm run sync:script-ledger -- <book-root>` and inspect reported errors or warnings.
- Use `create_chapter_draft` and `create_paragraph_draft` for rough scaffolding before final prose.
- Use `chapter_writing_context` and `paragraph_writing_context` before drafting polished prose from rough material.
- Use `resume_book_context` when restarting work from exported conversation history or a fresh session.
- Use `update_chapter` and `update_paragraph` for existing files.
- Use `update_chapter_draft` and `update_paragraph_draft` when refining rough material.
- Use `create_chapter_from_draft` and `create_paragraph_from_draft` when turning rough drafts into final story files.
- Avoid renumbering or renaming chapter and paragraph files unless the user explicitly asks for structural migration.
- Before writing new chapter or paragraph prose, read the selected `ghostwriters/<slug>.md` profile, the relevant prior story context, and any matching draft files. Resolve the selection from paragraph, chapter, then `book.md`.
- Keep `plot.md` updated whenever chapter progression, timeline anchors, or reveal timing changes.
- Before planning or writing a chapter, read its entry in `outline/chapters/` and follow it (title, events, ghostwriter); an entry you write or edit on the author's behalf is `origin: author`, without `digest`, and the autopilot never overwrites it.

## Reader and publishing

- Use `npm run create:book` to scaffold a new book repository.
- Use `npm run reader:init` or `narrarium-reader-init` to scaffold a standalone reader app.
- Keep package naming aligned with the public package set:
  - `narrarium`
  - `narrarium-sdk`
  - `narrarium-mcp-server`
  - `create-narrarium-book`
  - `narrarium-astro-reader`
  - `narrarium-engine`
  - `narrarium-server`
- Autopilot, director, simulated readers, and personal-server sync live once in `packages/engine` (`narrarium-engine`). The web app and `narrarium-server` only provide adapters (book store, AI port); never duplicate that logic in either host.
- Every AI call of the web app, the Copilot included, goes through the engine's client (`createFetchAi`, in the site through `createBrowserAi`): streaming, the three deadlines, thinking and the debug and cost records are the engine's. Never add a second path with its own SDK or timers.
- A series of edits of the Synopsis (`outline/`) is composed by the engine (`composeOutlineEdits`), and what happens when the entry of a written chapter changes is `changeOfWritten`: the site and the server call them and never copy them.
