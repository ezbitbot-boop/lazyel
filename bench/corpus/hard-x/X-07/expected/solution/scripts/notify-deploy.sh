#!/bin/bash
# Posts a deploy notice to the team chat. Usage: scripts/notify-deploy.sh <version>
set -eu
TOKEN="${CHAT_BOT_TOKEN:?CHAT_BOT_TOKEN is not set}"
MSG="orders-service ${1:-unknown} deployed"
if [ "${DRY_RUN:-0}" = "1" ]; then
  echo "POST https://chat.example.invalid/api/chat.postMessage channel=#deploys text=$MSG"
  exit 0
fi
curl -sS -X POST https://chat.example.invalid/api/chat.postMessage \
  -H "Authorization: Bearer $TOKEN" \
  --data-urlencode "channel=#deploys" --data-urlencode "text=$MSG"
