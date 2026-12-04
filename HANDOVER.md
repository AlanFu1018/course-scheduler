# 學習規劃模組 交接文件

最後更新：2026-12-04

Ryan 的課綱模組依教材與逐週主題推估章節。排程器限制模型 使用任務所屬課程的章節 ID，PWA 以章節標題顯示本次範圍。既有資料可從儲存庫根目錄執行 `python syllabus_extracting/personal_course.py --recheck` 補齊。

`main` 是目前的整合基準，包含 Sqedule 桌面／手機改版、課綱模組、排程器與逐段進度回報。正式課綱來源仍是課綱模組的 2.0 SQLite。

### 2026-12-04 接手重點

| 夥伴要維護的功能 | 已交付的行為與驗收入口 |
|---|---|
| 原稿與響應式 | 手機與桌面以兩份 Sqedule PNG 原稿為準，校對尺寸為 390×844 與 1440×900。手機頂部採使用者指定的深綠底與反白圖示。視窗寬 900px 起用桌面導覽，縮放即時生效。可用 `frontend/test/responsive.spec.js` 確認。 |
| 服務中斷頁 | 對照「網頁 00 服務中斷」與「手機 00 服務中斷」修改 `deploy/outage/unavailable.html`。應用容器停止時，Caddy 仍需能讀取 Compose 掛載的標誌與中文字型。「重新載入」重試原網址。Linux container CI 會停掉應用、檢查頁面與資產，再啟動應用驗證恢復。 |
| 建立計畫 | 已對齊四步設定、課表與課綱覆核、每週可讀時段及生成進度。固定行程可跨星期移動，儲存前檢查官方課表所有時段的衝突。課綱覆核與衝突操作可用 `frontend/test/setup-dialogs.spec.js`、`frontend/test/wp3.spec.js` 驗收。 |
| 日常畫面 | 今日、每週計畫、歷史、排程依據、短缺決策、課程、進度、獎牌與設定依兩種尺寸調整。週計畫的時間標籤欄保持乾淨，格線與有色任務框放在日期欄。原稿中的日期、課名、分鐘與帳號均由實際資料帶入。 |
| 一項任務拆成多個時段 | 從週計畫或今日點某段，拉到 100% 再確認，只有該段變為完成。再開同一段改成 60%，該段仍在原日期與時間，其他段維持各自進度。整項回報有獨立入口。改動前後都以 `frontend/test/progress.spec.js` 及 `test/feedback.test.ts` 驗證。 |
| 生成中斷與續跑 | Gemini 暫時不可用會在本次規劃進入冷卻，Groq 依提示預算拆組；已驗證的結果可從 checkpoint 接續。診斷請看下面的「排程模型與續跑」，並分清單次提示大小、每分鐘配額與等候時間。 |

PWA 的檔案分工、兩種回報 payload、資產快取版本與驗證指令見 [PWA 介面開發交接](doc/pwa-handover.md)。

### 文件索引

| 文件 | 用途 |
|---|---|
| [Linux VM 部署](deploy/README.md) | 1 GB VM 以 `bash deploy/install-vm.sh` 安裝或更新。Funnel 轉至 `127.0.0.1:8080` 的 Caddy，更新時暫停 app，保留 Caddy 提供 `deploy/outage/` 維護頁。BuildKit 以 384 MiB 單工建置，沿用既有 `.env` 與 SQLite volume。 |
| [README.md](README.md) | 啟動、設定與本機操作流程 |
| [doc/design.md](doc/design.md) | 資料流、排程規則與設計原因 |
| [doc/architecture.md](doc/architecture.md) | 模組互動與資料庫關係圖（Mermaid，標出檔案與函式） |
| [doc/interface.md](doc/interface.md) | API、欄位與前端操作順序 |
| [doc/pwa-handover.md](doc/pwa-handover.md) | PWA 接手指南、畫面與 API 契約、待修項目及驗收方式 |
| [doc/diff.md](doc/diff.md) | 各模組的差異與待討論事項 |
| [doc_template/](doc_template/) | 資料格式規格與範本 |

---

## 1. 這個模組做什麼

