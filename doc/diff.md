# release/v1 串接討論清單

## 比較基準與使用方式

| 負責人／用途 | 本次核對的提交 | 與發行版的關係 |
|---|---|---|
| 排程器 | `release/v1`（`2c0ece3`） | 本文的「我們」。正式課綱來源是 Ryan 的 2.0 SQLite，另有本機計畫資料庫。 |
| jiluenjang-web | `origin/feature/ncu-study-planner-prototype`（`6b6ca43`） | 尚未併入，含 PWA 與另一份課綱 Python 程式。 |
| Ryan | `origin/feat/syllabus-extracting`（`53bcfd2`） | 此分支尖端已由 `7e03649` 併入。發行版沿用同一份 Python 原始碼。 |
| Bmy-hi | `origin/feat/dynamic-adjustment`（`786fd41`）、`origin/feat/dynamic-adjustment-integration`（`a34d503`） | 前者是舊實作。後者的測試經 PR #1（`c7fddbe`）進入 `origin/feat/adjusted-plan`（`312aab8`），已納入發行版。 |

第一至三節可分別轉交給各負責人，從該節末尾的優先順序開始談。每列前兩個現況欄附上所屬版本的檔案依據，「推測」表示尚未實測的風險或頻率。請由末欄的人確認建議、決定負責人與驗收條件。涉及共用帳號、後端或發行的決定，帶回第四節一起定案。

分支以本機保存的 Git 參照為準。查 PWA 檔案用 `git show origin/feature/ncu-study-planner-prototype:<path>`，查 Bmy-hi 舊版用 `git show origin/feat/dynamic-adjustment:<path>`。

## 一、與 PWA（jiluenjang-web）

以下對照排程器 `release/v1@2c0ece3` 與 PWA `6b6ca43`。兩欄出現同一個 Python 路徑時，指的是各自版本的副本。

### 帳號與設定

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 使用者識別 | viewer 預填 `u_0001`，也能輸入既有 ID。Ryan 覆核頁預填 `demo_user`。`viewer/index.html:18`、`syllabus_extracting/review.html:3` | 本機 `/planner/` 以 `planner-` 加 `crypto.randomUUID()` 建立 ID，存在 localStorage 的 `ncu-local-syllabus-user`。`frontend/dist/syllabus-integration.js:2–30` | 用不同 ID 查詢會取到不同帳號的課程、計畫與回饋。 | 讓使用者選用既有 ID 或建立新 ID，覆核與規劃共用選定值，約定原型帳號如何找回。 | PWA、Ryan、排程器 |
| 課號、序號與個人課程鍵 | Ryan 用「學期_課號」，例如 `115-1_CE3005`。Node 直接讀存好的 `course_key`，也接受 `self_networks` 等鍵。`syllabus_extracting/extract.py:417–421`、`src/syllabus-source.ts`、`test/seed-script.test.ts:36–37` | 畫面 ID 是 `ncu-{semester}-{數字序號}`。新版擷取用「學期_課號_序號」，重抓同學期、序號會沿用舊鍵。覆核結果已存入 `importedSections[section.id].syllabus`。`frontend/dist/syllabus-integration.js:58–79`、`frontend/dist/app.js:1621–1634`、`syllabus_extracting/extract.py:446–448,491–496` | 分班可能共用課號。畫面 ID 無法直接查個人狀態。 | 從已存覆核結果取 `course_key` 建對照，先決定分班及舊鍵的遷移方式。 | Ryan、PWA、排程器 |
| 覆核課程起訖日 | 覆核頁可填開課、結束日期。缺任一日期，整科進 `skipped_courses`。`syllabus_extracting/review.html:37`、`src/syllabus-source.ts` 的 `readyCourse` | 新擷取的兩個日期均為 `null`。內嵌編輯器有評量日期、每週日期與配分，缺少課程頂層 `start_date/end_date` 欄位。`syllabus_extracting/extract.py` 的 `build_result`、`frontend/dist/syllabus-integration.js:103–126` | 填完所有週進度仍可能整科略過。 | 覆核時提供兩個日期，或由資料警告導向能補日期的覆核頁。 | PWA、Ryan |
| 每週願意讀書的時段 | 先取單日覆寫或 `weekly_slots`，再扣上課與忙碌事件。`doc_template/3_user_state.jsonc:41–46`、`src/availability.ts:44–103` | `initialize_planner_state` 預設七天都是 `00:00–24:00`，mock 另從前端課表挑空堂。`syllabus_extracting/user_state.py:102–116`、`frontend/dist/analysis-engine.js:45–63` | 全天規則交給正式排程器後，凌晨也在候選範圍。 | 初次設定請本人確認每週可讀時段，既有全天帳號也要能修改。 | PWA、Ryan |
| 臨時增加時段 | 短期缺口可建議加一條有起訖日的「非常時期」規則。Ryan 的驗證只收一條永久規則，時段至少一格、半小時對齊且不可重疊。`src/shortfall.ts` 的 `addTime`、`syllabus_extracting/user_state.py:33–69` | PWA 副本沿用單一規則驗證，初始化只在帳號不存在時新增。`syllabus_extracting/user_state.py:39–69,102–116`、`syllabus_extracting/storage.py` 的 `insert_user_if_missing` | 直接儲存第二條規則會被拒絕。 | v1 可先讓人改原規則或接受待排。要提供限期選項，先約定資料格式，再接儲存操作。 | Ryan、PWA、排程器 |
| 每科偏好與寫入 | `familiarity/difficulty` 為 1–5 整數，`target_grade` 為 0–100 整數。首次存課可傳 `study_preferences`，省略預設 2、4、85。再次覆核保留學習狀態。`syllabus_extracting/user_state.py`、`syllabus_extracting/personal_course.py` 的 `save_course` | 熟悉度三種文字、難度四種，`targetScore` 是字串，輸入框限 60–100。覆核只送帳號、學期、序號、課程和 `re_review`。`frontend/dist/app.js:553–559,786–794`、`frontend/dist/syllabus-integration.js:41–55` | 首次寫入 DB 的偏好可能與畫面不同。重存課程也不會套用新偏好。 | 決定文字對照值及成績範圍。首次寫入傳 `study_preferences`，後續改走偏好端點並讀回。 | PWA、Ryan、排程器 |
| 全域預設與後續修改 | 依「單次分鐘／每日上限分鐘／考前天數／休息分鐘」，測試資料為 **50／180／7／10**，Ryan 新帳號為 **50／180／3／10**。引擎讀生效規則。`test/data/3_user_state.json:47–50`、`syllabus_extracting/user_state.py:8–10`、`src/availability.ts:75–103` | 畫面預設 **45／120／7**，休息沿用 Python 的 **10**。僅開帳號時把前三項轉數字送出，之後存設定會更新前端並執行 mock。`frontend/dist/app.js:562–569,800–805,854–865`、`frontend/dist/syllabus-integration.js:41–55` | 畫面與 DB 的每日上限可能不同，mock 也未套用正式分段的休息限制。 | 先讀回現有規則填表，統一新帳號預設，成功存入後才要求規劃。 | Ryan、PWA、排程器 |
| 移除選課與規劃範圍 | 初次規劃按 `active`、日期、`scope.course_keys` 選課。空清單表示所有符合條件的課。扣上課時間時會看所有已啟用且已載入的課。`src/planner.ts:207–219`、`src/availability.ts:75–93` | `removeSection` 清掉本機課表格子，`saveSyllabusReview` 另把覆核課存進 Python。`frontend/dist/app.js` | 只從畫面移除，DB 仍可將該科納入讀書或上課時間。 | 區分退選與「本次不排讀書」。前者同步 `active`，後者明傳課程鍵，也要定義未選任何課的行為。 | PWA、排程器、Ryan |

