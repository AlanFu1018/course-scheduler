# 排程器與 PWA 串接討論清單

比較基準為 `release/v1`（`531aea9`）與 `origin/feature/ncu-study-planner-prototype`（`6b6ca43`）。下表各欄的路徑屬於該欄版本。重查 PWA 檔案可用 `git show origin/feature/ncu-study-planner-prototype:frontend/dist/app.js`。「影響」欄涉及部署後的結果屬推測。建議做法與決定人是待討論的分工。

## 帳號、課程與讀書設定

| 項目 | 我們（排程器，release/v1） | PWA（6b6ca43） | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 使用者識別 | 介面輸入 `user_id`（預填 `u_0001`），Python 依相同 ID 存課。`viewer/index.html:20`、`syllabus_extracting/user_state.py:13` | 本機 `/planner/` 用 `planner-` 加 `crypto.randomUUID()`，存於 localStorage 的 `ncu-local-syllabus-user`。`frontend/dist/syllabus-integration.js:1–12` | 不同 ID 會讀到不同人的課程、計畫與回饋。 | 讓使用者選擇既有 ID 或建立新 ID，課綱與規劃請求共用選定值；約定如何找回既有原型帳號。 | PWA、Ryan、排程器 |
| 課號、課程序號、個人課程鍵 | Ryan 產生「學期_課號」，例如 `115-1_CE3005`。排程器直接讀儲存的 `course_key`，也能讀 `self_networks`。`syllabus_extracting/extract.py:417–421`、`src/syllabus-source.ts` | 畫面 `ncu-{semester}-{數字序號}`；擷取新版建「學期_課號_數字序號」，同學期、序號重新擷取時保留先前分析的鍵。`frontend/dist/syllabus-integration.js:58–79`、`syllabus_extracting/extract.py:446–448,491–496` | 同課號不同班的識別方式不同；用畫面 ID 查個人狀態會找錯鍵。 | 保存覆核回應的 `course.course_key`，建立畫面 ID 對照；先約定舊資料與同課號分班的處理方式。 | Ryan、PWA、排程器 |
| 覆核課程起訖日 | Ryan 的覆核頁可填開課、結束日期。排程器缺任一日期會把整科列入 `skipped_courses`。`syllabus_extracting/review.html:37`、`src/syllabus-source.ts` 的 `readyCourse` | PWA 內嵌編輯器可改評量日期、各週日期範圍與配分；沒有個人課程最上層 `start_date/end_date` 的輸入欄。`frontend/dist/syllabus-integration.js:103–126` | 即使補完所有週進度，課程起訖仍可能是空值。 | 在 PWA 提供兩個課程日期欄位，或從資料警告導向 Ryan 的覆核頁。 | PWA、Ryan |
| 每週願意讀書的時段 | `weekly_slots` 是使用者意願，模板明說「所以這欄不能省」。取該日覆寫或每週時段，再扣上課與忙碌事件。`doc_template/3_user_state.jsonc:41–46`、`src/availability.ts:48–106` | `initialize_planner_state` 建立帳號時，週一至週日均設 `00:00–24:00`；mock 另依前端課表挑空堂。`syllabus_extracting/user_state.py:102–116`、`frontend/dist/analysis-engine.js` 的 `planningSlots` | 全天規則交給正式排程器後，凌晨也是候選時段。 | 首次使用請本人確認每週讀書時段；既有全天帳號也要能修改。 | PWA、Ryan |
| 臨時增加時段 | 缺口建議可含一條有起訖日的「非常時期」規則；Ryan 驗證只收一條起訖皆 `null` 的永久規則，至少一格、半小時對齊、不可重疊。`src/shortfall.ts` 的 `addTime`、`syllabus_extracting/user_state.py:39–69` | 初始化也走相同的單一規則驗證，且只插入新帳號。`syllabus_extracting/user_state.py:102–116`、`syllabus_extracting/storage.py` 的 `insert_user_if_missing` | 不能直接儲存排程器建議的第二條規則。 | 第一版可改原每週時段或接受待排；若要精確套用限期建議，先擴充課綱端規則與編輯介面。 | Ryan、PWA、排程器 |
| 每科偏好與寫入 | 2.0 的 `familiarity/difficulty` 為 1–5 整數、`target_grade` 為 0–100 整數；首次存課可帶 `study_preferences`，省略時預設 2、4、85。`syllabus_extracting/user_state.py:102–120`、`syllabus_extracting/personal_course.py` 的 `save_course` | 熟悉度三種文字（例如「不熟悉」），難度四種（例如「普通」），`targetScore` 為字串，輸入框 60–100；儲存覆核只送帳號、學期、序號、課程及 `re_review`。`frontend/dist/app.js:553–559,786–794`、`frontend/dist/syllabus-integration.js:41–55` | 第一次存入 DB 的數值可能與畫面不同；再次存課不會改既有速度或偏好。 | 協議各文字的數值與成績範圍，首次送 `study_preferences`；已存課改用個人偏好端點。 | PWA、Ryan |
| 全域預設與後續修改 | 依序為單次分鐘／每日上限分鐘／考前天數／休息分鐘：fixtures **50／180／7／10**，Ryan 新帳號 **50／180／3／10**。引擎讀生效規則。`test/data/3_user_state.json:47–50`、`syllabus_extracting/user_state.py:8–10`、`src/availability.ts` | UI **45／120／7**；沒有休息欄，初始化沿用 Python 的 **10**。僅帳號不存在時把前三項轉數字送出，之後調整會改前端狀態。`frontend/dist/app.js:562–569,800–805,854–865`、`frontend/dist/syllabus-integration.js:41–55` | 同一人畫面顯示的每日上限可能與 DB 不同；mock 也沒有正式分段的休息約束。 | 讀回現有規則填表，明訂新帳號預設，儲存後再要求排程。 | Ryan、PWA、排程器 |