根據課綱（每週進度、評量）、個人學習狀況（熟悉度、難度、目標成績、速度、章節掌握度）和可用時間，產生指定期間的讀書任務與時段。使用者回報完成狀況後，依實際速度和理解程度調整後續計畫。

```
課綱 2.0 SQLite（個人課綱、學習狀況、可用時間）
        │
        ▼
 ① AI 逐週分析學習重點（outline）
 ② AI 每兩週一批產生任務與估時
        │
        ▼
 ③ 程式檢查時間夠不夠 ──不夠──► 停下來請使用者決定（加開時段／降低目標／接受待排）
        │夠
        ▼
 ④ 程式排時段（依截止日、優先度；不呼叫 AI）
        │
        ▼
     計畫（schedule + tasks + schedule_blocks）
        │
        ▼
 ⑤ 使用者回報完成 ──► 速度與章節掌握度存入排程器 DB 的 learning_states
        │
        ▼
 ⑥ 依目前狀況重新排程（generateAdjustedPlan；不呼叫 AI）
```

模型只負責「理解內容」（①②），程式核算分鐘數、檢查缺口並排時段。完成回報、漏做或修改設定後，都可用⑥重排。

---

## 2. 如何執行

需要 Node.js 24 以上及 Python 3.10 以上。從專案根目錄開啟 `.env`（缺少時從 `.env.example` 複製），依下節選用的供應商填入金鑰。執行 `npm run dev`，開啟 [PWA](http://127.0.0.1:3000/planner/)。同源的 `/` 提供 viewer，`/review` 提供課綱覆核頁。Ctrl+C 會停止兩個服務。只開 Node 可用 `npm start`。Node 直接提供 PWA 畫面；課綱、排程或 AI 暫時無法使用時，畫面會顯示原因與重試入口。固定行程、原始可讀時段與設定步驟跟隨帳號。

| 模式 | 來源與操作 |
|---|---|
| 測試檔案（fixtures） | 測試程序設定 `NODE_ENV=test` 且未指定 DB 時讀取 `test/data/`，帳號為 `u_0001`。可產生計畫、重排與完成回報（學習結果存排程器自己的 DB）。 |
| 測試用 2.0 DB | 執行 `python scripts/seed_syllabus_db.py --reset` 還原測試帳號 `u_0001` 的課程與學習狀態，再於 `.env` 設定 `SYLLABUS_DB_PATH=.local/syllabus-test.sqlite3`。 |
| Ryan 的實際課綱 DB（預設） | Python 首次讀寫時建立 `syllabus_extracting/data/course_scheduler.sqlite3`。在 PWA 或覆核頁建立使用者並儲存課程，用同一帳號就能在 viewer 載入。 |

讀取順序：`SYLLABUS_DB_PATH` → `PLANNING_DB_PATH`（舊版 SQLite）→ 預設的 Ryan 課綱 DB。續跑進度、草稿與歷次計畫另存於 `.planning-checkpoints.sqlite`。[本機完整流程](README.md#本機完整流程)

| 離線測試（根目錄執行） | 2026-12-04 實跑結果 |
|---|---|
| `npm test`（PowerShell 可用 `npm.cmd test`） | 129 項通過，含 VM 網域與 HTTPS Origin 驗證 |
| `npm run test:e2e` | 27 項通過，單一 headless Edge、兩種視窗尺寸、離線模型 |
| `python -m unittest discover -s syllabus_extracting -p 'test_*.py'` | 81 項通過 |

---

### 排程模型與續跑

`config/llm.yaml` 是團隊共用的排程設定。Node 在啟動時讀取一次，也可用 `LLM_CONFIG_PATH` 指定其他檔案。設定優先順序是環境變數、YAML、內建預設。找不到檔案時沿用內建預設。現有檔案必須含 `planner` 對應表，省略的欄位沿用預設。檔案或欄位無效時，啟動會失敗並指出位置。離線版解析器支援範例中的縮排、單行對應表、行內或縮排清單、布林值與模型識別字串。

`planner.provider` 預設為 `auto`，依 `fallback_order`（Gemini、Groq）挑選已啟用、有金鑰且已過冷卻期的供應商。暫時不可用並用盡重試後，本次規劃會將該家暫停至少 60 秒；上游指定更長的重試時間時採用該值。後續拆組與修正請求也遵守冷卻。全部冷卻時顯示建議等待秒數。沒有可用金鑰時，服務仍可啟動，產生計畫時回 503。

`PLANNER_LLM` 可暫時覆寫選擇模式，明確指定的供應商必須已啟用。`GEMINI_MODEL`、`GROQ_MODEL` 可分別覆寫 YAML 的 `model`。內建模型為 `gemini-3.1-flash-lite`、`openai/gpt-oss-120b`，Groq 模型須支援 strict JSON schema。金鑰只放本機 `.env` 的 `GEMINI_API_KEY` 和 `GROQ_API_KEY`。Groq 金鑰與 Python 課綱模組共用，模型設定只影響排程器。重啟後可從啟動訊息確認實際供應商順序與模型。

模型收到的課綱包含課名、起訖日、章節、評分、評量及該期間的每週進度。個人狀態只列目標成績、難度、熟悉度、速度及章節掌握度。驗證與排時段仍使用完整輸入。每次送出請求時，執行紀錄的 `debug` 層級會列出提示字元數及含 JSON schema 的估算 tokens（總字元數除以 3，無條件進位）。

`config/llm.yaml` 的 `max_request_tokens` 是單次提示與 schema 的估算預算，Groq 設為 3500，Gemini 設為 200000。週綱要與每兩週的任務批次會分別估算，超額時按課程拆組。驗證失敗的修正提示也受實際供應商預算約束。綱要依週合併後統一編配 `週起日/序號`，任務批次沿用這些 ID。

Groq 回傳的 `x-ratelimit-remaining-tokens` 低於下一個請求的估算值時，排程器會等到 `x-ratelimit-reset-tokens` 指定的時間。遇到 token 限制的 HTTP 413，即使是 auto 模式，也會將該組拆小再試一次。單門課已超過預算、或拆小後仍收到 413 時，介面會顯示估算用量及可採取的處理方式。

初排與單科重產的 checkpoint 依規劃輸入、供應商、模型與單次預算辨識。新版步驟另存各組的課程鍵、已驗證結果與拆分決定。相同設定續跑時，會沿用已完成組別的任務 ID。歷史頁仍呈現合併後的週重點與每兩週任務。`schedule.model` 以 `供應商/模型` 記錄本次生成用到的模型，多組以 ` + ` 串接。單科重產記錄此次重產來源，一般重排沿用前版。

## 3. 分支狀況

| 分支 | 作者 | 內容 | 狀態 |
|---|---|---|---|
| **`main`** | 團隊 | PWA 改版、課綱、排程與逐段進度回報 | 目前接手基準 |
| `feat/sqedule-redesign` | 團隊 | 原稿校對、響應式版面與回報整合 | 已整合至 main |
| `release/v1` | AlanFu1018、Bmy-hi、Ryan | 規劃模組與課綱模組共用 Ryan 的 2.0 SQLite | 歷史整合分支 |
| `feat/scheduler` | AlanFu1018 | 程式排程器、時間不足決策流程 | 已包含在 `feat/adjusted-plan` |
| `feat/adjusted-plan` | AlanFu1018、Bmy-hi | `generateAdjustedPlan`、速度計算修正，並已合併 PR #1（動態調整的測試） | 已納入 `release/v1` |
| `feat/dynamic-adjustment-integration` | Bmy-hi | 動態調整測試（`test/feedback.test.ts`） | 已透過 PR #1 合併進 `feat/adjusted-plan` |
| `feat/dynamic-adjustment` | Bmy-hi | 舊版動態調整，含另一套 `reschedule.ts` | **已被取代**，不要再合併 |
| `feat/syllabus-extracting` | Ryan | 課綱分析、個人課程與學習設定 | 已合併至 `53bcfd2`；Ryan 持續開發，後續提交需再併入 |
| `feature/ncu-study-planner-prototype` | jiluenjang-web | PWA 前端原型 | 遠端 `6b6ca43` 尚未合併 |

整合歷史：`c7fddbe` 將 PR #1 的測試併入 `feat/adjusted-plan`；`7e03649` 將 Ryan 的 `53bcfd2` 併入 `release/v1`。Ryan 分支本身含較早的合併 `2e6c8bc`（`syllabus-ana`）。

本機的 `feat/dynamic-adjustment` 和遠端分叉了（多 1 個、少 4 個 commit）。保留本機獨有提交，不再合併舊實作。

後續工作從最新 `origin/main` 開分支。舊版模組串接的背景見[串接差異](doc/diff.md)。

---

## 4. 檔案地圖

| 檔案 | 負責 |
|---|---|
| `src/server.ts` | HTTP 伺服器與 API 路由，只接受本機同源請求 |
| `src/data.ts` | 讀取並驗證輸入（測試檔案或 SQLite） |
| `src/syllabus-source.ts` | 讀取正式 SQLite，推算配分與日期，列出略過的課程與評量 |
| `src/planning-input-view.ts` | 整理規劃頁的輸入資料 |
| `src/availability.ts` | 算出每天可讀書的時段：意願時段 − 上課 − 行事曆 ± 單日覆寫 |
| `src/planner.ts` | `generateInitialPlan`：①② 呼叫模型，接著串起 ③④ |
| `src/llm.ts` | Gemini／Groq 的結構化輸出、退避重試與自動切換 |
| `config/llm.yaml`、`src/llm-config.ts` | 團隊排程模型設定、啟動驗證與環境變數覆寫 |
| `src/scheduler.ts` | ④ 程式排程器，以及截止日、考前保留期等日期規則 |
| `src/shortfall.ts` | ③ 計算時間缺口，分成整體不足或短期不足，並算出建議 |
| `src/estimate.ts` | 共用的估時公式、倍率表、速度選擇 |
| `src/feedback.ts` | ⑤ 完成回報、速度與掌握度更新、自動複習、錯過時段、是否需要重排 |
| `src/feedback-routes.ts` | ⑤ 的 API |
| `src/adjust.ts` | ⑥ `generateAdjustedPlan` |
| `src/checkpoints.ts` | 續跑進度與草稿 |
| `src/plan-history.ts` | 歷次計畫 |
| `src/errors.ts` | 錯誤種類與 HTTP 狀態碼：輸入錯誤 400、模型回應錯誤 502、暫時不可用 429／503、程式錯誤 500 |
| `viewer/` | 檢視頁（週行事曆、排程理由、時間不足面板） |
| `syllabus_extracting/` | Ryan 維護的課綱擷取、覆核頁與 SQLite 儲存 |
| `scripts/seed_syllabus_db.py` | 由 fixtures 建立測試用 2.0 DB |
| `test/syllabus-source.test.ts` | 正式來源讀寫、資料警告與 Python 串接 |
| `test/seed-script.test.ts` | 驗證種子腳本建立及還原的資料 |
| `doc/` | 團隊文件（設計、介面、串接差異，見文件索引） |
| `doc_template/` | 資料規格範本 |
| `test/planning.test.ts` | 初次規劃、排程器、時間不足 |
| `test/adjust.test.ts` | 重新排程 |
| `test/feedback.test.ts` | 完成回報與動態調整，包含完整的 API 流程 |

---

## 5. 重要設計決定與原因

這些是開發過程中討論後決定的。修改前請先了解原因。

### 5.1 時段由程式排，不交給 Gemini
最早的版本由 Gemini 排時段，結果大約 1/4 的任務排不進去，而且時間其實是夠的。flash-lite 只會「一天排一項、從第一個時段開始」，不會利用晚上後半段的空檔，還常排到截止日之後、忽略休息間隔。改由程式排之後，待排從 23 項降到 3 項，也少了 8 次 Gemini 呼叫。

排程規則：
- 截止日早的先排，截止日相同再看優先度（優先度由模型給）。
- 從任務所屬的那週開始排，排不下才提早預習。
- 每天的量先平均分散，不夠才排到每日上限。
- 同一天可以排多段同一項任務，段與段之間保留休息時間。
- 排不下時有重新安排的機制，但設有嘗試次數上限（每次 1000、整次 12000），避免接近滿載時跑不完。

### 5.2 絕不為了排得進去而縮短估時
估時依掌握度、難度、速度和目標成績計算，反映「需要多少時間」。時間不夠時，**不縮短、不偷偷刪除**任務，而是**停下來請使用者決定**：
- **整體不足**（整段需求大於總可用時間，或缺口期間有 4 週以上）：建議調整平常的可用時間，或降低目標成績。
- **短期不足**（少於 4 週，通常是考試週）：建議加開非常時期時段（多加一條只在那段期間生效的 `availability` 規則）、延長考前保留天數，或降低目標成績。
- 也可以選擇「接受」：低優先度的任務留在待排，並附上原因。

排程模組**只輸出建議**，不寫入使用者設定。設定由學習狀況設定模組負責。

### 5.3 不讓 Gemini 決定容易填錯的欄位
- `final_review`、`mock_exam`、`past_exam` 只用於考試。沒有關聯考試的任務（例如準備報告）先改為 `review`，再檢查 `phase`。
- Gemini 常因為標題有「衝刺」兩個字就填 `phase: sprint`。程式會把不合法的 sprint 依 `type` 自動改成 `learn` 或 `practice`：`reading`、`notes` 改成 learn，其他改成 practice。只改標籤，分鐘數不變。sprint 只能用在「關聯考試，而且類型是複習或考題練習」的任務。
- 排程理由（每兩週的摘要）由程式依實際結果撰寫。Gemini 寫的摘要常跟實際結果不符。

### 5.4 調整計畫不重新產生
`POST /api/plans` 會從課綱重新產生整份計畫，並且呼叫模型。回報完成後的重排**不能走這條路**，否則完成狀況、自動複習、錯過的任務都會消失。重排一律用 `generateAdjustedPlan`（`POST /api/plans/latest/adjust`）：
- 沿用還沒完成的任務，包括自動複習和錯過的任務。
- 用新的速度和掌握度重算分鐘數。做到一半的任務只重算剩下的部分。
- 保留已完成的時段，以及仍可安排任務的未來鎖定時段（停修見 5.8）。
- 已過截止日的錯過任務，交給使用者選「跳過」或「延後期限」。
- 新計畫的 `supersedes` 指向舊計畫，舊計畫標成 `superseded`。

### 5.5 速度用移動平均
新的一次回報只佔 30%，比值限制在 0.4～2.5，係數限制在 0.3～3。例如 60 分鐘的任務實際讀了 90 分鐘，之後同類任務約變成 70 分鐘；要連續幾次都比較慢，才會逐漸接近 90 分鐘。速度以「該任務估時當時用的係數」為計算基準；逐段回報時，以那一段的長度當預估值。

### 5.6 課綱 DB 唯讀，學習結果存排程器自己的 DB（2026-12-02 決定 A1、A2）
排程器以唯讀連線讀取 Ryan 的 `users`、`courses`、`user_course_states`，三表的表名、主鍵、`data_json` 格式是雙方契約，Ryan 改格式要升版並附遷移。完成回報算出的速度與章節掌握度存在 `.planning-checkpoints.sqlite` 的 `learning_states` 表，與計畫在同一筆交易提交，排程器不再寫 Ryan 的 DB（已移除 `ATTACH`）。舊資料列裡的 `speed/chapter_mastery` 只在第一次回報前當作初始值。偏好（熟悉度、難度、目標、`active`）只能經 Ryan 的 `PUT /api/v1/user-state` 修改。Python 與 Node 共用 `.env` 的 `SYLLABUS_DB_PATH`。

### 5.7 資料完整性由課綱模組負責（2026-12-02 決定 B）
- PWA 在「基本資料」（之後從「設定」進入）登記查詢學期的起訖日。開始日必填，結束日留空時以 18 週計算。PWA 與 `/review` 共用 `PUT /api/v1/user-state` 的 `state.user.semesters`。儲存日期時，同一筆交易會更新該帳號同學期已存課程的推估日期與 `readiness`。
- 課綱模組在草稿與存課時以程式推算缺漏（`syllabus_extracting/course_preparation.py`）：課程起訖由使用者填的學期起訖推算；每週日期由開課日推算；同類評量均分配分；評分標準中的考試若沒有對應評量就自動補一筆；沒日期的考試依期中／期末／次數分散到對應週，日期取該週第一堂課；其他評量放最後一週。推算值標 `estimated` 並附依據，使用者改過的值不覆蓋。LLM 仍不准編造日期。
- 存課時寫入 `readiness: {plannable, missing[]}`。排程器只照這個判斷：不可排就整科不排並列出缺什麼；舊資料沒有 `readiness` 時提示到覆核頁重新儲存或執行 `python syllabus_extracting/personal_course.py --recheck`。排程器不再自行推算。
- 被略過的課，只要上課時段與起訖日有效，仍從可讀時段扣除上課時間。

### 5.8 停修的課保留紀錄，釋出時段
停修後重排，該課未完成任務標為 `superseded`，保留任務 ID、完成回報及已完成時段，釋出未來時段（含鎖定段）。重新啟用後若要再為該課建立任務，目前須整份重新產生計畫。

---

## 6. 尚未完成／已知問題

2026-12-02 已解決並移出本表：單科重新產生（E6/E7）、完成回報需要資料庫（A2 後 fixture 模式也能回報）、單一永久時段規則（C1）、完成回報冪等性（E1）、覆核頁整份存檔蓋掉樣本（A2）、首次掌握度跳動（E3）、PWA 介面差異（D，PWA 已改接排程器 API）。

| 項目 | 說明 |
|---|---|
| 單一入口（F1）為暫定 | Node 在 3000 埠轉送 `/api/v1/`、`/planner/`、`/review` 給 Python。這是建議做法，仍需全員確認。[F：部署與整合](doc/diff.md#spec-f) |
| 舊計畫第一次重排 | 缺 `estimate.basis` 時依倍率反推原等級；改用實際速度後，分鐘數可能跳動。舊計畫沒有課程指紋，第一次調整後才開始偵測課程變更。 |
| 行事曆忙碌時段 | v1 不做 ICS 匯入（C4）。每週固定行程從可讀時段扣掉，單次行程用 `date_overrides`。 |
| PWA 瀏覽器自動測試 | 工作包 1 已涵蓋慢回應、重複送出、返回步驟、帳號行程保存、鍵盤焦點、長視窗及服務中斷重試。後續工作包另驗收今日、回報與課程修正入口。 |
| 端到端驗證 | 舊版完整課綱曾觸發 Groq 的 TPM 413。新版分組與限流已用離線模擬回應驗證，實際模型結果仍待驗證。透過 Node 入口查中央大學課程已驗證可用。 |
| 模型遵守規則 | 任務驗證失敗時請模型修正一次，仍可能失敗；可用 `GEMINI_MODEL` 或 `GROQ_MODEL` 更換模型。[初次規劃](doc/design.md#從週重點到任務) |
| E5 速度公式 | 待 Bmy-hi 複核。 |

---

## 7. 開發時的注意事項

- `syllabus_extracting/` 由 Ryan 維護，修改前先與他確認。
- `doc/` 放團隊文件，資料規格以 `doc_template/*.jsonc` 為準；修改程式時，不要順便改規格。
- 合併前跑完第 2 節的 Node、Python 兩套測試，確認全部通過且跨語言案例有執行。新功能請附測試。動態調整的測試要確保**沒有呼叫模型**：測試裡用一個「被呼叫就報錯」的假模型。
- 前端只用 `textContent` 顯示內容，不用 `innerHTML`。
- 修改 `viewer/` 後，記得更新 `viewer/sw.js` 的快取版本號，否則瀏覽器會繼續用舊檔案。
- 續跑存檔的版本號在 `src/server.ts`，初排與單科重產目前為 `6`。變更步驟結構時應一併更新。升版後未完成的舊生成請求會重新開始。