### 計畫與回饋

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 產生計畫 | `POST /api/plans` 收 `user_id` 與 `scope`（`from/to/course_keys`）。Gemini 列重點、拆任務，程式計算分鐘並排時段。完整計畫與 `needs_decision` 都回 HTTP 200。`src/server.ts:96–139`、`src/planner.ts` | `window.NCUAnalysisEngine` 的 provider 是 `mock`，按本週空堂、偏好與固定模板排任務。`POST /api/v1/plans/analyze` 只出現在 FastAPI 替換範例。`frontend/dist/analysis-engine.js:45–141`、`frontend/ANALYSIS_ENGINE.md`、`syllabus_extracting/web.py` | 兩版後端都沒有範例路由。儲存設定和最後確認日期都會呼叫 mock，直接替換可能重複產生計畫（推測）。`frontend/dist/app.js` 的 `saveStudySettings/finishSetup` | 選定一次正式送出時機，傳選定日期與課程鍵。產生期間顯示 `/api/planning-progress` 的進度，分別處理兩種結果。 | PWA、排程器 |
| 規劃日期、學期與課程補充 | `scope.to` 最晚為 `scope.from` 加 365 天，依日期挑與範圍重疊的個人課程。正式輸入來自 DB 的覆核資料。`src/planner.ts:207–219`、`src/syllabus-source.ts` | 選課學期固定為 `1151`。`planRangeDetails` 檢查起訖順序，未設範圍上限。筆記與圖片另存在 `courseSupplements`，`analysisInput` 沒有帶這些欄位。`frontend/dist/app.js:70,101–113,814–833,1958,2175` | 畫面可接受伺服器會拒絕的長區間。課程補充也不會自動成為 Gemini 的輸入。 | 對齊日期上限與要開放的學期，標明哪些內容會用於規劃，確認 v1 是否只採用個人覆核課綱。 | PWA、Ryan、排程器 |
| 任務與時段 | `task_id/block_id/course_key` 是字串，一項任務對應零至多個 `schedule_blocks`，各段有日期、起訖及狀態。`src/planner.ts`、`src/scheduler.ts`、`src/feedback.ts:23–34` | 數字任務 `id` 搭配 `courseId`，每項內嵌一組 `day/time/duration` 與 `done/status`。按鈕會呼叫 `Number(actionButton.dataset.id)`。`frontend/dist/analysis-engine.js:79–104`、`frontend/dist/app.js:1891` | 轉數字會遺失正式識別碼，單一時間欄會漏段，把每段當任務又會重複計數。 | 保留原始字串。清單按任務計數，行事曆逐段繪製，逐段回報傳 `block_id`。 | PWA |
| 儲存與版本 | `.planning-checkpoints.sqlite` 存批次、草稿、計畫與階段。學習狀態另寫課綱 DB。調整版以 `supersedes` 串接。`src/checkpoints.ts`、`src/plan-history.ts`、`src/server.ts:249–259,277–293` | 計畫、任務、進度與回顧隨 `state` 存於 `ncu-study-planner-prototype-v4`，覆核課程另有 Python DB。`frontend/dist/app.js:1,267–298,836–851`、`frontend/dist/syllabus-integration.js:41–55` | （推測）重開畫面或切換帳號時可能顯示舊快照。 | 以 `GET /api/plans/latest?user_id=…` 恢復可操作版本，歷史用 `plan_id` 載入。本機偏好與正式計畫分開保存。 | PWA、排程器 |
| 完成、部分進度與重排 | `POST /api/tasks/{task_id}/completions` 收實際分鐘、數字難度、理解度與可選的時段，更新速度與掌握度，必要時新增待排複習。另呼叫 `latest/adjust` 才排新版。`src/feedback.ts:53–115`、`src/feedback-routes.ts:120–146` | 完成表單收分鐘與文字難度。開始、完成、百分比與取消完成都改本機任務，「套用重排」會改到隔天 10:00–11:00。`frontend/dist/app.js:1439,2008–2063` | 正式引擎收不到樣本。現有 API 無法儲存百分比或撤銷完成。 | 補收理解度、對照難度，接逐段或整項回報。顯示 `reschedule.reasons` 讓人決定是否重排，部分進度與撤銷另跟 Bmy-hi 議定。 | PWA、Bmy-hi、排程器 |
| 時間不足、資料不足、漏做 | viewer 顯示 `data_warnings`、缺口決策、待排原因與漏做檢查，逾期任務可跳過或延後期限。`viewer/index.html:32–73`、`viewer/app.js` 的 `renderDecision/missedControls`、`src/server.ts:140–185,193–237` | mock 回 `warnings/reasons/courseInsights/tasks`，進度與重排視窗走本機流程。`frontend/dist/analysis-engine.js:105–135`、`frontend/dist/app.js:1099–1123,2038–2067` | 缺口草稿還沒有時段。資料警告能指出哪一科或哪個評量被略過，與逾期未完成是不同事件。 | 顯示兩類資料警告及整體、短期缺口，透過 `POST /api/plans/drafts/{draft_id}/decision` 重排或接受待排。保留 `pending_reason` 與逾期任務的 skip／extend 操作。 | PWA、排程器 |
| 今天行程與理由 | 有實際時段、上課時間、任務理由、評量分配及批次摘要。viewer 按日期合併上課與讀書時段。`src/planning-input-view.ts`、`src/planner.ts` 的 `finalizePlan`、`viewer/weekly-calendar.js:19–43` | 今日 08:00–24:00 畫面加入自訂生活行程、午晚餐與彈性時間，另有示範理由與進度百分比。`frontend/dist/app.js:1101,1134–1164,1192,2025–2035`、`frontend/dist/analysis-engine.js` | 餐休與示範理由沒有對應的正式任務。自訂行程未寫進 Ryan 的排程輸入。 | 標示畫面補上的行程，正式理由用 `task.reason`、`notes`、`schedule.summary`。約定生活行程如何扣容量。 | PWA、排程器、Ryan |

