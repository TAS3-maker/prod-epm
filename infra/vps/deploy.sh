#!/usr/bin/env bash
# eszy on one VPS that already runs Apache and other sites (TAS's Hostinger server).
# eszy runs in Docker and listens only on 127.0.0.1:8080; Apache sends the eszy domain to it.
# Nothing else on the server is changed: other Apache sites, MySQL and PHP stay as they are.
#
# Run as root from the repo folder (e.g. /opt/eszy):
#   ./infra/vps/deploy.sh install eszy.com     first time: Docker, .env, Apache site, start, database
#   ./infra/vps/deploy.sh sync-tas [folder|file.sql] [since]   bring what changed in the old EPM since the import
#                                              (new people, clients, projects, tasks; sheets and leave from [since], default a week back)
#   ./infra/vps/deploy.sh import-tas [folder|file.sql]   copy the old EPM into eszy: from the live EPM's
#                                              Laravel folder (default /var/www/EPM), or from an exported .sql file
#   ./infra/vps/deploy.sh update               after merging PRs: backup, pull, rebuild, migrate
#   ./infra/vps/deploy.sh backup               a database dump in /var/backups/eszy
#   ./infra/vps/deploy.sh status               containers, health and recent errors
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
PORT=${ESZY_PORT:-8080}
CERT_DIR=/etc/ssl/eszy
BACKUPS=/var/backups/eszy

