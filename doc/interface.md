# 前端介面參考

本文件對應 `release/v1`。前端以同一個 `user_id` 載入設定、產生計畫與回報學習；課程一律使用伺服器回傳的 `course_key`。初排與重排都有兩種 HTTP 200 結果：看到 `schedule` 才能畫正式時段，看到 `status: "needs_decision"` 就顯示草稿供使用者決定。路由入口為 `src/server.ts` 與 `src/feedback-routes.ts`。文末另列 Ryan 的 Python 介面。

## 本機啟動

需要 Node.js 24 以上及 Python 3.10 以上。從專案根目錄開啟 `.env`（缺少時從 `.env.example` 複製），依所選服務填入 `GEMINI_API_KEY` 或 `GROQ_API_KEY` 後執行 `npm run dev`。開啟 `http://127.0.0.1:3000/planner/`，同源的 `/` 是排程檢視頁，`/review` 是 Ryan 的覆核頁。`npm start` 可單獨啟動 Node。`PLANNER_LLM=auto` 優先使用 Gemini，暫時不可用時改用 Groq。單一金鑰會直接選用該家，也可指定 `gemini` 或 `groq`。`GEMINI_MODEL` 預設為 `gemini-3.1-flash-lite`，`GROQ_MODEL` 預設為 `openai/gpt-oss-120b`。以下替代來源以 PowerShell 為例。

| 使用情境 | 啟動方式 | 可驗證的行為 |
|---|---|---|
| 內建 fixtures | 測試程序設定 `NODE_ENV=test`，環境及 `.env` 均未設 `SYLLABUS_DB_PATH`、`PLANNING_DB_PATH`，執行 `npm.cmd start`。 | 讀 `test/data/3_user_state.json`、`2_course.*.json`，帳號 `u_0001`。初排、草稿決定、重排、漏做、跳過與延期可存計畫庫。完成回報也存計畫庫。 |
| 種子測試 DB | 首次執行 `python scripts/seed_syllabus_db.py`，接著 `$env:SYLLABUS_DB_PATH = '.local/syllabus-test.sqlite3'`，再執行 `npm.cmd start`。 | 2.0 格式、預設 `u_0001`，可測完成回報與重排。已有該帳號時腳本會停止，指定 `--reset` 會還原該帳號的測試資料；`--db`、`--user` 可改位置或帳號。包含故意缺日期的 `self_incomplete` 與 `self_networks/hw-1`。 |
| Ryan 的實際 DB（預設） | 用 `npm run dev` 啟動，在 PWA 或 `/review` 建立使用者並儲存課程。 | Python 首次使用時建立 `SYLLABUS_DB_PATH` 的 SQLite。排程器以同一帳號唯讀查詢。首次擷取課綱使用 Groq，初排與單科重產使用排程模型。 |
| 舊版 DB | 僅設定 `PLANNING_DB_PATH` 再啟動。 | 使用舊表 `users/courses/user_courses/calendar_events`。若兩個路徑都設定，優先採 `SYLLABUS_DB_PATH`。 |

依據為 `scripts/seed_syllabus_db.py`、`test/seed-script.test.ts`、`src/server.ts` 的來源選擇、`src/data.ts`、`syllabus_extracting/README.md` 與 `syllabus_extracting/storage.py`。所有模式另外在啟動目錄使用 `.planning-checkpoints.sqlite` 保存計畫歷史與每科的速度、章節掌握度。重設種子 DB 只還原課綱端的測試資料。進頁後用 `GET /api/source-info` 辨認資料來源。

### 來源、傳輸與錯誤

Node 監聽 `127.0.0.1`，瀏覽器埠號由 `PORT` 指定（預設 3000）。每個請求先驗 `Host`（`localhost` 或 `127.0.0.1` 加選填數字埠）。若有 `Origin`，須等於 `http://` 加該 Host，否則回 403。通過後，Node 直接提供 `/planner/` 靜態檔案，將 `/api/v1/*` 串流轉送至 Python，並將 `/review` 轉送到 Python 的 `/`。其餘 `/api/*` 由 Node 處理。代理使用目標 Host、移除瀏覽器 Origin，保留上游 HTTP 狀態與內容類型。API 一律回 `Cache-Control: no-store`。Python 無法連線時代理回 502 與中文 `error`。

`NCU_PLANNER_PORT` 設定 Python 埠號（預設 8765）。Node 的 `SYLLABUS_SERVICE_URL` 預設指向 `http://127.0.0.1:<NCU_PLANNER_PORT>`。PWA 以同源相對路徑存取 API，service worker 的範圍是 `/planner/`，它只快取列出的靜態檔案。

GET 的參數放 query；POST／PUT 送 `Content-Type: application/json`（可附 `; charset=utf-8`），Node 排程 API 的 JSON 文字上限 16,384 個 JavaScript 字串單位。JSON 回應是 UTF-8、`Cache-Control: no-store`。一般路徑參數應編碼，保留字串 ID；完成回報及每科偏好路由對任務／課程鍵另驗首字英數，其後允許英數、底線、點、連字號，最多 80 字元；其 `user_id` 也接受 Ryan 的英數、底線、連字號格式。（`src/server.ts:37–55`、`src/feedback-routes.ts:20–49`）