<a id="pwa-python"></a>

### 部署與快取

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| Python 副本與課綱 API | `/api/v1/courses/search` 依關鍵字查課，`/api/v1/user-state` 存設定。`syllabus_extracting/web.py:33–85` | 另有 `GET /api/v1/courses/catalog`（學期）、`GET /api/v1/courses/by-slot`（學期、星期、節次）及 `PUT /api/v1/planner-user-state`（`user_id`、`settings`）。`syllabus_extracting/web.py:65–75,96–111`、`frontend/dist/syllabus-integration.js` | 原型選課與首次設定直接接發行版會遇到 404。 | 指定一份正式 Python 後端，選定要納入的端點，在同一服務驗收選課、覆核與初設。 | Ryan、PWA |
| 課目錄、擷取與 DB 路徑 | 四張 2.0 表、Python DB 路徑固定，節次到 D。`syllabus_extracting/storage.py:9–43`、`syllabus_extracting/extract.py` | 多了 `semester_catalogs(semester,fetched_at,data_json)`、記憶體與 SQLite 的 30 分鐘目錄快取、`NCU_SYLLABUS_DB` 路徑覆寫、E/F 節次、跨週範圍與 Groq 413 處理。`syllabus_extracting/storage.py`、`syllabus_extracting/personal_course.py` 的 `semester_catalog`、`syllabus_extracting/extract.py` | （推測）啟動不同副本，可能讀到不同 DB 或得到不同的課綱分析。 | 逐項移植需要的功能及其測試，Python 與 Node 的 `SYLLABUS_DB_PATH` 要指向同一個檔案。 | Ryan、PWA、排程器 |
| 前端與本機來源 | Node 在 `127.0.0.1:3000/` 提供 viewer，可用 `PORT` 改埠，會檢查 Host、Origin。Ryan 在 `127.0.0.1:8765/` 提供覆核頁。`src/server.ts:23–35,79–95,294–296`、`syllabus_extracting/web.py:23–33,93` | 修改版 Python 預設在 8765 的 `/planner/` 提供 `frontend/dist/`，`/planner` 會轉址，`NCU_PLANNER_PORT` 可改埠。本機課綱功能另檢查主機與路徑。`syllabus_extracting/web.py:44–62,128–131`、`frontend/dist/syllabus-integration.js:2` | 不同埠是不同來源，從 8765 直接跨來源送瀏覽器 JSON 請求到 3000 會被擋。 | 選定單一瀏覽器入口，讓 `/api/v1/` 與排程 API 分流。代理轉送要符合 Node 的 Host／Origin 檢查。 | 排程器、PWA、Ryan |
| Service Worker | 只處理同源白名單 GET，網路失敗才讀靜態快取，只清 `course-scheduler-shell-` 前綴的舊版。`viewer/sw.js:1–15` | 預存靜態資產。啟用時刪同源除自己以外的快取。GET 只排除 `/api/v1/`，其他請求優先走網路並寫快取，離線找不到時退回 `index.html`。`frontend/dist/sw.js:1–23` | （推測）同源即使不同 scope，仍可能刪掉 viewer 快取。`/api/plans/latest` 在離線時可能回舊個資或 HTML。 | 只清自己的版本前綴，只快取列出的靜態資產，排除整個 `/api/`。測一次離線查計畫與兩版快取共存後的升級。 | PWA、排程器 |

**合併時要看的檔案。** `syllabus_extracting/` 內兩版不同的檔案是 `README.md`、`extract.py`、`personal_course.py`、`storage.py`、`user_state.py`、`web.py`、`test_personal_course.py`、`test_user_state.py`、`test_weekly_schedule.py`。`review.html` 相同。只有發行版有 `todo_list` 與 `agents/無標題-2026-11-22-1439.excalidraw`。`doc_template/1_syllabus_analysis.jsonc` 與 `doc_template/2_course.jsonc` 在發行版的每週進度註解允許預習、補讀，PWA 副本則寫何時教完才開始讀。其餘 JSONC 相同，設計圖 PNG 僅在發行版。正式排程以 `src/planner.ts:269` 與 `src/scheduler.ts` 的 `place` 為準。

### PWA 優先順序（建議）