say() { printf '\n\033[1;35m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | cut -c1-"${1:-48}"; }
envget() { grep -E "^$1=" .env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
compose() { docker compose "$@"; }

# Start the new containers. Docker sometimes trips over a half-replaced container from an earlier run
# ("The container name ... is already in use"): then remove the app containers (never the database) and start again.
# Database changes. The migrate container sits in the "tools" profile, so "up --build" never rebuilds it: build it
# from the current code first, or it keeps running the migrations it was built with and reports "up to date".
migrate() {
  compose build migrate
  compose run --rm migrate
}

up() {
  compose up -d --build && return 0
  say "Clearing old app containers and starting again"
  compose rm -sf api worker web >/dev/null 2>&1 || true
  docker ps -a --format '{{.Names}}' | grep -E '_eszy-(api|worker|web)-[0-9]+$' | xargs -r docker rm -f >/dev/null 2>&1 || true
  compose up -d --build
}

health() {
  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then echo "eszy answers on 127.0.0.1:$PORT"; return 0; fi
    sleep 3
  done
  compose logs --tail 40 api; die "eszy didn't answer on 127.0.0.1:$PORT. The API log is above."
}

backup() {
  mkdir -p "$BACKUPS"; chmod 700 "$BACKUPS"
  local f; f="$BACKUPS/eszy-$(date +%Y%m%d-%H%M%S).sql.gz"
  compose exec -T postgres pg_dump -U eszy_owner eszy | gzip > "$f"
  ls -1t "$BACKUPS"/eszy-*.sql.gz | tail -n +15 | xargs -r rm -f   # keep the last 14
  echo "Backup: $f ($(du -h "$f" | cut -f1))"
}

write_env() {
  local domain=$1
  if [ -f .env ]; then echo ".env already exists: keeping it (secrets must not change)."; return; fi
  say "Settings for eszy (saved in $ROOT/.env, readable by root only)"
  while :; do
    read -rp "Your email, to sign in to the eszy admin console at admin.$domain: " admin_email
    admin_email=$(printf '%s' "$admin_email" | tr -d '[:space:]')
    [[ "$admin_email" =~ ^[^@[:cntrl:]]+@[^@[:cntrl:]]+\.[A-Za-z]{2,}$ ]] && break
    echo "That doesn't look like an email address. Type it again."
  done
  while :; do
    read -rsp "A password for that console login (12+ characters): " admin_pass; echo
    [ ${#admin_pass} -ge 12 ] && break; echo "Use at least 12 characters."
  done
  echo "Email: eszy sends invites, password resets and notifications by SMTP."
  echo "  Example for Gmail/Google Workspace (use an App password): smtps://you%40yourcompany.com:apppassword@smtp.gmail.com:465"
  read -rp "SMTP URL (leave empty to only log emails for now): " smtp_url
  local from="eszy <no-reply@$domain>"
  if [ -n "$smtp_url" ]; then read -rp "Send emails from [$from]: " f; from=${f:-$from}; fi
  local owner_pw app_pw; owner_pw=$(rand 40); app_pw=$(rand 40)
  umask 077
  cat > .env <<ENV
# Written by infra/vps/deploy.sh on $(date -u +%F). Keep APP_ENCRYPTION_KEY and JWT_SECRET forever.
NODE_ENV=production
POSTGRES_OWNER_PASSWORD=$owner_pw
POSTGRES_APP_PASSWORD=$app_pw
DATABASE_URL=postgres://eszy_app:$app_pw@postgres:5432/eszy
MIGRATION_DATABASE_URL=postgres://eszy_owner:$owner_pw@postgres:5432/eszy
REDIS_URL=redis://redis:6379
BASE_DOMAIN=$domain
APP_URL_SCHEME=https
DEV_TENANT_HEADER=false
JWT_SECRET=$(rand 64)
APP_ENCRYPTION_KEY=$(rand 64)
MAIL_TRANSPORT=$([ -n "$smtp_url" ] && echo smtp || echo log)
SMTP_URL=$smtp_url
MAIL_FROM="$from"
SALES_EMAIL=$admin_email
PLATFORM_ADMIN_EMAIL=$admin_email
PLATFORM_ADMIN_PASSWORD=$admin_pass
WORKER_CONCURRENCY=4
LOG_LEVEL=info
ENV
  umask 022
  echo "Saved .env. Copy it somewhere safe too: without APP_ENCRYPTION_KEY, saved SMTP and backup passwords can't be read."
}

apache_site() {
  local domain=$1
  command -v apache2ctl >/dev/null || die "Apache isn't installed. This script expects the server's existing Apache."
  if [ ! -s "$CERT_DIR/origin.pem" ] || [ ! -s "$CERT_DIR/origin.key" ]; then
    mkdir -p "$CERT_DIR"; chmod 700 "$CERT_DIR"
    cat <<MSG

The HTTPS certificate isn't there yet. In Cloudflare, for $domain:
  SSL/TLS → Origin Server → Create certificate, for $domain and *.$domain
Then paste them on this server:
  nano $CERT_DIR/origin.pem   (the certificate)
  nano $CERT_DIR/origin.key   (the private key)
and run:  ./infra/vps/deploy.sh apache $domain
eszy itself is running; only the Apache site is waiting for the certificate.
MSG
    return 1
  fi
  chmod 600 "$CERT_DIR/origin.key"
  local re; re=$(printf '%s' "$domain" | sed 's/[.]/\\./g')
  if grep -RqsE "^[[:space:]]*Server(Name|Alias)([[:space:]]+[^[:space:]]+)*[[:space:]]+(\*\.)?$re([[:space:]:]|$)" /etc/apache2/sites-enabled/ --exclude=eszy.conf; then
    die "Another Apache site already uses $domain. Pick another domain or remove it there first."
  fi
  cat > /etc/apache2/sites-available/eszy.conf <<CONF
# eszy: $domain and every company subdomain, sent to the eszy containers on 127.0.0.1:$PORT.
<VirtualHost *:80>
  ServerName $domain
  ServerAlias *.$domain
  RewriteEngine On
  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
</VirtualHost>
<VirtualHost *:443>
  ServerName $domain
  ServerAlias *.$domain
  SSLEngine on
  SSLCertificateFile    $CERT_DIR/origin.pem
  SSLCertificateKeyFile $CERT_DIR/origin.key
  ProxyPreserveHost On
  ProxyTimeout 120
  ProxyPass        / http://127.0.0.1:$PORT/
  ProxyPassReverse / http://127.0.0.1:$PORT/
  RequestHeader set X-Forwarded-Proto "https"
  LimitRequestBody 10485760
  ErrorLog \${APACHE_LOG_DIR}/eszy-error.log
  CustomLog \${APACHE_LOG_DIR}/eszy-access.log combined
</VirtualHost>
CONF
  a2enmod -q proxy proxy_http headers ssl rewrite >/dev/null
  a2ensite -q eszy >/dev/null
  if ! apache2ctl configtest 2>&1 | grep -q "Syntax OK"; then
    a2dissite -q eszy >/dev/null; apache2ctl configtest || true
    die "Apache's config check failed, so the eszy site was switched off again. Your other sites are untouched."
  fi
  systemctl reload apache2 2>/dev/null || apache2ctl graceful
  echo "Apache now sends $domain and *.$domain to eszy. Other sites unchanged."
}

cmd_install() {
  local domain=${1:-}; [ -n "$domain" ] || die "Usage: $0 install <domain>, e.g. $0 install eszy.com"
  [ "$(id -u)" = 0 ] || die "Run as root."
  say "1/5 Docker"
  if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; else docker --version; fi
  docker compose version >/dev/null || die "Docker Compose v2 is missing."
  if ss -ltn "( sport = :$PORT )" | grep -q LISTEN && ! docker ps --format '{{.Ports}}' | grep -q "127.0.0.1:$PORT->"; then
    die "Port $PORT is already in use. Run with another, e.g. ESZY_PORT=8090 $0 install $domain"
  fi
  say "2/5 Settings"
  write_env "$domain"
  cat > docker-compose.override.yml <<YML
# Written by infra/vps/deploy.sh: Apache owns ports 80/443, so eszy listens on this server only.
services:
  web:
    ports: !override ["127.0.0.1:$PORT:80"]
YML
  say "3/5 Building and starting (first time takes a few minutes)"
  up
  say "4/5 Database"
  migrate
  health
  say "5/5 Apache site for $domain"
  apache_site "$domain" || true
  say "Done"
  echo "Console: https://admin.$domain  (sign in with $(envget PLATFORM_ADMIN_EMAIL))"
  echo "Next: ./infra/vps/deploy.sh import-tas   to bring in the old EPM's data."
}

cmd_update() {
  [ -f .env ] || die "Not installed yet. Run: $0 install <domain>"
  say "Backup first"; backup
  say "Pulling"; git pull --ff-only
  say "Rebuilding"; up
  say "Database"; migrate
  health
  docker image prune -f >/dev/null
  echo "Updated to $(git log --oneline -1)"
}

# Copy the old EPM's database (read-only: mysqldump --single-transaction, the old EPM keeps running) or a .sql file
# into a temporary MySQL container "eszy-epm-copy" on eszy's network. Sets $net. The caller removes the container.
load_epm_copy() {
  [ -f .env ] || die "Install eszy first."
  local src=${1:-/var/www/EPM} dump keep=0
  if [ -f "$src" ]; then
    # A database file exported from the old EPM (phpMyAdmin or mysqldump), .sql or .sql.gz.
    case "$src" in
      *.sql) dump=$src; keep=1 ;;
      *.sql.gz) dump=$(mktemp /root/epm-XXXX.sql); gunzip -c "$src" > "$dump" ;;
      *) die "$src isn't a .sql or .sql.gz file." ;;
    esac
    tail -c 2000 "$dump" | grep -qE "COMMIT;|Dump completed" || die "$src looks cut off (no end-of-dump lines). Export or upload it again."
    say "Using the database file $src ($(du -h "$src" | cut -f1))"
  else
    # The live EPM's Laravel folder: read its DB settings and copy the database (read-only).
    local app=$src
    [ -f "$app/.env" ] || die "No Laravel .env at $app, and no such file. Run: $0 import-tas /var/www/<live EPM backend folder>  or  $0 import-tas /path/to/dump.sql"
    local db user pass host
    db=$(grep -E '^DB_DATABASE=' "$app/.env" | cut -d= -f2- | tr -d '"'"'")
    user=$(grep -E '^DB_USERNAME=' "$app/.env" | cut -d= -f2- | tr -d '"'"'")
    pass=$(grep -E '^DB_PASSWORD=' "$app/.env" | cut -d= -f2- | tr -d '"'"'")
    host=$(grep -E '^DB_HOST=' "$app/.env" | cut -d= -f2- | tr -d '"'"'"); host=${host:-127.0.0.1}
    say "Copying the live EPM database '$db' (read-only: the old EPM keeps running)"
    dump=$(mktemp /root/epm-XXXX.sql)
    MYSQL_PWD="$pass" mysqldump --single-transaction --quick --no-tablespaces -h "$host" -u "$user" "$db" > "$dump"
    echo "Copied $(du -h "$dump" | cut -f1)."
  fi
  net=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$(compose ps -q postgres)")
  say "Loading the copy into a temporary MySQL"
  docker rm -f eszy-epm-copy >/dev/null 2>&1 || true
  docker run -d --name eszy-epm-copy --network "$net" -e MYSQL_ROOT_PASSWORD=copy -e MYSQL_DATABASE=epm mysql:8 >/dev/null
  # MySQL's first start runs a short set-up server (no network) and then restarts for real; a check over TCP only
  # succeeds on the real one, so loading can't hit the restart.
  local ready=0
  for _ in $(seq 1 90); do
    if docker exec eszy-epm-copy mysql -h127.0.0.1 -uroot -pcopy -e "SELECT 1" epm >/dev/null 2>&1; then ready=1; break; fi
    sleep 2
  done
  [ "$ready" = 1 ] || { docker logs --tail 20 eszy-epm-copy; docker rm -f eszy-epm-copy >/dev/null; die "The temporary MySQL didn't start. Its log is above."; }
  docker exec -i eszy-epm-copy mysql -h127.0.0.1 -uroot -pcopy epm < "$dump" \
    || { docker rm -f eszy-epm-copy >/dev/null; die "Loading the database into the temporary MySQL failed (error above). Nothing was written to eszy."; }
  [ "$keep" = 1 ] || rm -f "$dump"
}

cmd_import_tas() {
  local net
  load_epm_copy "${1:-}"
  local owner opw
  while :; do
    read -rp "The old superadmin's email (becomes the company owner): " owner
    owner=$(printf '%s' "$owner" | tr -d '[:space:]')
    [[ "$owner" =~ ^[^@[:cntrl:]]+@[^@[:cntrl:]]+\.[A-Za-z]{2,}$ ]] && break
    echo "That doesn't look like an email address. Type it again (Backspace to correct, no arrow keys)."
  done
  while :; do
    read -rsp "A new password for them (12+ characters; everyone else keeps their old password): " opw; echo
    [ ${#opw} -ge 12 ] && break; echo "Use at least 12 characters."
  done
  local run="cp -r /src /app && cd /app && rm -rf node_modules && corepack enable >/dev/null && pnpm install --frozen-lockfile --ignore-scripts >/dev/null && pnpm migrate:tas --slug techarchsoftwares --name 'Tech Arch Softwares' --owner \"\$OWNER\""
  local envs=(-e MYSQL_URL=mysql://root:copy@eszy-epm-copy:3306/epm -e "MIGRATION_DATABASE_URL=$(envget MIGRATION_DATABASE_URL)" -e "DATABASE_URL=$(envget DATABASE_URL)" -e "OWNER=$owner" -e OWNER_PASSWORD)
  say "Dry run: counts only, nothing written"
  OWNER_PASSWORD="$opw" docker run --rm --network "$net" -v "$ROOT":/src:ro "${envs[@]}" node:22-alpine sh -c "$run --dry-run"
  read -rp "Write this into eszy now? Type yes: " ok
  if [ "$ok" = yes ]; then
    backup
    OWNER_PASSWORD="$opw" docker run --rm --network "$net" -v "$ROOT":/src:ro "${envs[@]}" node:22-alpine sh -c "$run"
    echo "Done. Sign in at https://techarchsoftwares.$(envget BASE_DOMAIN) as $owner."
  else
    echo "Nothing written."
  fi
  docker rm -f eszy-epm-copy >/dev/null
}

cmd_sync_tas() {
  local net
  # Default: the live EPM's backend (its database is copied read-only).
  load_epm_copy "${1:-/var/www/EPM/Backend/EPM-backend}"
  local since=${2:-}
  local run="cp -r /src /app && cd /app && rm -rf node_modules && corepack enable >/dev/null && pnpm install --frozen-lockfile --ignore-scripts >/dev/null && pnpm sync:tas --slug techarchsoftwares${since:+ --since $since}"
  local envs=(-e MYSQL_URL=mysql://root:copy@eszy-epm-copy:3306/epm -e "MIGRATION_DATABASE_URL=$(envget MIGRATION_DATABASE_URL)" -e "DATABASE_URL=$(envget DATABASE_URL)")
  say "Dry run: what would change, nothing written"
  docker run --rm --network "$net" -v "$ROOT":/src:ro "${envs[@]}" node:22-alpine sh -c "$run --dry-run" \
    || { docker rm -f eszy-epm-copy >/dev/null; die "The dry run failed (error above). Nothing was written."; }
  read -rp "Bring these changes into eszy now? Type yes: " ok
  if [ "$ok" = yes ]; then
    backup
    docker run --rm --network "$net" -v "$ROOT":/src:ro "${envs[@]}" node:22-alpine sh -c "$run"
  else
    echo "Nothing written."
  fi
  docker rm -f eszy-epm-copy >/dev/null
}

cmd_status() {
  compose ps
  curl -fsS "http://127.0.0.1:$PORT/health" && echo " ← health" || echo "eszy isn't answering on 127.0.0.1:$PORT"
  echo; echo "Recent API errors:"; compose logs --since 1h api 2>&1 | grep -E '"level":(50|60)' | tail -5 || true
}

case "${1:-}" in
  install) cmd_install "${2:-}" ;;
  apache) apache_site "${2:?Usage: $0 apache <domain>}" ;;
  update) cmd_update ;;
  import-tas) cmd_import_tas "${2:-}" ;;
  sync-tas) cmd_sync_tas "${2:-}" "${3:-}" ;;
  backup) backup ;;
  status) cmd_status ;;
  *) sed -n '2,14p' "$0"; exit 1 ;;
esac