## 計畫、回饋與畫面

| 項目 | 我們（排程器，release/v1） | PWA（6b6ca43） | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 產生計畫 | `POST /api/plans` 根據帳號、日期及課程鍵讀 DB；Gemini 列重點、拆任務，程式估算分鐘並排時段，回完整計畫或 `needs_decision`。`src/server.ts:96–142`、`src/planner.ts` | `window.NCUAnalysisEngine.provider = "mock"`，用本週空堂、偏好分數與固定任務模板；介面文件的 `POST /api/v1/plans/analyze` 是 FastAPI 替換範例。`frontend/ANALYSIS_ENGINE.md`、`frontend/dist/analysis-engine.js` | 兩個版本庫的伺服器都沒有實作該示範端點（本版 `src/server.ts`、`src/feedback-routes.ts`，兩版 `syllabus_extracting/web.py`）。 | 接現有 `/api/plans`，載入中顯示階段文字，分別處理兩種成功回應。 | PWA、排程器 |
| 任務與時段 | 字串 `task_id/block_id/course_key`；一個任務可有零至多個 `schedule_blocks`，各有日期、起訖及狀態。`src/planner.ts:16–28`、`src/scheduler.ts`、`src/feedback.ts` | 數字 `id`、`courseId`，每項任務內嵌一組 `day/time/duration`、`done/status`；事件用 `Number(actionButton.dataset.id)`。`frontend/dist/analysis-engine.js` 的 `analyzePlan`、`frontend/dist/app.js:1891` | 轉數字會丟失正式 ID；單一時間欄會漏段，拆成多個任務又會重複計算進度。 | 用字串查任務，行事曆逐段繪製，回報傳原始 `block_id`。 | PWA |
| 儲存與版本 | `.planning-checkpoints.sqlite` 存批次、草稿、計畫、階段；學習狀態另寫課綱 DB。調整以 `supersedes` 串版。`src/checkpoints.ts`、`src/plan-history.ts`、`src/server.ts` | 計畫、任務、進度、回顧等隨 `state` 存在 `ncu-study-planner-prototype-v4`；覆核課程另有 Python DB。`frontend/dist/app.js:1,267–298,836–851`、`frontend/dist/syllabus-integration.js:41–55` | 重開畫面時可能拿到本機過期的快照。 | 用 `GET /api/plans/latest?user_id=…` 恢復可操作版本；本機僅存介面偏好，歷史頁依 `plan_id` 載入。 | PWA、排程器 |
| 完成、重排 | `POST /api/tasks/{task_id}/completions` 收實際分鐘、難度、理解度、可選時段；更新速度與掌握度，必要時新增待排複習。另呼叫 `latest/adjust` 才排新版。`src/feedback-routes.ts:120–154`、`src/adjust.ts` | 開始、完成、進度百分比與取消完成都改本地任務；「套用重排」可把任務改到隔天 10:00–11:00。未送排程器或課綱 DB。`frontend/dist/app.js:2008–2063` | 正式引擎收不到學習樣本；現有 API 也沒有取消完成、寫入百分比的操作。 | 改接逐段或整項回報，顯示 `reschedule.reasons` 供決定；另外議定部分進度的語意。 | PWA、排程器 |
| 時間不足、資料不足、漏做 | viewer 有決策面板、`data_warnings`、待排原因、漏做檢查及逾期補做／跳過。`viewer/index.html:33–79`、`viewer/app.js` 的 `renderDecision/missedControls` | mock 回 `warnings/reasons/courseInsights/tasks`，進度與重排視窗走本地流程。`frontend/dist/analysis-engine.js`、`frontend/dist/app.js:1099–1123,2038–2067` | 缺口草稿沒有時段；漏課或漏評量不能用「已完成」或一般說明帶過。 | 分開顯示兩類資料警告、整體與短期缺口，在任務旁保留 `pending_reason`、skip、extend 操作。 | PWA |
| 今天行程與理由 | 提供時段、上課時間、任務理由、各評量分配與批次摘要。viewer 依日期合併上課及學習時段。`src/planning-input-view.ts`、`src/planner.ts` 的 `finalizePlan`、`viewer/weekly-calendar.js:19–43` | 今日 08:00–24:00 畫面另補自訂生活行程、午晚餐與彈性時間；有示範理由和固定文案。`frontend/dist/app.js:1101,1134–1164,1192`、`frontend/dist/analysis-engine.js` | 餐休、百分比及示範文案沒有對應的正式任務；生活行程也未進入 Ryan 的排程輸入。 | 行程裝飾由畫面產生並標示來源，正式理由採 `task.reason/notes/schedule.summary`；另議生活行程如何占用容量。 | PWA、排程器、Ryan |

