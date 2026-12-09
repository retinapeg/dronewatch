#!/bin/bash
# PreToolUse hook for the Bash tool (wired up in .claude/settings.json).
#
# The deny rules in settings.json stop the Read and Edit tools opening the
# private files. They cannot see inside a shell command, so this script reads
# the command Claude is about to run and refuses it (exit 2) when it
#   - names .env*, .viso-demo-secret or dronewatch.db in any way,
#   - force-stages ignored files (git add -f),
#   - runs git reset --hard or git clean,
#   - force-pushes (--force*, -f, or a +refspec).
#
# It matches text, so it is a guard against mistakes, not a sandbox: a command
# that reaches a file through a wildcard (cat *.db) is not caught here.
# tests: pipe {"tool_input":{"command":"..."}} in and read the exit code.

command -v jq >/dev/null 2>&1 || { echo "guard-bash: jq is not installed, so no command can be checked. Install jq." >&2; exit 2; }
cmd="$(jq -r '.tool_input.command // empty')" || { echo "guard-bash: could not read the command." >&2; exit 2; }

deny() {
  echo "Blocked by .claude/hooks/guard-bash.sh: $1" >&2
  exit 2
}
has() { printf '%s' "$cmd" | grep -Eq -- "$1"; }

# A command split over lines with a trailing backslash is one command.
continued=$'\\\n'
cmd="${cmd//"$continued"/ }"

# "git", any options before the subcommand (--no-pager, --git-dir=x, -c a=b,
# -C dir), then the subcommand.
GIT='(^|[^[:alnum:]_.-])git([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+'
# A short-option cluster containing f, or a long --force option.
FORCE='[[:space:]](--force[a-z-]*|-[a-zA-Z]*f[a-zA-Z]*)([[:space:]=]|$)'

# .env preceded by anything but a letter, digit or underscore: catches .env,
# ./.env.local and "$dir/.env", not .venv, os.environ or process.env.
has '(^|[^[:alnum:]_])\.env'   && deny "the command names a .env* file (private, may hold the webhook secret)."
has '\.viso-demo-secret'       && deny "the command names .viso-demo-secret (private)."
has 'dronewatch\.db'           && deny "the command names dronewatch.db (the local database is off limits)."

has "${GIT}add[^;&|]*${FORCE}"        && deny "git add -f can stage ignored private files."
has "${GIT}reset[^;&|]*--hard"        && deny "git reset --hard discards work."
has "${GIT}clean([[:space:]]|\$)"     && deny "git clean deletes untracked files."
has "${GIT}push[^;&|]*${FORCE}"       && deny "force pushes are not allowed."
has "${GIT}push[^;&|]*[[:space:]]['\"]?\\+[^[:space:]]" && deny "a +refspec is a force push."

exit 0
