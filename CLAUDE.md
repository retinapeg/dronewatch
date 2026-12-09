# DroneWatch: notes for Claude

Only what the code does not say. Everything else: read the code, README.md and docs/.

## Commands

The three checks, from the repository root (CI runs the same, plus a `pip-audit`):

```bash
.venv/bin/python -m pytest -q
node --test tests/*.test.cjs
.venv/bin/python -m compileall -q main.py dronewatch
```

One test file:

```bash
.venv/bin/python -m pytest -q tests/test_tracking.py
node --test tests/operator.test.cjs
```

Rebuild the hosted demo into `site/` (ignored, never committed; details in docs/HOSTED_DEMO.md):

```bash
python3 scripts/build_site_pages.py
.venv/bin/python scripts/build_site.py
rm -r site/api/paths            # on a rebuild only
.venv/bin/python scripts/build_site_paths.py
```

## Who decides what

- **Claude owns the code.** Work on a branch, open a pull request, and merge it yourself when CI is
  green. Do not ask Leo to review or merge.
- **Leo owns design decisions:** anything that changes what the product does or shows, a public
  interface (API routes, the Viso webhook, the operator view), or which of two approaches to take
  when they would behave differently for a user. Ask one question at a time, with two or three
  options and a recommendation. While waiting, do the work that does not depend on the answer.
- Naming, layout, refactoring, tests and how to build an agreed design are Claude's.

## Fixed

- The incidents table stays.
- `~/Projects/dronewatch-fixtures` is not part of this repo and is never touched.

## Enforced, not just written here

- `.claude/settings.json` and `.claude/hooks/guard-bash.sh`: `.env*`, `.viso-demo-secret` and
  `dronewatch.db` cannot be read, edited or staged; `git reset --hard`, `git clean` and force pushes
  are refused. The hook matches the text of a command, so a commit message or PR body that mentions
  one of those names must come from a file (`git commit -F`, `gh pr create -F`).
- GitHub rulesets: `main` takes changes only through a pull request with the `test` check green,
  admins included. `backup/*`, `neo/*` and the `archive/*` tags cannot be deleted or force-pushed.