## Python 分歧與部署

| 項目 | 我們（排程器，release/v1） | PWA（6b6ca43） | 影響 | 建議做法 | 需要誰決定 |
|---|---|---|---|---|---|
| 課綱 API | `/api/v1/courses/search` 依關鍵字查課，`/api/v1/user-state` 存設定。`syllabus_extracting/web.py:33–87` | 另有 `GET /api/v1/courses/catalog?semester=…`、`GET /api/v1/courses/by-slot?semester=…&weekday=…&period=…`、`PUT /api/v1/planner-user-state`（`{user_id,settings}`）。`syllabus_extracting/web.py:65–75,96–111` | 原型的選課與首次儲存流程直接接本版會遇到 404。 | 決定保留哪些端點，對同一套 Python 服務測試選課、覆核與初次設定。 | Ryan、PWA |
| 課目錄與擷取 | DB 四張 2.0 表、固定路徑；節次到 D。`syllabus_extracting/storage.py:9–43`、`syllabus_extracting/extract.py` | `semester_catalogs(semester,fetched_at,data_json)`、記憶體與 SQLite 的 30 分鐘目錄快取、`NCU_SYLLABUS_DB` 覆寫路徑；擴充 E/F 節、跨週範圍與 Groq 413 處理。`syllabus_extracting/storage.py`、`syllabus_extracting/personal_course.py` 的 `semester_catalog`、`syllabus_extracting/extract.py` | 啟動不同副本可能讀不同 DB，也會對相同課綱產生不同分析。 | 合併前逐項選用擷取與快取變更，Python 路徑與 Node 的 `SYLLABUS_DB_PATH` 指向同一檔。 | Ryan、排程器 |
| 前端與來源 | Node 預設 `http://127.0.0.1:3000/` 提供 `viewer/`，檢查 Host、Origin；Ryan 在 `127.0.0.1:8765/` 提供覆核頁。`src/server.ts:23–35,79–95`、`syllabus_extracting/web.py` | 修改版 Python 在預設 8765 的 `/planner/` 提供 `frontend/dist/`（`/planner` 轉址），`NCU_PLANNER_PORT` 可改埠；本機課綱功能也檢查此路徑。`syllabus_extracting/web.py:44–62,128–131`、`frontend/dist/syllabus-integration.js:2` | 不同埠是不同 origin；從 8765 直接送瀏覽器 JSON 請求到 3000 會被擋。 | 選定瀏覽器的單一本機來源，規劃、課綱各自路由到對應服務，代理轉送須符合 Host/Origin 檢查。 | 排程器、PWA、Ryan |
| Service Worker | 只處理同源白名單 GET；網路失敗才取 shell 快取，只清 `course-scheduler-shell-` 舊版。`viewer/sw.js:1–15` | 安裝時預存靜態資產，啟用時刪同 origin 除自身以外的所有 Cache Storage 快取。GET 僅排除路徑 `/api/v1/`；其他採網路優先並寫快取，離線先找該請求，再退回 `index.html`。`frontend/dist/sw.js:1–23` | 同源即使不同 scope 仍可能刪掉 viewer 快取；`/api/plans/latest` 等可能回舊個資或 HTML。 | 合併部署前限縮清理前綴與可快取資產，排除整個 `/api/`；驗證離線與版本升級。 | PWA、排程器 |

