#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"

if [[ "${CARDI_NGROK_SKIP_DB:-false}" != "true" ]]; then
  docker_cmd=(docker)
  if ! docker info >/dev/null 2>&1; then
    if ! command -v sudo >/dev/null 2>&1 || ! sudo -v; then
      echo "Docker socket access is denied. Enable Docker for this user or rerun with sudo access." >&2
      exit 1
    fi
    docker_cmd=(sudo docker)
  fi
  
  if ! compose_output=$("${docker_cmd[@]}" compose up -d postgres 2>&1); then
    if [[ "$compose_output" == *"network "*" does not exist"* ]]; then
      echo "Repairing stale Compose network (database volume is preserved)..."
      "${docker_cmd[@]}" compose down || true
      "${docker_cmd[@]}" network rm cardi_default >/dev/null 2>&1 || true
      "${docker_cmd[@]}" compose up -d postgres
    else
      printf '%s\n' "$compose_output" >&2
      exit 1
    fi
  else
    printf '%s\n' "$compose_output"
  fi
  for _ in {1..30}; do
    if "${docker_cmd[@]}" compose exec -T postgres pg_isready -U cardi -d cardi >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  "${docker_cmd[@]}" compose exec -T postgres pg_isready -U cardi -d cardi >/dev/null
  npm run db:generate -w @cardi/backend
  npm run db:deploy -w @cardi/backend
fi

ngrok_pid=""
get_ngrok_url() {
  node -e 'fetch("http://127.0.0.1:4040/api/tunnels", {signal: AbortSignal.timeout(2000)}).then(r=>r.json()).then(d=>{const t=d.tunnels?.find(x=>x.proto==="https"&&(x.config?.addr === "3000" || /^(https?:\/\/)?(localhost|127\.0\.0\.1):3000\/?$/.test(x.config?.addr ?? "")) && (!process.env.CARDI_NGROK_URL || x.public_url === process.env.CARDI_NGROK_URL));if(t)process.stdout.write(t.public_url)}).catch(()=>{})' 2>/dev/null || true
}

ngrok_url="$(get_ngrok_url)"
if [[ -z "$ngrok_url" ]]; then
  if ! command -v ngrok >/dev/null 2>&1; then
    echo "ngrok is not installed or not on PATH." >&2
    exit 1
  fi
  echo "Starting ngrok tunnel to localhost:3000..."
  ngrok_args=(http 3000 --log=stdout)
  if [[ -n "${CARDI_NGROK_URL:-}" ]]; then ngrok_args+=(--url "$CARDI_NGROK_URL"); fi
  ngrok "${ngrok_args[@]}" >/tmp/cardi-ngrok.log 2>&1 &
  ngrok_pid=$!
fi
cleanup() {
  if [[ -n "$ngrok_pid" ]]; then kill "$ngrok_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT INT TERM

if [[ -z "$ngrok_url" ]]; then
  for _ in {1..30}; do
    if ! kill -0 "$ngrok_pid" 2>/dev/null; then
      break
    fi
    ngrok_url="$(get_ngrok_url)"
    [[ -n "$ngrok_url" ]] && break
    sleep 1
  done
fi
if [[ -z "$ngrok_url" ]]; then
  echo "ngrok did not create an HTTPS tunnel. ngrok output:" >&2
  cat /tmp/cardi-ngrok.log >&2
  exit 1
fi

export CARDI_NGROK_URL="$ngrok_url"
printf '%s\n' "$ngrok_url" >/tmp/cardi-ngrok-url
node <<'NODE'
const fs = require('node:fs');
const path = 'backend/.env';
const origin = process.env.CARDI_NGROK_URL;
const content = fs.readFileSync(path, 'utf8');
if (!/^APP_ORIGIN=.*$/m.test(content)) throw new Error('APP_ORIGIN is missing from backend/.env');
const line = require('node:util').parseEnv(content).APP_ORIGIN;
const origins = line.split(',').map(value => value.trim()).filter(value => value && !/^https:\/\/[^/]+\.ngrok-free\.app$/.test(value));
for (const local of ['http://localhost:3000', 'http://127.0.0.1:3000']) if (!origins.includes(local)) origins.push(local);
origins.unshift(origin);
fs.writeFileSync(path, content.replace(/^APP_ORIGIN=.*$/m, () => `APP_ORIGIN=${JSON.stringify([...new Set(origins)].join(','))}`));
console.log(`APP_ORIGIN updated for ${origin}`);
NODE

echo "Serving Cardi at $ngrok_url"
echo "URL saved in /tmp/cardi-ngrok-url; ngrok startup log: /tmp/cardi-ngrok.log"
env -u APP_ORIGIN npm run dev
