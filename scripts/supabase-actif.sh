#!/usr/bin/env bash
# Appelle la fonction keepalive() de la base (voir supabase.sql) avec l'adresse et la clé publique de config.js.
# Échoue si la base ne répond pas correctement : GitHub prévient alors par e-mail.
set -euo pipefail

config="$(dirname "$0")/../config.js"
url=$(sed -n "s/^const SUPABASE_URL = '\(.*\)';.*/\1/p" "$config")
key=$(sed -n "s/^const SUPABASE_KEY = '\(.*\)';.*/\1/p" "$config")
if [[ -z $url || -z $key ]]; then
  echo "Adresse ou clé Supabase introuvable dans config.js" >&2
  exit 1
fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT

for i in 1 2 3; do
  code=$(curl -sS --max-time 30 --retry 3 --retry-delay 10 -o "$body" -w '%{http_code}' \
    -X POST "$url/rest/v1/rpc/keepalive" \
    -H "apikey: $key" -H 'Content-Type: application/json' -d '{}') || code=${code:-000}
  if [[ $code != 200 ]]; then
    echo "Requête $i : réponse $code de Supabase" >&2
    cat "$body" >&2
    echo >&2
    if [[ $code == 404 ]]; then
      echo "La fonction keepalive() manque : exécuter la fin de supabase.sql dans Supabase > SQL Editor." >&2
    else
      echo "Le projet est peut-être en pause : le relancer depuis https://supabase.com/dashboard" >&2
    fi
    exit 1
  fi
  echo "Requête $i : la base a répondu $(cat "$body")"
  sleep "${PAUSE:-5}"
done
