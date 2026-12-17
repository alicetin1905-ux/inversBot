#!/usr/bin/env bash
# One-time setup on the Mac that runs the Bybit demo bot:
#   - git identity + saved GitHub token so runs can push state/demo/
#   - first upload of state/demo/ so the dashboard's Bybit demo tab fills
#   - cron: Bybit run hourly at :01 (right after the candle close), quick sync every 5 minutes
# Safe to run again: it replaces its own cron lines and leaves others alone.
#
#   cd ~/inversBot && bash scripts/setup-mac.sh
#
# Runs fine next to TradeBot on the same Mac: only THIS checkout's cron lines
# are replaced, TradeBot's stay as they are.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO_DIR="$(pwd)"
MODE="${1:-demo}"
case "$MODE" in
  demo) ;;
  *) echo "Unknown mode \"$MODE\" — run: bash scripts/setup-mac.sh   (or: bash scripts/setup-mac.sh demo)" >&2; exit 1 ;;
esac
USER_NAME="alicetin1905-ux"

echo "InversBot setup in $REPO_DIR (mode: $MODE)"

if [ ! -f .env ]; then
  echo "No .env here — create it first (cp .env.example .env, then add your Bybit key)." >&2
  exit 1
fi

git pull -q --rebase --autostash || true
chmod +x scripts/exchange-run.sh

git config user.name "$USER_NAME"
git config user.email "$USER_NAME@users.noreply.github.com"
git config credential.helper store

# Only ask for a token if none is saved for github.com yet. A token saved for
# TradeBot works here too once inversBot is added to its repository access
# (github.com → Settings → Developer settings → Fine-grained tokens → edit).
if ! grep -q "@github.com" "$HOME/.git-credentials" 2>/dev/null; then
  echo
  echo "Paste your GitHub token (fine-grained, inversBot (and TradeBot), Contents: Read and write)."
  echo "Nothing is shown while you paste — press Enter afterwards."
  read -r -s TOKEN
  echo
  [ -n "$TOKEN" ] || { echo "No token entered — stopping." >&2; exit 1; }
  umask 077
  printf 'https://%s:%s@github.com\n' "$USER_NAME" "$TOKEN" >> "$HOME/.git-credentials"
  chmod 600 "$HOME/.git-credentials"
  unset TOKEN
fi

# Make sure state exists (does one sync if the bot hasn't run here yet), then upload it.
if [ ! -f "state/$MODE/account.json" ]; then
  TRADEBOT_MODE="$MODE" node src/run.js --sync || true
fi
git add "state/$MODE/" 2>/dev/null || true
if ! git diff --cached --quiet; then
  git commit -q -m "Bybit $MODE state (setup)"
fi
if git push -q; then
  echo "✓ Upload to GitHub works."
else
  echo "✗ git push failed — the saved token probably doesn't cover inversBot yet." >&2
  echo "  Edit the token on GitHub and add inversBot to its repositories (Contents: Read and write)," >&2
  echo "  or, for a new token:" >&2
  echo "  Remove it with:  sed -i '' '/@github.com/d' ~/.git-credentials   then run this script again." >&2
  exit 1
fi

# Replace this checkout's earlier cron lines with the two we want (other
# bots' exchange-run.sh lines, e.g. TradeBot's, are kept). Staggered to :03
# so it doesn't start at the same second as TradeBot's :01 run.
RUN="$REPO_DIR/scripts/exchange-run.sh"
OTHER_JOBS="$(crontab -l 2>/dev/null | grep -vF "$RUN" || true)"
{
  [ -n "$OTHER_JOBS" ] && printf '%s\n' "$OTHER_JOBS"
  echo "3 * * * *   PUSH_STATE=1 $RUN $MODE"
  echo "2-59/5 * * * * PUSH_STATE=1 $RUN $MODE sync"
} | crontab -
echo "✓ Schedule installed:"
crontab -l | grep -F "$RUN"

echo
echo "Next: give every coin its margin — inverse contracts are paid in the coin itself."
echo "  node src/run.js --fund      (buys the missing coins on demo spot with USDT)"
echo "Done. Dashboard: https://alicetin1905-ux.github.io/inversBot/"
echo "Keep the Mac awake (System Settings → Energy → Prevent automatic sleeping)."
echo "Log: tail -30 $REPO_DIR/logs/$MODE.log"