**副本檔案清單。** 以 `git diff --name-status release/v1 origin/feature/ncu-study-planner-prototype -- syllabus_extracting doc_template` 為準。`syllabus_extracting/` 雙方都有而內容不同的檔案為 `README.md`、`extract.py`、`personal_course.py`、`storage.py`、`user_state.py`、`web.py`、`test_personal_course.py`、`test_user_state.py`、`test_weekly_schedule.py`。僅本版有 `todo_list` 與 `agents/無標題-2026-11-22-1439.excalidraw`；`review.html` 相同。模板方面，`1_syllabus_analysis.jsonc` 與 `2_course.jsonc` 的每週進度註解不同：本版允許預習、補讀，PWA 註解寫何時教完才開始讀；其餘 JSONC 相同，設計圖 PNG 僅在本版。實際目標週規則見 `src/scheduler.ts` 的 `place`。

## 優先決定順序（建議）

1. **先讓同一個人讀到同一門課。** 確定單一來源、Python 版本與資料庫位置，共用 `user_id`，從覆核結果帶回 `course_key`；同時修正 SW 對 API 與其他快取的處理。
2. **補齊可排的輸入。** 確認每週意願時段、偏好對照與全域設定寫入；決定第一版遇到限期規則時提供哪些選項。
3. **接正式產生與呈現。** 接 `POST /api/plans`，處理完整計畫與缺口草稿；用字串 ID 與一對多時段繪圖，列出資料警告與待排原因。
4. **接回饋與版本。** 串起逐段完成、漏做、跳過／延期及調整後的 `latest`，再對齊今日行程與回顧統計。