| HTTP | JSON 範例及處理 |
|---|---|
| 400 | `{"error":"請輸入使用者 ID"}`。請求內容、日期、課程、狀態等驗證失敗。依訊息修正。 |
| 403 | `{"error":"只接受本機同源請求。"}`。檢查頁面來源、Host、埠。 |
| 404 | `{"error":"找不到此使用者的草稿"}`。指定物件或路徑不存在，或該帳號無權取得該物件。`latest` 查無版本另有 200 `null` 約定。 |
| 409 | `{"error":"此帳號已有規劃進行中。"}`。已完成段重送回「這段已回報過」，PWA 會重新載入最新計畫並提示已完成。整項已完成再報也回 409。同帳號的產生或重排互斥；調整草稿引用的原版已被取代也回 409，應重載 latest。課綱或 fixtures 模式下修改每科偏好也回 409，請至課綱覆核頁修改。 |
| 429、503 | 模型限流／暫時不可用，這類回應帶 `Retry-After`；相同輸入、模型與範圍可沿用已存批次。初排缺金鑰也回 503，訊息要求設 key 並重啟，該分支無 `Retry-After`。課綱資料檔尚未建立時，讀取課綱資料也回 503；Python 建檔後可立即重試。 |
| 502、500 | 模型輸出或上游錯誤通常回 502；未預期的程式、儲存、排程自我檢查錯誤回 500。皆讀 `error` 字串。 |

狀態對照見 `src/errors.ts`、`src/server.ts`、`src/feedback-routes.ts`、`src/llm.ts`。下表只列各路由特有或常見狀態；共同的來源檢查、JSON 解析及未預期錯誤也適用。所有範例均為合法 JSON，視需要節錄欄位、陣列元素或縮短隨機 ID；各例採用其標示的測試情境。

## 排程器 HTTP 路由

### 讀取（GET；無 body、無寫入、均不呼叫排程模型）

| 路徑 | Query | 成功回應範例 | 狀態與用途 |
|---|---|---|---|
| `/api/source-info` | 無 | `{"label":"課綱資料庫"}` | 200；內建另有「規劃資料庫」、「測試檔案」，注入未標示來源時為「自訂來源」。 |
| `/api/planning-input` | 必填 `user_id` | 見下方「輸入檢視」 | 200；漏 ID、找不到使用者或來源資料驗證失敗為 400。僅傳 UI 所需設定。 |
| `/api/planning-progress` | `user_id` | 規劃中的回應見下例。查無進度（含未傳 ID）回 `{"message":null}`。 | 200。初排、單科重產、重排與草稿決定皆可輪詢。 |
| `/api/plans` | 必填 `user_id` | `[{"plan_id":"p_initial","created_at":"2026-11-15T12:00:00.000Z"}]` | 200，新到舊；無歷史為 `[]`，漏 ID 為 400。 |
| `/api/plans/latest` | 必填 `user_id` | 下方「完整計畫」或 `null` | 200，該帳號最後插入的完整版本；漏 ID 為 400。 |
| `/api/plans/{plan_id}` | 必填 `user_id` | 下方「完整計畫」 | 200，歷史版也可查；漏 ID 為 400，找不到該使用者的該版為 404。 |
| `/api/plans/{plan_id}/stages` | 必填 `user_id` | `{"plan_id":"p_initial","weekly_analysis":null,"task_batches":[],"placement_batches":[{"batch":1,"from":"2026-11-16","to":"2026-11-29"}]}` | 200；400／404 同單版。例為無模型步驟的已存計畫，摘錄第一批排程摘要。 |

讀取路由見 `src/server.ts:240–266`、`src/plan-history.ts` 的 `read/list/stages`，例取 `test/feedback.test.ts:158–188`。有初排步驟時，`weekly_analysis` 是 `[{from,focus:[{course_key,topic,id}]}]`；`task_batches` 每批含 `batch`（從 1 起）、`tasks:[{task_id,focus,task}]`；`focus` 留有週起日、ID、主題及課程鍵，`task` 是存檔中能對應到的任務。`placement_batches` 是 `notes` 各筆加批號。舊版或調整版可能沒有 outline 或任務批次；行事曆一律讀完整計畫的 `schedule_blocks`。（`src/planner.ts`、`src/plan-history.ts`）

**規劃進度。** 初排與單科重產各自從讀取資料開始。下例是第二批任務等待模型時的回應，PWA 此時只顯示「安排讀書任務」。

```json
{
  "message": "安排讀書任務",
  "stage": "tasks",
  "stages": [
    {"key":"input","label":"讀取課程資料"},
    {"key":"outline","label":"分析每週學習目標"},
    {"key":"tasks","label":"安排讀書任務"},
    {"key":"schedule","label":"排入可讀時段"},
    {"key":"done","label":"完成"}
  ],
  "index": 2,
  "batch": {"current":2,"total":3},
  "detail": "AI 暫時忙碌，約 10 秒後繼續",
  "started_at": "2026-12-03T12:00:00.000Z"
}
```

`index` 是本次 `stages` 的零起始索引。沿用已完成的檢查點可跳過階段，普通重排及草稿決定只有 `input`、`schedule`、`done`。`started_at` 是此次請求的 UTC 開始時間。`batch` 從 1 起算，無批次時為 `null`。`detail` 平常為 `null`，等待、重試、切換模型與分組訊息供開發者排查。成功後約三秒內仍可讀到 `stage: "done"`，此時相容欄位 `message` 已為 `null`。成功與失敗以 POST 為準。規劃中斷時，POST 的錯誤回應另附當時的 `progress`。

