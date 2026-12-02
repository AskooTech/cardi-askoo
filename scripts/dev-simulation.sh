#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export CARDI_SIMULATION_ORIGIN="${CARDI_SIMULATION_ORIGIN:-https://frenzy-autistic-awkward.ngrok-free.dev}"
CARDI_SIMULATION_ORIGIN="${CARDI_SIMULATION_ORIGIN%/}"
node scripts/setup-simulation.mjs
node scripts/generate-postman.mjs
if [[ "${CARDI_SKIP_DOCKER:-false}" != "true" ]]; then
  docker_cmd=(docker)
  if ! docker info >/dev/null 2>&1; then
    if ! command -v sudo >/dev/null 2>&1 || ! sudo -v; then
      echo 'Docker access is required. If PostgreSQL already runs, use CARDI_SKIP_DOCKER=true npm run dev:simulation.' >&2
      exit 1
    fi
    docker_cmd=(sudo docker)
  fi
  "${docker_cmd[@]}" compose up -d postgres
  ready=false
  for _ in {1..30}; do
    if "${docker_cmd[@]}" compose exec -T postgres pg_isready -U cardi -d cardi >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then echo 'PostgreSQL did not become ready.' >&2; exit 1; fi
fi
npm run db:generate -w @cardi/backend
npm run db:deploy -w @cardi/backend
echo "Simulation: $CARDI_SIMULATION_ORIGIN (also available at http://localhost:3000)"
if [[ "$CARDI_SIMULATION_ORIGIN" == https://* ]]; then
  export CARDI_NGROK_URL="$CARDI_SIMULATION_ORIGIN"
  export CARDI_NGROK_SKIP_DB=true
  exec bash scripts/dev-ngrok.sh
fi
exec env -u APP_ORIGIN npm run dev
