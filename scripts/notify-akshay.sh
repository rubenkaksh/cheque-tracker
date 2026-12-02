#!/usr/bin/env bash
# Send a WhatsApp message to Akshay about a cheque-tracker update (WhatsApp Business Cloud API).
# Usage: scripts/notify-akshay.sh "what changed"      (no argument: uses the last git commit subject)
# Config (env or .env.whatsapp, never committed): WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, AKSHAY_WA_NUMBER
#   (digits only, with country code, e.g. 97798XXXXXXXX), optional WHATSAPP_TEMPLATE (default hello_world).
# NOTE: the default hello_world template only says "Hello World"; set WHATSAPP_TEMPLATE to an approved template
# with one body variable to deliver the change text (language code is en).
# Without all three it prints the message and exits 0 (dry run), so it is safe to wire into a deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.whatsapp ] && set -a && . ./.env.whatsapp && set +a

msg="${1:-$(git log -1 --pretty=%s 2>/dev/null || echo 'cheque-tracker updated')}"
text="cheque-tracker update: ${msg}"

if [ -z "${WHATSAPP_TOKEN:-}" ] || [ -z "${WHATSAPP_PHONE_ID:-}" ] || [ -z "${AKSHAY_WA_NUMBER:-}" ]; then
  echo "[dry run] WhatsApp not configured; would send to Akshay: ${text}"
  exit 0
fi

# Outside a 24h chat window the Cloud API only allows approved templates. If WHATSAPP_TEMPLATE has one
# body variable, the text goes into it; the default hello_world template takes none.
tpl="${WHATSAPP_TEMPLATE:-hello_world}"
if [ "$tpl" = "hello_world" ]; then
  payload=$(jq -n --arg to "$AKSHAY_WA_NUMBER" '{messaging_product:"whatsapp",to:$to,type:"template",template:{name:"hello_world",language:{code:"en_US"}}}')
else
  payload=$(jq -n --arg to "$AKSHAY_WA_NUMBER" --arg t "$tpl" --arg text "$text" '{messaging_product:"whatsapp",to:$to,type:"template",template:{name:$t,language:{code:"en"},components:[{type:"body",parameters:[{type:"text",text:$text}]}]}}')
fi

out=$(mktemp)
trap 'rm -f "$out"' EXIT
code=$(curl -sS -o "$out" -w '%{http_code}' \
  -H "Authorization: Bearer ${WHATSAPP_TOKEN}" -H 'Content-Type: application/json' \
  -d "$payload" "https://graph.facebook.com/v21.0/${WHATSAPP_PHONE_ID}/messages")
if [ "$code" -ge 200 ] && [ "$code" -lt 300 ]; then
  echo "sent to Akshay: ${text}"
else
  echo "WhatsApp send FAILED (HTTP $code): $(cat "$out")" >&2
  exit 1
fi