**輸入檢視。** 下例取 `test/data/3_user_state.json` 與 `test/data/2_course.networks.json`，節錄一門課、一個時段。完整回應還有 `date_overrides:[{date,slots}]`；`courses[].settings` 可為 `null`。速度與掌握度優先取自計畫庫的 `learning_states`。首次回報前沿用來源的舊資料，缺欄時採速度係數 1、樣本數 0、空類型紀錄與空章節紀錄。有設定時，`speed.by_task_type` 是 `[{type,factor,samples}]`，`chapter_mastery` 是 `[{id,title,level,need_review}]`，與回饋回應中的原始物件字典不同。2.0 DB 另回 `data_warnings`。此檢視不含原始行事曆或訂閱網址。（`src/planning-input-view.ts`）

```json
{
  "user_id": "u_0001", "timezone": "Asia/Taipei",
  "availability": [{"valid_from":"2026-09-07","valid_to":"2026-12-25","weekly_slots":[{"weekday":1,"start_time":"19:00","end_time":"22:00"}],"daily_max_minutes":180,"session_minutes":50,"break_minutes":10,"exam_buffer_days":7}],
  "courses": [{"course_key":"self_networks","name":"計算機網路","instructor":"王財任","start_date":"2026-09-07","end_date":"2026-12-25","sessions":[{"weekday":1,"start_time":"09:00","end_time":"09:50","room":"E6-A204"}],"settings":{"active":true,"familiarity":3,"difficulty":4,"target_grade":88,"speed":{"default":{"factor":1,"samples":0},"by_task_type":[]},"chapter_mastery":[]}}]
}
```

### 寫入（POST／PUT；無 query）

路徑中的 ID 來自最新回應。下表的「完整計畫」、「缺口草稿」、「完成回報」均可對照下一節的 JSON；skip、extend 直接回任務本身。初排與單科重產會呼叫排程模型。一般重排與草稿決定直接使用已產生的任務。（`src/server.ts:96–239`、`src/feedback-routes.ts:114–202`、`test/adjust.test.ts:58–89`）

| 方法與路徑 | JSON body 範例 | 成功回應、寫入效果 | 特有錯誤／模型 |
|---|---|---|---|
| `POST /api/plans` | `{"user_id":"u_0001","scope":{"from":"2026-09-07","to":"2026-09-13","course_keys":["self_networks"]}}` | 200 完整計畫或缺口草稿。暫存已完成的模型批次，成功成案存版本及階段。 | 400 帳號／範圍／資料錯；409 同帳號忙碌；503 缺 key；429／503／502 上游。會呼叫排程模型 產生缺少的分析與任務批次，有效步驟可續用。 |
| `POST /api/plans/drafts/{draft_id}/decision` | `{"user_id":"u_0001","action":"reschedule"}` 或 `{"user_id":"u_0001","action":"accept_pending"}` | 200。重讀設定；前者重新檢查，仍不足則回同 ID 草稿，後者直接排、容許待排。成案存完整計畫、沿用草稿 ID 與建立時間、清草稿。調整型草稿會讀原計畫的最新回饋。 | 400 無效動作或資料；404 查無該帳號草稿（含已成案）；409 同帳號忙碌或調整草稿原版已被取代。 |
| `POST /api/plans/latest/adjust` | `{"user_id":"u_0001","trigger":"completion_feedback","trigger_ref":"t_hw"}` | 200 完整計畫或缺口草稿。從最新快照沿用任務及已完成／鎖定時段，重算剩餘工作。成案才標舊版、存新版，草稿期間保留原版。 | 400 無效參數／學習資料；404 無計畫；409 同帳號忙碌。`trigger` 可省（預設 `user_adjust`），`trigger_ref` 為字串或 `null`（預設）。 |
| `POST /api/plans/latest/regenerate-course` | `{"user_id":"student","course_key":"math"}` | 200 完整計畫或缺口草稿。只為指定課程呼叫排程模型，保留已完成紀錄與其他課任務。 | 400 無效課程或期間，404 無計畫，409 忙碌或版本衝突。詳見下節「課程變更與單科重產」。 |
| `POST /api/plans/latest/missed` | `{"user_id":"u_0001"}` | 200，例如 `{"missed_blocks":[],"missed_tasks":[],"reschedule":{"needed":false,"trigger":"missed_tasks","trigger_ref":null,"reasons":[]}}`。有新增錯過時段才更新最新計畫；清單回此次新標記的 ID。 | 400 ID 格式；404 無計畫。不需可寫學習 DB。 |
| `POST /api/tasks/{task_id}/completions` | `{"user_id":"student","block_id":"split_2026-11-22_09:00","actual_minutes":30,"difficulty":3,"understanding":3}` | 200 完成回報。在計畫庫的一筆交易內更新 `saved_plans` 的 task、block（必要時新增 `review_task`）及 `learning_states` 的速度與掌握度，沿用原計畫版本。 | 409 已完成段重送（`{"error":"這段已回報過"}`）或整項已完成再報。400 格式、其他狀態或時段歸屬錯誤。404 最新版無該任務或查無學習狀態。 |
| `POST /api/tasks/{task_id}/skip` | `{"user_id":"student"}` | 200，例如 `{"task_id":"skip","status":"skipped"}`。改最新版本，取消該任務從當地現在起尚未開始的 `planned` 段，清任務待排原因及對應的註記。 | 400 已完成的任務或缺 ID；404 最新版無此任務。後端允許跳過未完成任務，範圍比 viewer 的逾期操作更廣。 |
| `POST /api/tasks/{task_id}/extend` | `{"user_id":"student","deadline":"2026-11-22"}` | 200，例如 `{"task_id":"overdue","deadline":"2026-11-22","status":"pending"}`。就地改期限與狀態、清原因與對應註記；需再重排才有新段。例中今天是 11/22。 | 400 非 `missed`、舊期限未過、缺日期或新期限不在今天至課程結束日（含）之間；404 最新版無此任務。 |
| `PUT /api/users/{user_id}/courses/{course_key}` | `{"familiarity":2}` | 僅舊版 `PLANNING_DB_PATH` 模式回 200，例如 `{"user_course":{"course_key":"self_data-structures","familiarity":2},"reschedule":{"needed":true,"trigger":"user_adjust","trigger_ref":"self_data-structures","reasons":["熟悉度改變"],"endpoint":"/api/plans/latest/adjust"}}`。部分更新學習資料、時間戳；不另建計畫。 | 課綱或 fixtures 模式回 409，請至課綱覆核頁（`PUT /api/v1/user-state`）修改偏好。舊版模式下，欄位或 ID 格式錯誤回 400，缺課程設定回 404。可送 `familiarity/difficulty`（1–5 整數）、`target_grade`（0–100，2.0 須整數）、`active`（布林）。 |