1. 確定正式 Python、同一個 DB 與瀏覽器來源，共用帳號及覆核課程鍵。先修正 Service Worker 的 API 排除與快取清理範圍。
2. 補齊課程日期、每週意願、每科偏好與全域設定，決定限期規則上線前能提供哪些選項。
3. 接正式產生計畫，分別呈現已排計畫與缺口草稿，以字串 ID 繪製多段任務，顯示資料警告與待排原因。
4. 接完成回報、漏做、跳過／延期與版本恢復，再核對今日行程與回顧統計。

## 二、與 Ryan（課綱模組，syllabus_extracting/）

對照排程器 `release/v1@2c0ece3` 與 Ryan 的 `origin/feat/syllabus-extracting@53bcfd2`。以下 Python 路徑指 Ryan 已併入的版本，PWA 副本另標 `6b6ca43`。本節要確認兩個程序共用同一份資料時，誰建立資料、誰能更新哪些欄位，以及什麼條件下可以拿去排課。

### 資料來源與寫入責任

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 正式來源與 SQL 契約 | 設定 `SYLLABUS_DB_PATH` 時，Node 以唯讀連線直接查 Ryan 的 SQLite。按 `users.user_id` 和 `(user_id, course_key)` LEFT JOIN `courses`、`user_course_states`，解析三表的 `data_json`。未設時依序用舊版 `PLANNING_DB_PATH` 或測試檔。`src/server.ts:277–287`、`src/syllabus-source.ts` 的 `syllabusDbPlanningSource` | `storage.py` 建立這三表及 `syllabus_analyses`。`courses` 存覆核後的個人課程，`user_course_states` 存個人偏好與學習狀態，另有實體 `updated_at` 欄。HTTP 提供查課、覆核、設定。`syllabus_extracting/storage.py:19–43`、`syllabus_extracting/personal_course.py`、`syllabus_extracting/web.py:33–85` | 排程讀取不經 HTTP，也不以公用分析表取代個人課程。即使 HTTP 相容，改表名、鍵或 JSON 仍會直接影響讀寫。 | 確認 2.0 個人課程與這個 SQLite 檔是正式來源，把三個表名、鍵、`data_json` 格式與狀態列的 `updated_at` 列為共同契約。 | Ryan、排程器 |
| 學習狀態的寫回權限 | `updateUserCourse` 更新 `speed`、`chapter_mastery`、`updated_at`。`learningStateStore` 寫回整份 `user_course_states.data_json`，同步更新 SQL 的 `updated_at`。`ATTACH DATABASE … AS learning` 讓完成紀錄與狀態在同一連線的 `BEGIN IMMEDIATE` 內提交。`src/feedback.ts:137–159`、`src/feedback-routes.ts:58–80,100–112,120–146`、`src/server.ts:288–293` | 首次存課建立速度 1.0、零樣本、空掌握度。再次覆核已存課會保留狀態。`PUT /api/v1/user-state` 比對前版，只允許改熟悉度、難度、目標與更新時間，禁止從這裡改速度與掌握度。`syllabus_extracting/personal_course.py` 的 `save_course`、`syllabus_extracting/user_state.py:80–99,113–120`、`syllabus_extracting/web.py:73–76` | Node 必須能寫正式 DB 才能保存完成回報。兩邊都寫同一列，欄位責任不能只靠 HTTP 驗證。 | 請 Ryan 確認初建後由回饋模組維護速度、掌握度，覆核、偏好儲存與遷移均保留兩欄。共同定義有變動才更新時間戳，選定偏好的寫入入口。 | Ryan、Bmy-hi、排程器 |
| 兩程序同時儲存 | 讀取及 checkpoints 連線都設 `PRAGMA busy_timeout = 5000`（5 秒）。回報在交易內重讀再寫。`src/server.ts:277–293`、`src/feedback-routes.ts:100–112,188–199` | `sqlite3.connect(..., timeout=10)` 且 `PRAGMA busy_timeout = 10000`（10 秒）。`save_state` 先讀、驗證，再由另一個連線的 `put_user_state` 將表單中每門課的整份 JSON 更新。覆核頁送的是整份 `userState`。`syllabus_extracting/storage.py:13–18,71–91`、`syllabus_extracting/user_state.py:80–99`、`syllabus_extracting/review.html:28` | 若回報早於驗證，舊值比對會失敗。若回報在驗證後、Python 寫入前提交，舊 JSON 可能蓋掉新樣本。等鎖時間無法解決這個先讀後寫的空窗。（推測）本機單人較少撞到，沒有發生率量測。 | 在同一寫入交易中重讀、只合併可編輯欄位，或用版本條件更新、衝突時重讀。以「回報一段＋儲存偏好」交錯驗收兩邊的值都保留。 | Ryan、排程器、Bmy-hi |

