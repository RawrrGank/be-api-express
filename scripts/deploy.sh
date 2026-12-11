#!/usr/bin/env bash
# Deploy API ke VPS (dijalankan DI VPS, dipanggil job `deploy` di .github/workflows/ci.yml lewat SSH).
# Pemakaian manual: APP_DIR=/opt/be-wondr-merchant DEPLOY_SHA=<commit> bash scripts/deploy.sh
#
# Alur: checkout commit persis yang lolos CI → build image api → migrasi DB → ganti container api
# → tunggu healthcheck (/health 200). Bila gagal sehat, image sebelumnya dipulihkan.
# Catatan: migrasi TIDAK di-rollback otomatis; migrasi wajib kompatibel mundur dengan versi sebelumnya.
set -euo pipefail

APP_DIR="${APP_DIR:?APP_DIR wajib diisi}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA wajib diisi}"
COMPOSE="docker compose -f docker-compose.prod.yml"
IMAGE="be-wondr-merchant"

log() { echo "[deploy $(date '+%H:%M:%S')] $*"; }

cd "$APP_DIR"
[ -f .env ] || { log "GAGAL: $APP_DIR/.env tidak ada"; exit 1; }

log "Ambil kode $DEPLOY_SHA"
git fetch --prune origin main
git checkout --force --detach "$DEPLOY_SHA"

# Simpan image yang sedang jalan untuk rollback
HAS_PREVIOUS=0
if docker image inspect "$IMAGE:latest" > /dev/null 2>&1; then
  docker tag "$IMAGE:latest" "$IMAGE:previous"
  HAS_PREVIOUS=1
fi

log "Build image api"
$COMPOSE build api

log "Jalankan migrasi"
$COMPOSE run --rm api node scripts/migrate.js up

log "Ganti container api & tunggu sehat"
if ! $COMPOSE up -d --no-build --wait --wait-timeout 180 api; then
  log "GAGAL: api tidak sehat"
  $COMPOSE logs --tail 100 api || true
  if [ "$HAS_PREVIOUS" = 1 ]; then
    log "Rollback ke image sebelumnya"
    docker tag "$IMAGE:previous" "$IMAGE:latest"
    $COMPOSE up -d --no-build --wait --wait-timeout 180 api || log "Rollback juga gagal — cek manual!"
  fi
  exit 1
fi

docker image prune -f > /dev/null
log "Selesai: $(git rev-parse --short HEAD) live"