`scope.from/to` 為有效 `YYYY-MM-DD` 且含首尾，`to` 最晚為 `from + 364 天`。`course_keys` 必須是字串陣列，`[]` 表示範圍內所有啟用課程。指定無效、停用或期間以外的鍵通常為 400；已列入 `skipped_courses` 的鍵容許出現在選取範圍，整個範圍至少需要一門可規劃課程。調整端點沿用原 `scope.to/course_keys`，起日重設為當地今天。觸發原因可為 `completion_feedback/user_adjust/course_update/calendar_update/missed_tasks`；`initial` 僅由初排設定。（`src/planner.ts` 的 `generateInitialPlan`、`src/server.ts:165–181`、`src/adjust.ts`）

**靜態資源。** 同一 Node 服務的 `GET /` 回 viewer HTML；另提供 `/app.css`、`/app.js`、`/planning-input.js`、`/weekly-calendar.js`、`/sw.js`、`/manifest.webmanifest`、`/icon-192.png`、`/icon-512.png`。這些請求無參數、無 body、成功為 200 原始檔案且 `no-cache`，無規劃寫入或模型呼叫；未命中路由回 404 JSON。（`src/server.ts:23–35,79–95,268–270`）

## 回應與欄位

### 課程變更與單科重產

`GET /api/plans/latest?user_id=…` 會比對來源與 `schedule.course_versions`。有指紋的計畫回傳 `reschedule.needed` 及 `reasons`，每項原因有 `code`、`course_key` 和 `kind`。例如：

```json
{"reschedule":{"needed":true,"reasons":[{"code":"course_updated","course_key":"math","kind":"content_changed"}]}}
```

| kind | 處理方式 |
|---|---|
| `dates_only` | 日期或上課時段變動，送 `latest/adjust` 更新原任務期限與時段。 |
| `deactivated`、`source_updated` | 停修或無法排程時，調整會釋出未完成時段。只有課程更新時間改變時，一般調整即可更新快照。 |
| `content_changed`、`reactivated` | 評量內容、數量、目標成績或啟用狀態改變，需要對該 `course_key` 執行單科重產。 |

`POST /api/plans/latest/regenerate-course` 接受 `{"user_id":"student","course_key":"math"}`。模型只分析該科從使用者當地今天到原 `scope.to` 的剩餘工作。新任務與其他課任務共同排程。回應為 200 完整計畫或 `needs_decision` 草稿，使用相同的草稿決定端點。成案後 `schedule.supersedes` 指向原版，`trigger` 為 `course_update`，`trigger_ref` 為課程鍵。參數、選課範圍或剩餘期間無效回 400，沒有計畫回 404，同帳號正規劃、原版被取代或重產內容已過期回 409。模型錯誤與初排相同。

`adjust` 回應中的 `reasons` 列出這次比對發現的變更。完成調整後，仍需重產的課程會保留提醒，再讀 `latest` 可取得目前待處理清單。舊計畫沒有指紋時，下次成案建立比對基準。

### 完整計畫

下例依 `test/adjust.test.ts` 的單一任務及兩段時段節錄。舊快照可缺 `data_warnings`。目前產生的計畫會帶 `skipped_courses`、`excluded_assessments`，忽略舊章節掌握度時另帶 `ignored_mastery`。（`src/planner.ts` 的 `Task/planFromDraft/finalizePlan`）