### 哪些課與時段能排

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 永久與「非常時期」時段 | 短期缺口建議附起訖日的 `availability_rule`，必要時另列每天需加的分鐘。每一天取符合範圍且起日最晚的一條。起日相同時後加的優先。建議本身不會存設定。`src/shortfall.ts:28–36,71–77`、`src/availability.ts:34–41,75–84` | `validate_state` 只允許一條 `valid_from/valid_to` 都為 `null` 的永久規則，至少一格，週一至週日、30 分鐘對齊、不可重疊，`24:00` 只能作結束時間。既有覆核頁讀寫 `availability[0]`。`syllabus_extracting/user_state.py:33–69`、`syllabus_extracting/review.html:22,28` | 附加建議的第二條規則，現在會驗證失敗。把永久規則改成限期也會失敗。 | 保留索引 0 的永久規則，允許後續規則各有合法起訖日，套用相同格線及上限驗證。需要加時時由本人選實際時段。此處只議資料契約，舊頁存第一條時須保留其餘規則，不需改版面。 | Ryan、排程器 |
| ICS 來源與忙碌事件 | `availableDays` 會扣除 `treat_as: busy` 來源的定時與全天事件，但正式 2.0 載入固定回 `calendar_events: []`。舊版 SQLite 讀取器才會查事件表。`src/availability.ts:44–73`、`src/syllabus-source.ts`、`src/data.ts:186–191` | 模板規劃 `calendar_sources` 可含 ICS 訂閱或檔案，匯入的事件另存 `calendar_events`。新帳號來源為空，正式 DB 四表沒有事件表，課綱服務沒有匯入或同步路由。`doc_template/3_user_state.jsonc:8–19,62–68`、`syllabus_extracting/user_state.py:23–30`、`syllabus_extracting/storage.py:19–43`、`syllabus_extracting/web.py` | 現有正式流程沒有元件把行事曆轉為排程輸入。即使已有來源設定，也不會扣除那些忙碌時間。 | 決定 v1 是否支援匯入。若納入，指定 ICS 匯入／同步、事件表與 Node 讀取各自的負責人，以一個定時事件及一個全天事件驗收。 | Ryan、排程器、PWA |
| 整科略過與單項排除 | `readyCourse` 把缺任一起訖日、個人學習設定、可用評分類別，或沒有任何教材章節、週主題／章節及有日期評量的課列入 `skipped_courses`。缺日期的評量單獨列 `excluded_assessments`，其餘資料可用時仍排該科。初次規劃只選已啟用且與範圍重疊的課。`src/syllabus-source.ts:49–74`、`src/planner.ts:207–219` | 擷取結果的課程起訖最初都是 `None`。覆核可填日期，但 `validate_course` 接受空值及未定日期的評量。`syllabus_extracting/extract.py:417–428`、`syllabus_extracting/personal_course.py` 的 `validate_course`、`syllabus_extracting/review.html:37–42` | 成功存課不保證可規劃。整科略過後，其上課時段也不在 `availableDays` 扣除的課表裡。`src/syllabus-source.ts`、`src/availability.ts:85–93` | 確認「草稿可存」與「可交付排程」的條件。是否在覆核完成時必填起訖日？能否獨立保留已知上課時段？讓前端分開呈現兩類警告。 | Ryan、排程器、PWA |
| 配分與週次如何推算 | 評分類別必須齊全且合計 100%（誤差須小於 `1e-8`）。只有**個別評量**的空配分可從唯一匹配類別的剩餘比例均分，含無日期的同類評量。有日期的項目仍無法分配則整科略過。缺 `date_range` 時由開課當週週一推該週一至日，有日期但缺評量週次也會推算。只改記憶體副本。`src/syllabus-source.ts:19–89`、`src/data.ts:125–145` | `validate_course` 接受空配分與空週日期範圍。只有類別配分全有值才檢查合計，容許誤差到 0.01。`syllabus_extracting/personal_course.py` | Python 接受的資料可能在 Node 被略過。未定日期的評量仍占自己的配分，排程器不把那部分轉給其他評量。 | 對齊總和容差及類別名稱。覆核結果保留未知值，約定哪些可推算、哪些必須回去補，並用一個含未定日期評量的例子驗收。 | Ryan、排程器 |
| 補日期後的驗證 | 若已有 `date.week`，Node 會核對是否與開課日期及評量日期相符，且要求評量在課程期間內。違反時會中止載入。`src/syllabus-source.ts:81–85`、`src/data.ts:132–141` | 覆核可改開課日、評量日期。`validate_course` 檢查評量日期格式與章節引用，沒有核對週次或是否落在課程期間。`syllabus_extracting/review.html:37,42`、`syllabus_extracting/personal_course.py` | 改了日期但沿用舊週次，可能讓已儲存的帳號資料整批讀取失敗，無法只靠 `skipped_courses` 提醒。 | 覆核時重算週次或清空交給 Node 推算，存檔前驗證日期範圍。一起決定不一致資料應擋存檔或只略過該科。 | Ryan、排程器 |
| 分析可信度與重新覆核 | 正式讀取保留 `source`、`status/evidence`。`readyCourse` 與 `validate` 依值、日期和引用判斷，沒有依可信度排除或改權重的規則。`src/syllabus-source.ts`、`src/data.ts:121–155` | 擷取區分 `confirmed/estimated`。覆核調整的配分、日期、範圍或週進度可標 `user_supplied`。`analysis_outdated` 比對分析 ID 與來源雜湊。`syllabus_extracting/extract.py:210–238`、`syllabus_extracting/personal_course.py` | 同一項推估日期與覆核日期，只要值相同，就會通過相同的就緒檢查。重新覆核若換掉章節 ID，既有掌握度引用可能使整次輸入驗證失敗。 | 決定可信度要只顯示、提醒，或影響排程。保留穩定的章節／評量 ID，改動時定義學習狀態遷移與通知排程器的時機。 | Ryan、排程器、Bmy-hi |

