#!/usr/bin/env bash
# Stores the three SecureString parameters from docs/DEPLOYMENT.md. Never prints a value.
# Usage: bash scripts/put-secrets.sh [--rotate]
set -euo pipefail
export MSYS_NO_PATHCONV=1 # stop Git Bash on Windows turning /manja-watch into a file path

REGION="${AWS_REGION:-ap-southeast-2}"
PREFIX=/manja-watch
ROTATE=0
[[ "${1:-}" == "--rotate" ]] && ROTATE=1

count=$(aws ssm get-parameters-by-path --path "$PREFIX" --region "$REGION" --query 'length(Parameters)' --output text)
if [[ "$count" != "0" && "$ROTATE" != "1" ]]; then
  echo "Secrets already exist under $PREFIX. Refusing to overwrite. Run with --rotate to replace them." >&2
  exit 1
fi

read -rsp "Crew passcode (10 or more characters): " pass; echo
read -rsp "Type it again: " pass2; echo
[[ "$pass" == "$pass2" ]] || { echo "Passcodes do not match." >&2; exit 1; }
(( ${#pass} >= 10 )) || { echo "Passcode must be 10 or more characters." >&2; exit 1; }

# Values go through a private temp file so they never appear on a command line.
umask 077
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
tmpuri="file://$(cygpath -m "$tmp" 2>/dev/null || echo "$tmp")"

put() {
  printf '%s' "$2" >"$tmp"
  aws ssm put-parameter --name "$PREFIX/$1" --type SecureString --value "$tmpuri" --overwrite \
    --region "$REGION" --output text --query Version >/dev/null
  echo "Stored $PREFIX/$1"
}

put crew-passcode "$pass"
put session-secret "$(openssl rand -hex 32)"
put device-salt "$(openssl rand -hex 32)"