```json
{
  "schedule": {"schema_version":"1.5","plan_id":"original","user_id":"student","status":"active","supersedes":null,"trigger":"initial","trigger_ref":null,"scope":{"from":"2026-11-21","to":"2026-11-23","course_keys":["math","english"]},"task_ids":["split"],"allocation":[],"model":"mock"},
  "tasks": [{"task_id":"split","plan_id":"original","course_key":"math","assessment_id":null,"title":"split","type":"reading","phase":"learn","chapters":["Ch1"],"deadline":"2026-11-23","priority":0.5,"reason":"reading","estimate":{"base_minutes":60,"difficulty_mult":1,"familiarity_mult":1,"speed_factor":1,"minutes":60,"basis":{"difficulty":3,"familiarity_level":3}},"source":"ai","parent_task_id":null,"status":"scheduled","completions":[]}],
  "schedule_blocks": [
    {"block_id":"split_2026-11-22_09:00","task_id":"split","user_id":"student","date":"2026-11-22","start_time":"09:00","end_time":"09:30","locked":false,"status":"planned"},
    {"block_id":"split_2026-11-22_09:35","task_id":"split","user_id":"student","date":"2026-11-22","start_time":"09:35","end_time":"10:05","locked":false,"status":"planned"}
  ],
  "notes":[]
}
```

| 物件 | 欄位與畫面語意 |
|---|---|
| `schedule` | `plan_id/user_id/created_at/schema_version/status/supersedes/trigger/trigger_ref/scope/summary/model/task_ids/allocation`。`summary` 是排程摘要；`allocation[]` 的 `course_key/assessment_id/minutes/share/reason` 來自有評量關聯的已排分鐘，排除 done 段。分母為這些評量的分鐘總和。 |
| `tasks[]` | `task_id/user_id/plan_id/course_key` 為字串；`assessment_id` 可 null，另有 `schema_version/title/chapters/deadline/priority/reason/type/phase/source/parent_task_id/estimate/status/completions/created_at/updated_at`。`priority` 為 0–1；`source` 為 `ai/auto_review/user`，自動複習用 `parent_task_id` 指向原任務。 |
| 類型與階段 | `type` 為 `reading/notes/examples/past_exam/mock_exam/error_review/final_review/homework/review`；`phase` 為 `learn/practice/sprint`。 |
| `estimate` | 四參數乘積換算成 `minutes`，四捨五入為 5 的倍數，至少 5 分。`basis.difficulty/familiarity_level` 是估算當時的難度與掌握等級，舊版可缺。調整後可另有任務層 `remaining_minutes`（尚需時間）、`unplaced_minutes`（尚無位置）、`pending_reason`（原因）。 |
| `schedule_blocks[]` | `block_id/task_id/user_id/date/start_time/end_time/locked/status`。時間為當地 `HH:MM`，結束可為 `24:00`。同任務零段、一段或多段；鎖定的有效 planned 段重排時保留。沒有公開的拖曳鎖定端點。 |
| `notes[]` | `from/to/summary/issues[]`，調整版另有 `issue_task_ids[]` 對應問題。依實際排程顯示批次說明。 |

**狀態的讀法。** 任務剛產生為 `pending`，完整排入為 `scheduled`，時間不足仍可保留為 `pending`；整項完成或所有段完成且無未排分鐘才轉 `done`。漏做偵測可讓 `scheduled` 轉 `missed`，到期後可 `skipped` 或延期回 `pending`，尚未過期可重排。停修、課程或學習設定缺失、整科略過或評量被排除時，重排將相關未完成任務標為 `superseded`，釋出未來時段（含鎖定段），保留完成紀錄及 `done` 段。摘要會列出課名、原因及項數。時段的 `planned/done/missed/cancelled` 獨立於任務狀態；舊資料缺時段狀態時以 planned 解讀。部分完成、部分漏做均不等於整項完成。（`src/planner.ts`、`src/feedback.ts` 的 `applyCompletion/markMissed`、`src/adjust.ts`、`src/server.ts:193–237`）

**版本。** 目前可操作的計畫以同帳號的 `latest` 為準，回饋、跳過與延期都改這一版。調整成案會寫新 `plan_id`、保留任務 ID，新版以 `supersedes` 指回舊版，舊版 `schedule.status` 改為 `superseded`。再次初排會另建 `supersedes:null` 的計畫；儲存層只標記明確被取代的版本，不能靠掃描所有 `status:"active"` 判斷目前版本。回報新增複習時應從 `tasks` 讀取；該路由不會同步重建 `schedule.task_ids/notes/allocation`。（`src/plan-history.ts`、`src/feedback-routes.ts:121–145`、`src/planner.ts` 的 `finalizePlan`）

例如完成作業後呼叫 `POST /api/plans/latest/adjust`，新版保留 `t_hw` 的完成紀錄，另一項閱讀的估時變為 65 分。以下節錄實際回應欄位，新版 ID 已縮短。（`test/feedback.test.ts:225–256`）

```json
{"schedule":{"plan_id":"p_next","supersedes":"p_initial","status":"active","trigger":"completion_feedback","trigger_ref":"t_hw"},"tasks":[{"task_id":"t_hw","status":"done"},{"task_id":"t_read","estimate":{"speed_factor":1.3,"minutes":65}}]}
```

### 缺口草稿與資料警告