### 資料格式版本與後續合併

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 2.0 後續變更 | `supportedVersion` 明列 `1.5`、`2.0`。讀取器比對列鍵、使用者及版本，再驗證日期、配分、章節引用等。跨模組測試使用 Python 的建表定義。`src/data.ts:100–157`、`src/syllabus-source.ts`、`test/syllabus-source.test.ts:18–25` | 擷取、個人課程與 `validate_state` 明定 `2.0`，建表欄位在 `storage.py`。`syllabus_extracting/extract.py:24`、`syllabus_extracting/personal_course.py`、`syllabus_extracting/user_state.py:39–49` | 改一個必要鍵、型別、日期語意或資料表，就可能讓舊 DB 無法讀取或回寫。 | 相容的選填欄位先通知並以舊資料測試。改名、刪欄、改型別或語意時升版，連同遷移、Node 讀寫相容期與雙方測試一起審查。 | Ryan、排程器 |
| 正式 Python 副本與 DB 路徑 | Node 用 `SYLLABUS_DB_PATH` 指向共用檔，計畫另存 checkpoints。已整合的 Python 與 Ryan 尖端的 `storage.py` 相同。`src/server.ts:277–293`、`syllabus_extracting/storage.py:9` | Ryan 固定用模組內 `data/course_scheduler.sqlite3`。PWA `6b6ca43` 的同名檔可用 `NCU_SYLLABUS_DB` 覆寫，另有目錄快取表、端點與不同的分班鍵。`syllabus_extracting/storage.py`、`syllabus_extracting/web.py`、`syllabus_extracting/extract.py`（兩版） | 啟動哪份 Python 會改變可用端點與產生的鍵。兩程序路徑不同會讀寫不同檔案。 | 指定 Ryan 維護的正式副本與唯一解析出的 DB 路徑，從 PWA 移入必要功能及測試。詳細差異見[第一節的 Python 副本與部署](#pwa-python)。 | Ryan、PWA、排程器 |
| 合併留下的檔案與更新節奏 | `7e03649` 對排程器父提交把 `doc/` 模板移入 `doc_template/`，並排除 Ryan 的四個 `.pyc`。發行版未追蹤 `.pyc`，`.gitignore:6` 忽略 Python 位元組碼快取。新 `doc/` 存團隊文件。`README.md` 的文件索引 | `53bcfd2` 的 `syllabus_extracting/__pycache__/` 仍追蹤 extract、gui、personal_course、user_state 的四個 CPython 3.13 快取。此尖端已整合，本次參照沒有待併的新提交。可查 `git show -m --name-status 7e03649`。 | 後續兩邊若同時改模板或後端，整個目錄覆蓋容易帶回快取或蓋掉團隊文件（推測）。 | Ryan 後續各批變更先列 schema／端點差異，約定由誰、何時開往發行版的 PR。保留目錄分工、排除產物，以同一 DB 跑讀寫測試後再併。 | Ryan、排程器 |

### Ryan 優先順序（建議）

1. 先定正式 Python、2.0 SQLite 路徑與三表契約。確認完成回報及偏好各自的寫入權限，決定如何防止交錯儲存遺失樣本。
2. 定覆核完成條件、日期、配分、可信度及 ID 的規則。拿一門可排課與一門缺資料的課核對結果。
3. 決定限期時段資料格式與 ICS 匯入是否在 v1 交付，為每項選定寫入與讀取的負責人。
4. 定升版與重併節奏，連同 PWA 必要差異、舊 DB 相容性和兩套測試一起審查。

## 三、與 Bmy-hi（動態調整）

核對範圍是 `release/v1@2c0ece3` 的 `src/feedback.ts`、`src/feedback-routes.ts`、`test/feedback.test.ts` 及其排程呼叫端。舊版對照 `origin/feat/dynamic-adjustment@786fd41`，測試整合版 `origin/feat/dynamic-adjustment-integration@a34d503` 已經由 `feat/adjusted-plan@312aab8` 併入。下列「對方的現況」會註明是舊分支，或是發行版保留的回饋規則。

### 回報如何影響下一版計畫

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 首次掌握度與雙重補償 | 估時用章節掌握度，缺紀錄時回退到整科熟悉度。依交接實測紀錄，Ch12 原用熟悉度 4，首次理解度 2，加上速度係數 1.0 → 1.3，任務 **85 → 145 分鐘（+73%）**。`src/estimate.ts`、`src/adjust.ts:45–57`、`HANDOVER.md` 第 6 節 | `updateUserCourse` 有舊值才取新舊平均，首次直接取本次分數。理解度 ≤ 2 或勾選複習還會為被標記章節新增待排 `auto_review`，每個父任務最多一項。`src/feedback.ts:147–169`、`src/feedback-routes.ts:132–145`、`test/feedback.test.ts:84–102` | 同一筆低分既拉長後續任務，又增加獨立複習。上述分鐘數是交接紀錄的一次結果，尚無多次量測。 | **已記錄，暫未修改。** 討論首次改用整科熟悉度與本次分數的平均（例中為 3），以及是否仍依原始低分加複習。比較調整後的總需求，含複習分鐘。 | Bmy-hi、排程器 |
| 完成重送與冪等性 | 完成端點在同一交易寫 `saved_plans` 與學習狀態，但沒有報告識別碼。`src/feedback-routes.ts:120–146,188–193` | `applyCompletion` 會拒絕 `done/skipped/superseded` 任務。對仍有其他未完成時段或待排分鐘的任務，已完成的 `block_id` 仍可再報。每次追加 `completions` 並更新速度及掌握度。`src/feedback.ts:95–115,137–159` | （推測）網路重試同一分段會多算樣本、再更新掌握度。任務已因整項或最後一段回報成為 `done` 時，重送則報錯。自動複習則會依父任務去重。 | 決定是否讓用戶端產生穩定的 `report_id`，同一 ID 重送回傳原結果。區分重試與刻意更正，以多段任務驗收。 | Bmy-hi、排程器、PWA |
| 部分進度與撤銷 | 重排依已完成／未完成時段長度及待排分鐘推算剩餘比例。PWA `6b6ca43` 另支援輸入百分比、取消完成。`src/adjust.ts:59–72`、`frontend/dist/app.js:2024–2036`（PWA） | 傳 `block_id` 表示整段完成，全部段落完成且無待排分鐘才算完成任務。省略它就是整項完成。沒有任意百分比或撤銷完成的路由。`src/feedback.ts:95–115`、`src/feedback-routes.ts:185–201`、`test/feedback.test.ts:68–82` | 50% 無法對應到某一段內的已讀分鐘。只在畫面復原勾選，DB 的樣本與複習仍會保留。 | v1 可只提交確實完成的段落。若需中途回報或撤銷，先定義剩餘量、速度樣本、掌握度與衍生複習的更正規則。 | Bmy-hi、PWA、排程器 |
| 自動複習期限 | 呼叫 `reviewDeadline` 時傳入的是 `plan.schedule.scope.to` 作為上限，可能與單科結束日不同。`src/feedback-routes.ts:136–140` | `reviewDeadline` 沿用仍在未來的父任務期限。若期限是今天或更早，改用今天加七天，兩者均受傳入上限限制。`src/feedback.ts:200–205` | 父任務明天到期，複習也只到明天（若規劃期更早結束還會縮短）。過了父期限反而可能有一週。 | 決定是否給最短複習窗口，以及遇到考試日、單科結束日與計畫末日何者優先。以父期限為今天、明天各驗收一次。 | Bmy-hi、排程器 |

### 請複核的整合改動與呼叫端

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 逐段估時、速度基準與第一筆樣本 | `estimated_minutes` 取該段排定長度，整項回報才取整項估時。另存任務估時採用的 `speed_factor`。觀察值 = 當時係數 × 實際／預估比值（限 0.4–2.5），從第一筆起做 70% 舊值、30% 觀察值的指數移動平均（EMA），同時更新預設與任務類型速度。`src/feedback.ts:71–85,125–145` | 舊 `786fd41` 的 `src/feedback.ts`（`parseCompletion/nextSpeed`）取整項估時、用目前速度當基準，零樣本直接採用觀察值。整合後的驗證見 `test/feedback.test.ts:40–82`、`test/adjust.test.ts:92–125`。 | 同一份分段回報會得到不同速度與重排理由，影響後續分鐘數。 | 請 Bmy-hi 複核分母、快照、第一次及後續樣本的公式，並確認對舊回報缺 `speed_factor` 時的回退值。 | Bmy-hi、排程器 |
| 重排入口與漏做判定的整合 | 回饋有重排需求時附 `reschedule.endpoint = /api/plans/latest/adjust`。`generateAdjustedPlan` 一開始就呼叫 `markMissed`，再保留已完成與符合條件的鎖定時段，沿用剩餘任務，不呼叫 Gemini。`src/feedback-routes.ts:114–119`、`src/server.ts:169–185`、`src/adjust.ts:16–37` | Bmy-hi 的整合分支把 `test/feedback.test.ts` 改為走正式 adjust 流程。發行版測試涵蓋完成、鎖定、漏做與新版計畫。`test/feedback.test.ts:190–286`、`test/adjust.test.ts:230–244` | 用戶端可從回報直接調整，不必先掃漏做。若送到初次產生端點，會建立另一份新計畫。 | 請 Bmy-hi 以「回報 → adjust → latest」複核端點、版本鏈及保留狀態，確認缺口仍交由使用者決定。 | Bmy-hi、排程器 |
| 學習狀態儲存與交易 | 整合後用 `LearningStateStore` 分開舊 `user_courses.data` 與正式 `user_course_states.data_json`。啟動時將 Ryan 的 DB `ATTACH` 到 checkpoints 連線，計畫、速度、掌握度與時間戳一起提交或回滾。`src/feedback-routes.ts:51–82,100–112,132–145`、`src/server.ts:277–293` | 舊 `786fd41` 的 `src/feedback-routes.ts` 直接操作規劃 DB。發行版 `test/feedback.test.ts` 保留回報流程，`test/syllabus-source.test.ts:151–190` 檢查正式資料列、時間戳及使用者隔離。 | 完成動作現在也寫 Ryan 的檔案。測試資料檔模式沒有可寫的學習狀態。 | 請 Bmy-hi 與 Ryan 一起複核交易邊界、兩種資料布局及失敗回滾。Ryan 的偏好存檔也要保住最新樣本。 | Bmy-hi、Ryan、排程器 |
| 舊分支與舊呼叫端 | 發行版使用 `src/adjust.ts` 與 `POST /api/plans/latest/adjust`，回完整計畫或缺口草稿。viewer 及整合測試都走新端點。`src/server.ts:140–185`、`viewer/app.js:368–383`、`test/feedback.test.ts:225–286` | 舊 `origin/feat/dynamic-adjustment` 的 `src/reschedule.ts:71–93` 有 `reschedulePlan` 與 `nothing_to_reschedule`，`src/feedback-routes.ts` 掛 `POST /api/plans/latest/reschedule`，舊 `test/feedback.test.ts` 會呼叫它。本機同名分支與遠端已分叉。`HANDOVER.md` 第 3 節 | 舊路由與回應格式已被取代。發行版程式找不到舊端點的呼叫，倉庫外的使用者無法從這裡查證。 | 由 Bmy-hi 盤點外部呼叫端並通知遷移，確認本機獨有提交後再同意封存或刪除舊分支。整合測試已併入，請勿重併舊實作。 | Bmy-hi、排程器、PWA |
| 課程更新與目標成績變更 | `latest/adjust` 只重估／安置既有任務。改目標要讓內容與工作量重新依目標產生，目前須走 `POST /api/plans` 呼叫 Gemini。`src/adjust.ts:35–57,91–95`、`src/planner.ts:265–272`、`HANDOVER.md` 第 5.4、6 節 | `afterCourseUpdate` 比對評量增刪、日期、範圍，只有測試呼叫。偏好 PUT 改 `target_grade` 時 `afterUserAdjust` 仍回 `user_adjust` 與 adjust 入口。Ryan 的 `save_course` 沒有觸發排程通知。`src/feedback.ts:258–283`、`src/feedback-routes.ts:163–182`、`test/feedback.test.ts:104–118`、`syllabus_extracting/personal_course.py` | 課程覆核後舊任務可能沿用先前期限。收到目標變更提示也不會自動重拆任務。完整重產會換一套任務與完成狀態。 | 指定覆核成功後誰通知、誰判斷是調整時段或重產內容、誰提示使用者。另議只重產受影響課程及保留既有回報。 | Bmy-hi、Ryan、排程器、PWA |
| 停修後的既有任務 | 初次規劃只選 `active` 的課，adjust 讀入各科狀態並沿用未完成任務，沒有按 `active` 排除。扣上課時間則只看啟用課程。`src/planner.ts:211–217`、`src/adjust.ts:25–48`、`src/availability.ts:85–93` | 偏好端點接受 `active`，`afterUserAdjust` 會把它的變動列為重排理由。`src/feedback-routes.ts:163–182`、`src/feedback.ts:258–267` | 停修後照回應呼叫 adjust，舊任務仍可進入待排需求。 | 決定停修時如何處理未完成任務與鎖定時段、如何保存歷史回報，並和 PWA 的移除選課操作對齊。 | Bmy-hi、排程器、PWA |
| 漏做檢查是否保留 | adjust 會自行標漏做。viewer 的「檢查漏做」另外以 `POST /api/plans/latest/missed` 查詢及寫回，之後才讓人選是否重排。`src/adjust.ts:25`、`viewer/app.js:96–125` | `markMissed` 檢查已結束的 planned 段，`missed` 路由回新標記的段、任務與重排理由。目前靠用戶端發請求，沒有背景掃描。`src/feedback.ts:211–233`、`src/feedback-routes.ts:148–160,193–195` | 若只要重排，可以直接 adjust。若要先提醒並保留目前版本，missed 仍有獨立用途。 | 決定 v1 是否要「只檢查、不立即重排」。保留時約定何時由 PWA 呼叫。移除前要一併調整 viewer 與測試。 | Bmy-hi、PWA、排程器 |

### Bmy-hi 優先順序（建議）

1. 複核逐段估時、速度快照、首筆 EMA 及共用 DB 交易，先定重送去重與部分完成的語意。
2. 用交接的 Ch12 案例決定首次掌握度、額外複習及最短窗口。定案前保留原行為。
3. 對齊 adjust、missed、課綱更新與目標變更的呼叫時機及負責人，再清點舊端點的使用者，決定舊分支退場時間。

## 四、需要全員一起決定

發行對象、部署入口與合併時機需要四方採同一個決定。以下以 `release/v1@2c0ece3` 為準，PWA 欄位依據為 `6b6ca43`。

| 項目 | 我們（排程器）的現況 | 對方的現況 | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 單一使用者身分 | viewer 預填 `u_0001`，計畫與回報都按 `user_id` 查。`viewer/index.html:18`、`src/plan-history.ts`、`src/feedback-routes.ts` | Ryan 頁預填 `demo_user`，PWA 本機自行建立 `planner-UUID`。`syllabus_extracting/review.html:3`、`frontend/dist/syllabus-integration.js:2–30`（PWA） | 同一人用預設值跑三個入口，讀不到同一份資料。 | 確認帳號由誰建立、如何選回既有帳號，驗收從選課到完成回報全程使用同一 ID 與覆核後的課程鍵。 | 全員 |
| 一份正式 Python 與同一個課綱 DB | Node 直接讀正式 SQLite 並寫回 `user_course_states`。`src/server.ts:277–293`、`src/syllabus-source.ts` | Ryan 與 PWA 副本的 `syllabus_extracting/web.py`、`storage.py`、`extract.py` 在端點、檔案路徑與分班識別上有差異。 | Python 版本會決定可用端點與個人課程鍵。 | 指定唯一維護位置、合併 PWA 擴充的負責人與路徑設定，從同一檔驗收選課、產生、回報、讀回。 | 全員 |
| 單一本機來源與埠號 | Node 預設 `127.0.0.1:3000` 且檢查 Host／Origin。`src/server.ts:79–85,294–296` | Ryan 在 8765 提供覆核。PWA 副本預設也用 8765，在 `/planner/` 提供前端。`syllabus_extracting/web.py`（兩版）、`frontend/dist/syllabus-integration.js:2`（PWA） | 同時啟動兩份預設 Python 會爭用埠號。瀏覽器跨埠呼叫也不符 Node 的同源限制。 | 定使用者開啟的唯一網址、內部兩個服務的埠號、API 路由與 Service Worker 範圍。 | 全員 |
| v1 發行範圍 | Node 綁 loopback，以請求中的 ID 選資料。交接紀錄已用測試課綱 DB 搭配真實 Gemini 跑通回報重排。`src/server.ts:79–85,249–265,294–296`、`HANDOVER.md` 第 6 節 | Ryan 覆核頁說明沒有密碼驗證。真實 NCU 擷取需要 Groq 金鑰。PWA 在本機 `/planner/` 才啟用真實課綱流程。`syllabus_extracting/review.html:3`、`syllabus_extracting/extract.py`、`frontend/dist/syllabus-integration.js:2`（PWA） | 現有驗證只涵蓋本機流程。多帳號資料可分列，ID 本身沒有驗證操作者身分。 | 確認 v1 是否以「單機、單人、同源」交付，並列明真實課綱驗收、ICS 與限期規則是否為本次發行條件。 | 全員 |
| 併入 main 與分支清理 | `release/v1` 已納入 Ryan `53bcfd2` 及 adjusted-plan `312aab8`（含 Bmy-hi 測試）。本次 `origin/main` 仍在 `d2b79d3`。`HANDOVER.md` 第 3 節、合併提交 `7e03649`、`c7fddbe` | PWA `6b6ca43` 尚待整合，Bmy-hi 舊 `786fd41` 仍有獨立的 `src/reschedule.ts`。Ryan 後續變更也需回流。 | 直接合併所有分支會把已取代的重排或另一份 Python 一起帶回（推測）。 | 約定 v1 收件點與整合人，先選入 Ryan／PWA 必要差異，在發行版驗收後再送往 main。確認舊分支的獨有提交、外部呼叫端與負責人同意後才清理。 | 全員 |
| 兩套測試作為發行門檻 | 根目錄用 Node.js 24+ 執行 `npm test`（PowerShell 可用 `npm.cmd test`）。含排程、回報、重排與 2.0 SQLite 讀寫。跨語言測試找不到 Python 會跳過。`package.json`、`test/feedback.test.ts`、`test/syllabus-source.test.ts:151–211` | 根目錄執行 `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v`，涵蓋個人課程、使用者設定與週進度，採暫存 DB 及離線模擬。`syllabus_extracting/README.md`、`syllabus_extracting/test_personal_course.py`、`syllabus_extracting/test_user_state.py`、`syllabus_extracting/test_weekly_schedule.py` | 單跑一套無法同時驗證 Python 的輸出與 Node 的讀寫。離線測試也無法證明真實 NCU 擷取成功。 | 合併候選版在同時有 Node 與 Python 的環境跑完兩條指令，確認跨語言案例有執行。另指派一人驗收同一帳號的「覆核 → 產生 → 完成 → 寫回 → adjust」。 | 全員 |
