#!/usr/bin/env bash
# Run from a Linux source checkout. The image and dependencies are built on this VM.
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

case "${1:-}" in
  "") mode=funnel ;;
  --local) mode=local ;;
  *) echo "用法：bash deploy/install-vm.sh [--local]" >&2; exit 2 ;;
esac
exec 9< .
flock -n 9 || { echo "此目錄有另一個安裝程序正在執行。" >&2; exit 1; }

admin=()
if (( EUID != 0 )); then admin=(sudo); fi
docker_admin=()
if ! docker info >/dev/null 2>&1; then docker_admin=("${admin[@]}"); fi
engine=("${docker_admin[@]}" docker)
"${engine[@]}" info >/dev/null

# Ubuntu packages the plugins differently for docker.io and Docker's own apt repository.
missing=()
if command -v dpkg-query >/dev/null && dpkg-query -W -f='${db:Status-Status}' docker-ce-cli 2>/dev/null | grep -qx installed; then
  compose_pkg=docker-compose-plugin; buildx_pkg=docker-buildx-plugin
else
  compose_pkg=docker-compose-v2; buildx_pkg=docker-buildx
fi
"${engine[@]}" compose version >/dev/null 2>&1 || missing+=("$compose_pkg")
"${engine[@]}" buildx version >/dev/null 2>&1 || missing+=("$buildx_pkg")
if (( ${#missing[@]} )); then
  echo "安裝缺少的 Docker 外掛：${missing[*]}"
  "${admin[@]}" apt-get update
  "${admin[@]}" apt-get install -y --no-install-recommends "${missing[@]}"
fi

if [[ ! -e .env ]]; then
  (umask 077; set -C; cat .env.example > .env)
  echo "已建立 .env。可填入自己的 AI 金鑰後重跑本指令。"
fi
compose=("${engine[@]}" compose --parallel 1 -f compose.yaml)
if [[ $mode == funnel ]]; then
  command -v tailscale >/dev/null || { echo "請先在 VM 登入 Tailscale，或加上 --local 啟動本機版。" >&2; exit 1; }
  # Let Compose parse dotenv quoting. Never execute .env or print its other values.
  SITE_DOMAIN=${SITE_DOMAIN:-$("${compose[@]}" config --environment | sed -n 's/^SITE_DOMAIN=//p')}
  if [[ -z $SITE_DOMAIN ]]; then
    SITE_DOMAIN=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
  fi
  [[ $SITE_DOMAIN =~ ^[a-zA-Z0-9.-]+\.ts\.net(:(443|8443|10000))?$ ]] || { echo "請在 .env 填入這台 VM 的 Funnel 主機名，例如 sqedule.example.ts.net。" >&2; exit 1; }
  public_port=443
  if [[ $SITE_DOMAIN == *:* ]]; then public_port=${SITE_DOMAIN##*:}; fi
  if [[ $public_port == 443 ]]; then SITE_DOMAIN=${SITE_DOMAIN%:443}; fi
  # Pass the resolved hostname to Compose even when sudo clears the caller's environment.
  compose=("${docker_admin[@]}" env "SITE_DOMAIN=$SITE_DOMAIN" docker compose --parallel 1 -f compose.yaml -f compose.funnel.yaml)
fi
"${compose[@]}" config --quiet

builder=sqedule-vm-1gb
if ! "${engine[@]}" buildx inspect "$builder" >/dev/null 2>&1; then
  "${engine[@]}" buildx create --name "$builder" --driver docker-container \
    --driver-opt 'memory=384m,memory-swap=768m,env.GOMAXPROCS=1,restart-policy=no' \
    --buildkitd-config deploy/buildkit-vm.toml
fi

previous_image=$("${engine[@]}" image inspect --format '{{.Id}}' sqedule:vm 2>/dev/null || true)
running=$("${compose[@]}" ps --status running --services)
previous_services=()
while IFS= read -r service; do
  if [[ $service == app || ( $mode == funnel && $service == caddy ) ]]; then
    previous_services+=("$service")
  fi
done <<< "$running"

restore_on_failure() {
  local code=$?
  trap - EXIT INT TERM
  set +e
  "${engine[@]}" buildx stop "$builder" >/dev/null 2>&1
  if (( ${#previous_services[@]} )); then
    echo "安裝中斷，正在重新啟動原本運行的服務。" >&2
    if [[ -n $previous_image ]]; then "${engine[@]}" tag "$previous_image" sqedule:vm; fi
    "${compose[@]}" up -d --no-build --pull never --wait "${previous_services[@]}"
  fi
  exit "$code"
}
trap restore_on_failure EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if (( ${#previous_services[@]} )); then "${compose[@]}" stop "${previous_services[@]}"; fi
echo "開始單工建置 sqedule:vm（BuildKit 記憶體上限 384 MiB）。"
"${engine[@]}" buildx build --builder "$builder" --load --tag sqedule:vm .
"${engine[@]}" buildx stop "$builder"
"${compose[@]}" up -d --no-build --wait
trap - EXIT INT TERM

if [[ $mode == funnel ]]; then
  "${admin[@]}" tailscale funnel --bg --https="$public_port" http://127.0.0.1:8080
  echo "展示網址：https://$SITE_DOMAIN/planner/"
else
  echo "規劃器已啟動：http://127.0.0.1:3000/planner/"
fi