下例對應 `test/planning.test.ts:295–376,381–396`：9/12 到期的三項任務各需 30 分，當日只容納 60 分；整段包含次日，總量足夠，仍有當日缺口。以下縮短 ID 並省略重複任務欄位與建議規則的每週時段。

```json
{
  "status":"needs_decision","draft_id":"p_demo",
  "scope":{"from":"2026-09-12","to":"2026-09-13","course_keys":["self_fitness","self_networks"]},
  "tasks":[{"task_id":"t_a","status":"pending"},{"task_id":"t_b","status":"pending"},{"task_id":"t_c","status":"pending"}],
  "overall":null,
  "short_term":[{
    "from":"2026-09-12","to":"2026-09-12","required_minutes":90,"available_minutes":60,"missing_minutes":30,
    "courses":[{"course_key":"self_fitness","name":"健身運動","target_grade":92,"minutes":90}],"task_ids":["t_a","t_b","t_c"],
    "suggestions":{"add_time":{"raise_daily_max_to":90,"extra_minutes_per_day":0,"availability_rule":{"valid_from":"2026-09-12","valid_to":"2026-09-12","daily_max_minutes":90}},
      "extend_exam_buffer":null,"lower_target":[{"course_key":"self_fitness","name":"健身運動","target_grade":92,"minutes":90}]}
  }],
  "message":"平常時間夠用，但 9/12～9/12 還差 30 分鐘。",
  "data_warnings":{"skipped_courses":[],"excluded_assessments":[]}
}
```

- `overall` 為 `null` 或含 `required_minutes/available_minutes/missing_minutes/intervals/suggestions` 的物件。全期不足或有含首尾至少 28 天的超載區間時可出現；即使全期 `missing_minutes=0` 也要檢視 `intervals`。`adjust_regular_time`（在 `overall.suggestions` 內）含 `weekly_extra_minutes/raise_daily_max_to/availability_rule`，`lower_target` 列受影響課程、目前目標與分鐘數。
- `short_term` 可為空，也可與 `overall` 同時出現。區間含起訖、三項分鐘數、各課需求、任務 ID、可選 `reason`。`add_time` 可為 null；若有規則而 `raise_daily_max_to:null` 表示還要擴充每週時段，可參考 `extra_minutes_per_day`。`extend_exam_buffer` 為 null 或 `{"current_days":3,"suggested_days":5}`。兩種 `availability_rule` 皆為可用時間規則物件。`lower_target` 提供受影響的課程，沒有計算新的目標分數。（`src/shortfall.ts`、`test/planning.test.ts:548–578`）
- 草稿沒有 `schedule_blocks`。初排草稿的任務都是待排；調整型草稿也可能含已完成、已跳過或已錯過的任務。建議由使用者決定，排程器沒有改寫可用時間的路由。（`src/planner.ts` 的 `planFromDraft`、`src/adjust.ts`、`src/server.ts`）

整體不足的例子見 `test/adjust.test.ts:298–321`。當天原有 60 分鐘的鎖定時段，剩餘工作需 90 分鐘，扣掉鎖定時段後只剩 40 分鐘可用。以下節錄 `overall`，提高每日上限到 150 分鐘可補足缺口。

```json
{"required_minutes":90,"available_minutes":40,"missing_minutes":50,"intervals":[],"suggestions":{"adjust_regular_time":{"raise_daily_max_to":150,"availability_rule":{"daily_max_minutes":150}},"lower_target":[{"course_key":"math","target_grade":80,"minutes":90}]}}
```

**課綱端的可排狀態。** 2.0 個人課程的 `courses.data_json.readiness` 由課綱模組產生。使用者可在 `users.data_json.semesters` 以學期為鍵填起訖日，例如 `{"115-1":{"start_date":"2026-09-07","end_date":null}}`。課綱模組推算缺值時標記 `estimated`，並在 `evidence` 以繁體中文說明依據。以下是一門尚待補件的課程節錄。

```json
{"readiness":{"plannable":false,"missing":[{"field":"start_date","message":"請填寫開課日期"}],"checked_at":"2026-09-01T10:00:00+08:00"}}
```

**資料警告。** 2.0 輸入檢視、缺口草稿與最終計畫均提供 `data_warnings`，草稿與計畫只列選課範圍內的警告。舊快照與檔案輸入檢視可能省略此欄位。

- `skipped_courses[].reasons` 保留 `plannable=false` 課程的每則 `missing[].message`，各加上課名。若舊列缺少 `readiness`，請在覆核頁重新儲存，或執行 `python syllabus_extracting/personal_course.py --recheck`。若可排課程未通過結構驗證，則顯示該科的驗證訊息。排程器照讀課綱端的配分、日期與週次，逐科決定是否納入全部評量。略過的課程若有有效起訖日與上課時段，仍會占用可讀時間，停修除外。
- `ignored_mastery[]` 以 `course_key`、`chapter_id` 指出已從課程移除的章節，`reason` 供顯示。其餘章節與該科任務照常規劃。
- `excluded_assessments` 在目前的 2.0 流程回傳空陣列。顯示歷史計畫時，viewer 仍可讀取舊的單項評量排除原因與 `adjusted_fields[].reason`。

