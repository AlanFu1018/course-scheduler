# 在 1 GB Linux VM 部署 Sqedule

應用程式使用一個容器執行 Node 排程器與 Python 課綱服務，SQLite 存在 Docker volume。Node 與 Python 合計上限為 512 MiB，Node 的 V8 old space 上限為 192 MiB。需要對外開放時，再啟動上限為 96 MiB 的 Caddy。這些數字是執行上限，實際餘裕須看 VM 的作業系統、同機服務與使用人數。可用 `docker stats --no-stream` 觀察。

## 下載到 VM

1. VM 先備妥 Docker Engine 及 Compose v2，確認 `docker compose version` 可執行。用 `uname -m` 查 CPU，`x86_64` 選 X64，`aarch64` 選 ARM64。
2. 到 [GitHub Actions 的 Linux container](https://github.com/AlanFu1018/course-scheduler/actions/workflows/linux-container.yml)，選擇對應提交的成功執行，從 **Artifacts** 下載 `sqedule-linux-X64-…` 或 `sqedule-linux-ARM64-…`。若下載到電腦，用 `scp 下載的檔案.zip 使用者@VM_IP:~/` 傳過去。建置產物保留 14 天，期滿可用 **Run workflow** 重新建置。
3. 在 VM 的 Linux shell 解開檔案。以下的 ZIP 路徑換成實際檔名。

```sh
mkdir -p ~/sqedule && cd ~/sqedule
unzip ~/sqedule-linux-實際檔名.zip
tar -xf sqedule-vm.tar
docker load -i sqedule.tar.gz
umask 077
cp -n .env.example .env
chmod 600 .env
```

在 `.env` 填入 `GROQ_API_KEY` 供課綱擷取及備援規劃；如有 `GEMINI_API_KEY` 也一併填入。金鑰於啟動時傳入應用容器。部署包提供程式及空資料卷的啟動設定，既有帳號或計畫需自行遷移。VM 有其他 Docker 專案時，保留此專案的 Compose 名稱 `sqedule`，以沿用同一份資料卷。

## DNS 申請前

在 VM 執行以下指令，確認課綱服務與排程器都已啟動。

```sh
docker compose up -d --no-build --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/review >/dev/null
```

在自己的電腦執行 SSH 通道，再用瀏覽器開啟 **http://localhost:3300/planner/**。VM 的 3000 埠只綁本機，Python 的 8765 埠只供同容器內的 Node 使用。透過 localhost，建立帳號、進度回報與 PWA 都可使用瀏覽器的安全來源功能。

```sh
ssh -N -L 3300:127.0.0.1:3000 使用者@VM_IP
```

## 使用 Tailscale Funnel 對外提供 HTTPS

這個模式使用 VM 的 `*.ts.net` 網址。訪客到 Funnel 的連線由 Tailscale 處理 TLS，VM 上的 `tailscaled` 再轉給 `127.0.0.1:8080` 的 Caddy 驗證登入。VM 的對外防火牆可以維持關閉 80、443、8080 和 3000。沿用既有的 `sqedule_planner_data` 資料卷。

1. 在 VM 安裝並登入目前版本的 Tailscale，在 tailnet 啟用 MagicDNS、HTTPS 憑證及該節點的 Funnel 權限。執行 `tailscale status --json`，找到 `Self.DNSName`，複製時去掉結尾的點。Funnel 公開埠可選 443、8443 或 10000。下例使用 443。[Funnel 官方設定](https://tailscale.com/docs/features/tailscale-funnel)
2. 在 VM 執行 `docker run --rm -it caddy:2-alpine caddy hash-password` 產生登入密碼雜湊，將以下兩行填入部署目錄的 `.env`。

```dotenv
SITE_DOMAIN=你的機器名稱.你的尾網名稱.ts.net
SITE_PASSWORD_HASH='貼上完整 bcrypt 雜湊'
```

3. 在同一目錄啟動服務，確認本機的登入入口回傳 `401`，再開啟 Funnel。

```sh
docker compose -f compose.yaml -f compose.funnel.yaml up -d --no-build --wait
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/planner/
sudo tailscale funnel --bg --https=443 http://127.0.0.1:8080
tailscale funnel status
```

開啟指令列印出的 HTTPS 網址並加上 `/planner/`。網站登入名稱為 `planner`。訪客從網際網路也能到達這個登入畫面。共用密碼只提供給信任的成員。轉送目標請維持 8080，3000 是給本機直接測試的應用入口。

若選 8443 或 10000，將 `--https=443` 換成該埠，並在 `.env` 的 `SITE_DOMAIN` 加上相同埠號，例如 `sqedule.example.ts.net:8443`，再重跑 Compose。停止本例的對外入口可執行 `sudo tailscale funnel --bg --https=443 off`。[Funnel CLI](https://tailscale.com/docs/reference/tailscale-cli/funnel)

## 使用自有網域直接提供 HTTPS

1. 將網域的 A 記錄指向 VM 公開 IPv4；有可用 IPv6 才加 AAAA。在雲端防火牆與主機防火牆放行 TCP 80 和 443。
2. 在 VM 執行 `docker run --rm -it caddy:2-alpine caddy hash-password`，依提示輸入你要給團隊使用的密碼。把輸出的完整雜湊放入 `.env`，保留單引號，讓 Compose 正確讀入其中的美元符號。

```dotenv
SITE_DOMAIN=planner.example.org
SITE_PASSWORD_HASH='貼上完整 bcrypt 雜湊'
```

3. 從部署目錄啟用 HTTPS。

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --no-build --wait
docker compose -f compose.yaml -f compose.https.yaml logs --tail=40 caddy
```

開啟 `https://你的網域/planner/`，登入名稱是 **planner**，密碼是上一步設定的原始密碼。Caddy 保護整個站台並自動簽發、續期憑證；Node 會核對請求的 Host 與 Origin。這是供信任成員使用的共用入口，站內帳號仍沿用原有裝置代碼。透過 SSH 測試後要在網域上沿用同一帳號，可在「設定與帳號」複製帳號代碼，到新網址切換帳號。[Caddy 登入設定](https://caddyserver.com/docs/caddyfile/directives/basic_auth)

## 更新與備份

- **更新程式**：在同一部署目錄解開新部署包並重新 `docker load -i sqedule.tar.gz`，保留現有 `.env`。再重跑目前使用的 `up -d --no-build --wait` 指令。應用資料存在 `sqedule_planner_data`，HTTPS 憑證存在 `sqedule_caddy_data`。`docker compose down -v` 會刪除資料卷。
- **備份資料**：先停止應用再複製整個 `/data`，使課綱資料庫和排程資料庫對應同一時間點。以下在 VM 的部署目錄執行。備份內含使用者資料。

```sh
umask 077
mkdir -p backups
docker compose stop app
docker compose cp app:/data/. "backups/$(date +%Y%m%d-%H%M%S)"
docker compose start app
```

- **從原始碼建置**：在有 Docker 且記憶體較充裕的 Linux 主機，從儲存庫根目錄執行 `docker compose build app`。映像名稱為 `sqedule:vm`。Actions 另驗證重建容器後能讀回資料、兩個服務的健康檢查，以及 HTTPS 登入與同源寫入。
