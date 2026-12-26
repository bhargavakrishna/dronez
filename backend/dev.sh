#!/usr/bin/env bash
# Runs the three backend programs on this machine, with PostgreSQL and Redis in Docker.
# Development only: loads demo accounts whose password is public, reachable from this machine only.
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd .. && pwd)

# Database passwords are random and stay in this file (ignored by git).
if [ ! -f .dev.env ]; then
  (umask 077; printf 'DB_OWNER_PASSWORD=%s\nDB_APP_PASSWORD=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > .dev.env)
fi
set -a; . ./.dev.env; set +a

docker compose -f "$ROOT/docker-compose.yml" up -d --wait postgres redis
./gradlew -q :gateway-service:bootJar :ingest-service:bootJar :face-service:bootJar :provision-cli:bootJar
java -jar provision-cli/build/libs/provision-cli.jar install-models models

export DATABASE_URL="postgres://dronez_app:$DB_APP_PASSWORD@127.0.0.1:5436/dronez"
export DATABASE_ADMIN_URL="postgres://dronez_owner:$DB_OWNER_PASSWORD@127.0.0.1:5436/dronez"
unset DB_OWNER_PASSWORD DB_APP_PASSWORD

# Settings such as OPENROUTER_KEY can be in the .env at the repository root.
run() {
  java -Xmx"$2" -jar "$1/build/libs/$1.jar" --spring.main.banner-mode=off \
    "--spring.config.import=optional:file:$ROOT/.env[.properties]" "${@:3}" &
}
trap 'trap - EXIT; kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' INT TERM
run gateway-service 512m --spring.profiles.active=dev
run ingest-service 256m
run face-service 1g
# One stopping stops them all: half a backend is harder to understand than none.
wait -n