```json
{"skipped_courses":[{"course_key":"incomplete","name":"資料結構","reasons":["資料結構：請填寫開課日期"]}],"excluded_assessments":[],"ignored_mastery":[{"course_key":"stored-section-key","chapter_id":"Ch0","reason":"計算機網路：章節 Ch0 已不在課程中，已略過該章節的掌握度紀錄"}]}
```

### 完成回報與重排判斷

`actual_minutes` 須為 1–1440 整數，`difficulty` 為 1–5 整數，`understanding` 必填，可送 1–5 整數、`{"_all":3}` 或非空的章節分數物件（各鍵須在 `task.chapters`）。可選 `block_id`，省略或 null 代表整項。另可送 `need_review:true`、`comment`（去首尾空白、最多 1000 字元）、`completed_at`（可解析時間字串，建議含時區；預設伺服器現在）。後端計算 `on_time`、`estimated_minutes` 與 `speed_factor` 快照。理解度低或本人要求複習，且有對應章節時，最多為該原任務新增一個 `review_task`。（`src/feedback.ts:10–22,52–119`、`src/feedback-routes.ts:121–145`）

以下是逐段回報的成功回應節錄。該段已完成，另一段仍待做；取 `test/adjust.test.ts:22–24,113–126`。

```json
{
  "task":{"task_id":"split","status":"scheduled","completions":[{"block_id":"split_2026-11-22_09:00","completed_at":"2026-11-21T16:30:15.000Z","on_time":true,"estimated_minutes":30,"speed_factor":1,"actual_minutes":30,"difficulty":3,"understanding":{"_all":3},"need_review":false,"comment":null}]},
  "review_task":null,
  "user_course":{"course_key":"math","speed":{"default":{"factor":1,"samples":1},"by_task_type":{"reading":{"factor":1,"samples":1}}}},
  "reschedule":{"needed":false,"trigger":"completion_feedback","trigger_ref":"split","reasons":[]}
}
```

回饋端點的 `reschedule` 基本欄位是 `needed/trigger/trigger_ref/reasons[]`。需要重排且已有計畫時另回 `endpoint/scope/carry_task_ids/locked_block_ids`；這些 ID 分別是可沿用任務及應保留的鎖定段。每科設定可能在尚未有計畫時更新，此時即使帶 `endpoint`，也可能沒有 scope 或 ID 清單。完成與漏做都不會自動送出 adjust。下例節錄 `test/feedback.test.ts:200–232` 中花 120 分鐘完成 60 分鐘作業的判斷。（`src/feedback.ts` 的 `afterCompletion/afterMissed/afterUserAdjust/rescheduleScope`、`src/feedback-routes.ts:114–119,178–181`）

```json
{"needed":true,"trigger":"completion_feedback","trigger_ref":"t_hw","reasons":["實際 120 分，比預估 60 分多 100%，之後的估時要加長","Ch8 需要複習，加排複習任務"],"endpoint":"/api/plans/latest/adjust","scope":{"from":"2026-11-17","to":"2026-12-25","course_keys":[]},"carry_task_ids":["t_read","t_ex","t_review"],"locked_block_ids":[]}
```

## 前端操作順序

1. **首次規劃。** 選定帳號 → 取 source-info、planning-input 與 latest → 顯示資料警告及可選課程 → 送 `POST /api/plans`。空的課程清單代表全部；畫面若允許「全部取消」，請另處理此操作。用回應的 `schedule` 或 `status` 分流。（`src/planner.ts`、`viewer/app.js`、`viewer/planning-input.js`）
2. **輪詢進度。** 發出初排 POST 時保留其 Promise，同時以同帳號讀 planning-progress。viewer 每秒一次，避免前一次尚未完成時重疊請求；完成、錯誤或切換帳號就停止採用舊結果。`message:null` 不能代替 POST 的最終結果。（`viewer/app.js:334–364`、`src/server.ts:107–138,244–248`）
3. **時間不足。** 暫存 `draft_id`，顯示缺口及受影響課程。有 `add_time` 時，PWA 以建議規則的完整時段表供使用者選定實際時段，再將規則附加到 `state.user.availability`，經 `PUT /api/v1/user-state` 儲存。成功後送草稿決定 `reschedule` 重排。若缺口與已存限期規則重疊，`add_time` 為 null，可修改既有規則。接受低優先任務待排則送 `accept_pending`。已有正式計畫時，可在儲存新目標後從 latest 對該科執行單科重產。首次規劃尚無正式版本時可重新初排。404 草稿查 latest，409 已換版重載再決定。
4. **畫一週。** 以 `task_id` 建查找表；按 `schedule_blocks[].date` 分日，忽略 `cancelled`，用起訖排每一段，用 `block.task_id` 取標題與 `course_key`，另疊上 planning-input 的上課時段。不要把多段任務折成單段；另列沒有新時段的任務、`pending_reason` 與 `notes.issues`。不要從課號或畫面 ID 拼 `course_key`。（`viewer/weekly-calendar.js:19–43`、`src/planner.ts` 的 `finalizePlan`）
5. **逐段完成。** 選最新計畫中該任務仍須回報的段，傳字串 `block_id` 與當次實際分鐘。單段估時用該段長度。成功後重取 latest 更新時段、任務及複習項目。已完成段重送時將 409「這段已回報過」視為已送達，重取 latest 即可。重送不會新增紀錄、樣本或複習任務。整項回報會將該任務所有段標 done。（`src/feedback.ts` 的 `parseCompletion/applyCompletion`、`test/adjust.test.ts:113–126`）
6. **檢查漏做。** 呼叫 `latest/missed`，顯示此次錯過的 block/task ID，重載目前計畫。時段結束已到且仍 planned 時才算錯過；有其他 planned 段，任務可能仍是 scheduled。（`src/feedback.ts` 的 `markMissed`、`src/feedback-routes.ts:148–160`）
7. **依回饋調整。** 顯示 `reschedule.reasons`。使用者決定後，對 `reschedule.endpoint` 送 `{user_id,trigger,trigger_ref}`；手動也可只傳帳號給 latest/adjust。此操作保留完成紀錄與有效鎖定段；回缺口時回到步驟 3，成案時採用新的 `schedule.plan_id`。舊版模式下，PUT 修改每科偏好後也照相同判斷處理。（`src/adjust.ts`、`src/feedback-routes.ts`、`test/feedback.test.ts:229–285`）
8. **處理已過期限的 missed 任務。** 顯示 `pending_reason`，提供「跳過」與「延後期限」。跳過後刷新 latest；延期成功狀態為 pending，另外送 latest/adjust 才會重新安排。日期須介於使用者當地今天與課程結束日。（`src/server.ts:193–237`、`test/adjust.test.ts:274–296`）

## Python 課綱 API（Ryan，release/v1）

瀏覽器使用 Node 的同源入口，`GET /review` 提供覆核頁。以下路徑都加 `/api/v1`；GET 用 query，PUT 用 JSON。這些操作處理課綱與設定，不呼叫排程模型；分析快取未命中時 `analysis_for` 可能啟動擷取並需要 Groq。`user_id` 允許英數、底線、連字號；`semester` 是四位數（如 `1151`），`serial_no` 是課程序號字串。請保存回傳的 `course_key`。（`syllabus_extracting/web.py:23–95`、`syllabus_extracting/personal_course.py:16–61`、`syllabus_extracting/user_state.py:8–31`）

| 方法與路徑（加上述前綴） | 參數 → 成功回應與用途 |
|---|---|
| `GET /user-state` | `user_id` → `{exists,state:{user,user_courses}}`；新帳號先拿到未儲存、尚無時段的樣板。 |
| `PUT /user-state` | `{user_id,state:{user,user_courses}}` → `{state}`。儲存時段規則、單日覆寫、各課偏好與設定進度。可加上 `expected_updated_at`；帳號版本已變更時回 409。 |
| `GET /courses/search` | `semester,keyword` → 課程列陣列，含 `semester/serial_no/code/name/instructor/credits/sessions_raw/analysis_exists`。 |
| `GET /analyses` | `semester,serial_no` → 共用 2.0 分析；若需擷取，路由傳入環境的 Groq key。 |
| `GET /user-courses/status` | `user_id,semester,serial_no` → `{exists,analysis_outdated}`；用來判斷是否提示重新覆核。 |
| `GET /user-courses/draft` | 同上 → 依最新分析建立的個人課程草稿（直接回課程物件）。 |
| `GET /user-courses` | 同上 → 已存個人課程，或依分析產生的草稿。帳號須先存設定。 |
| `PUT /user-courses` | `{user_id,semester,serial_no,course,study_preferences,re_review}` → `{course}`。後兩項可省；首次建立可送 `{"familiarity":2,"difficulty":4,"target_grade":85}`，省略採相同預設。首次課程與狀態一起儲存；已有狀態時再次存課不會覆蓋其偏好。`re_review:true` 表示本人確認採用更新的分析。 |

`state.user.availability[0]` 是永久規則，`valid_from` 與 `valid_to` 皆為 null。後續規則須填 YYYY-MM-DD 起訖日，含首尾日，起日不得晚於訖日，各限期規則的日期不可重疊。期間內完整取代永久規則的每週時段及四項讀書參數，過期規則保留。每條規則至少含一格，星期為 1–7。每日上限及每次讀書時間為 1–1440 分鐘，休息時間為 0–1440 分鐘，考前預留為 0–365 天，均為整數。

`state.user.fixed_activities` 保留行程名稱、星期與起訖分鐘。課綱服務從 `original_weekly_slots` 扣除碰到行程的半小時，寫入永久規則的 `weekly_slots`。`setup_progress` 保留目前步驟、已解鎖步驟與進入設定時的計畫 ID。單次行程用 `state.user.date_overrides`，每個 YYYY-MM-DD 日期限一筆，`slots` 取代當天所有可讀時段，當日規則的參數仍適用。例如 `{"date":"2026-12-05","slots":[]}` 表示整天沒空。每週及單日時段皆須對齊半小時，同日不可重疊，24:00 僅可用作結束時間。v1 不提供 ICS 匯入。

Python 的成功回應為 200；未知 API 為 404，輸入／識別錯誤通常 400，其他例外 502，均使用 `{"error":"訊息"}`。PUT 大小限 1–1,000,000 bytes。`courses/catalog`、`courses/by-slot`、`planner-user-state` 原為 PWA 分支新增的路由，2026-12-02 已併入，決定見[討論清單](diff.md#pwa-split)。（`syllabus_extracting/web.py`、`syllabus_extracting/personal_course.py:120–156`）
