# PWA 介面開發交接

## 1. 一句話現況與分支流程

**從含整合成果的 `release/v1` 接手**：PWA 已串接正式課綱與排程 API，三個易用性工作包及第 3 步拆頁已落實，後續畫面由 PWA 團隊延續原作者 `65cdea8` 的設計。工作樹證據見 `frontend/dist/index.html:16–21`、`frontend/dist/app.js:680–713`、`frontend/dist/planner-workflow.js:199–225`。設計基準與交付紀錄見 [串接差異](diff.md)、[工作報告](report-2026-12-02.md)、[易用性審查](pwa-ux-review.md)。

1. `git fetch` 後確認 `origin/release/v1` 已含整合成果（`frontend/dist/index.html` 為 v84、有 `frontend/test/step3.spec.js`）。
2. 從 `release/v1` 開 PWA 專用新分支，例如在該分支上執行 `git switch -c feat/pwa-ui`。保留既有修改，提交時只選這次 UI 的差異。原型提交用來比對設計；班表、帳號與計畫都要沿用整合版契約。分工依據見 `doc/diff.md:18–26`、`doc/diff.md:43–50`。
3. 合併前依第 6 節逐套驗收，維持綠燈，將新分支合回 `release/v1`。這次交接僅整理文件；下表的責任界線也適用於後續 UI 修正。

| 維護方 | 寫入邊界與調整入口 | 依據 |
|---|---|---|
| Ryan · `syllabus_extracting/` | Python／Groq 擷取、課綱覆核頁、帳號與個人課程 SQLite、推估與排程資格。PWA 透過 Ryan 的 API 建帳號、存課、改偏好。 | `syllabus_extracting/web.py:62–89,109–122`、`syllabus_extracting/personal_course.py:159–184,320–358`、`syllabus_extracting/course_preparation.py:404–447` |
| 排程器 · `src/` | Node／TypeScript，AI 做初排與單科任務生成。唯讀課綱庫，自己管理計畫版本、草稿、學習速度與章節掌握度，回報在同一筆交易更新。 | `src/server.ts:126–156,190–218,346–359`、`src/plan-history.ts:17–33`、`src/feedback-routes.ts:71–100,160` |
| PWA · `frontend/dist/` | 瀏覽器畫面、輸入、互動、中文回饋、服務呼叫及資產快取；瀏覽器驗收在 `frontend/test/`。JS 與 CSS 直接供檔，沒有編譯步驟。 | `frontend/dist/index.html:10–21`、`src/server.ts:101–112`、`package.json:8–15` |

以下單列的前端檔名（如 `app.js:1403`、`styles.css:160`）都相對於 `frontend/dist/`；其他路徑皆相對於 repo 根目錄。行號對應這次交付的工作樹。

## 2. 如何執行與更新快取

在 repo 根目錄準備 Node.js 24 以上、Python 3.10 以上，執行 `npm install`。若沒有 `.env`，從 `.env.example` 複製。課綱擷取用 `GROQ_API_KEY`。初排與單科重產共用 `config/llm.yaml`（可用 `LLM_CONFIG_PATH` 指定其他檔案）。預設 `auto` 按清單先試 Gemini 再試 Groq，略過停用或缺少金鑰的供應商。金鑰 `GEMINI_API_KEY`、`GROQ_API_KEY` 只填本機環境檔。

`PLANNER_LLM`、`GEMINI_MODEL`、`GROQ_MODEL` 優先於 YAML。找不到設定檔時套用內建預設。變更後重啟 Node，從啟動訊息確認順序與模型。其餘環境設定為 `SYLLABUS_DB_PATH`、舊庫用的 `PLANNING_DB_PATH`、`PORT`、`NCU_PLANNER_PORT`、`SYLLABUS_SERVICE_URL`。

執行 **`npm run dev`**，開啟 **`http://127.0.0.1:3000/planner/`**。Node 與 Python 由同一腳本啟停，Ctrl+C 一起結束。有設 Groq key 時，腳本會把 `.local/python-packages/<Python cache_tag>` 放進子程序的 `PYTHONPATH`；若仍無法匯入 `groq` 才呼叫該 Python 的 pip 安裝至此。`npm start` 單獨啟動 Node。依據見 `package.json:8–12`、`scripts/dev.mjs:9–24,51–79`。

預設課綱庫在 `syllabus_extracting/data/course_scheduler.sqlite3`，兩個服務須讀同一個課綱庫；排程器另用根目錄的 `.planning-checkpoints.sqlite` 儲存草稿、計畫與學習結果。見 `syllabus_extracting/storage.py:10–16`、`src/server.ts:143–151,231–235,337–359`、`src/plan-history.ts:17–33`。

| 從 3000 進入 | 實際處理者 |
|---|---|
| `/planner`、`/planner/`、其下的 JS／CSS／圖檔 | Node 對前者回 302 至 `/planner/`，再依允許清單讀取 `frontend/dist/`。Python 自身也有同名供檔路由；從 3000 開 PWA 時走的是 Node。見 `src/server.ts:39–46,101–112`、`syllabus_extracting/web.py:48–59`。 |
| `/api/v1/…`、`/review` | Node 轉送本機 Python，預設 `127.0.0.1:8765`；API 保留路徑與 query，`/review` 轉成 Python 的 `/`。見 `src/server.ts:114–116`、`src/syllabus-proxy.ts:13–30`、`syllabus_extracting/web.py:44–49,131–134`。 |
| `/api/plans…` 等排程路由、`/` | Node 處理排程 API，根路徑目前提供 `viewer/` 開發檢視頁。見 `src/server.ts:25–38,118–129,295–324`。 |

**每次改 PWA 資產都一起升版**。目前是 v136，URL 寫成 `?v=136`。同步更新 `index.html` 的 CSS／script、`app.js` 的 SW 註冊 URL，以及 `sw.js` 的 `CACHE` 和 `ASSETS` 所有帶版本 URL。新增檔案也要核對 Node 允許清單與離線清單。SW 安裝時預抓、立即接手，新版啟用只清同前綴舊 cache；白名單 GET 優先連網，網路失敗才讀快取，API 永遠走網路。見 `src/server.ts:39–46,105–110`、`sw.js:9–28`。

要強制看新版，在該來源的瀏覽器開發工具「應用程式」取消註冊 **`/planner/` 範圍**的 Service Worker，在 Cache Storage 刪除 `ncu-study-planner-prototype-` 前綴快取，回到連線中的 PWA 按 Ctrl+Shift+R。從 Network 核對 HTML 引用的版本，從 Service Workers 核對腳本版本。只清這個 SW 與快取即可保留 localStorage 的帳號入口及裝置偏好。依據見 `sw.js:1–17`、`app.js:156–181,2042–2046`、`syllabus-integration.js:3–14`。

## 3. 架構與檔案地圖

| 檔案 | 接手時從哪裡改 |
|---|---|
| `index.html` | `zh-Hant`、初始桌機／手機模式、manifest、CSS、`#app`，依序 defer 載入課綱、API、設定、檢視、流程、主程式。這是共用作用域的普通 script。見 `index.html:2–21`。 |
| `app.js` | 外框、兩種導覽、四步設定、選課與覆核、週表、課程詳情、表單與事件入口。主渲染和啟動分別在 `app.js:1403–1455,2050–2052`；各頁見 `app.js:218–279,300–349,680–713,887–924,956–1003`。 |
| `planner-api.js` | `PlannerAPI.request/get/post` 做同源 JSON 傳輸、保留 HTTP 狀態；`analyzePlan` 保留生成 POST 並輪詢進度，也匯出為 `window.NCUAnalysisEngine`。見 `planner-api.js:2–43`。 |
| `planner-settings.js` | 帳號／學期、續填位置、固定行程、半小時格線、時段序列化、只將本子頁編輯過的值疊回最新帳號。見 `planner-settings.js:82–144,147–203,299–389,392–475`。 |
| `planner-views.js` | 將排程結果轉成今日、進度、時段／整項回報、短缺草稿、非常時期、歷史視窗；課名、狀態與產生文字在此轉為學生能讀的文案。見 `planner-views.js:1–48,80–116,126–200,202–269`。 |
| `planner-workflow.js` | 計畫／草稿／歷史切換，回報與重讀，範圍判斷、逐科修正入口、啟動還原，及所有畫面共用的等待、鎖定、失敗回饋。見 `planner-workflow.js:1–109,126–225,230–363`。 |
| `syllabus-integration.js` | `Syllabus` 管理目前帳號、封裝 Python API、把目錄列轉為課表班別、建立與更新覆核表單、產生來源連結，同條件查班合併進行中的請求。見 `syllabus-integration.js:1–70,94–129,143–211,239–258`。 |
| `styles.css` | 色彩變數、原作者元件、互動狀態、時間格、可捲動視窗，以及 `html[data-view-mode]` 的桌機／手機版面。見 `styles.css:1–48,158–232,309–328,542–556,769–774,1065–1068,1394–1409`。 |
| `sw.js`、`manifest.webmanifest`、圖檔 | SW 管安裝、清快取與離線外框；manifest 設相對啟動位置與 scope。松鼠、飛鳥、霧景等隨原型提供，供檔清單與預抓清單分別在 `src/server.ts:39–46`、`sw.js:1–28`，安裝資訊見 `manifest.webmanifest:2–10`。 |

**狀態怎麼走。** `let state = loadState()` 是各 script 共用的畫面狀態。`route` 選今日／計畫／課程／進度；`setupStep` 存內部值 0、1、4、5，對應給學生看的第 1–4 步；`studyPage` 存第 3 步的 1–3 子頁，`highestSetupStage` 控制側欄解鎖。課表用 `timetable/importedSections/activeCell`，讀書設定用 `coursePreferences/globalStudySettings`，範圍用 `planRange/excluded`。見 `app.js:111–156,226–239,680–690`、`planner-settings.js:97–113`。

啟動先讀帳號與 latest，再依帳號讀 `planningInput`。`userState` 是帳號快照；`plan` 是伺服器完整計畫，`historical/needsRefresh` 防止在歷史版或不確定回報結果時寫入，`draft/draftBase/savedException` 管短缺決策，`feedback` 帶重排原因。可讀格的 `weeklyEdits`、忙碌日的 `busyDates` 是未存修改。裝置儲存的帳號代碼、版面模式、依帳號分開的 `profile/courseSupplements/semester` 各有自己的鍵；計畫與設定進度由 API 還原。見 `planner-workflow.js:1–56,59–107,203–225`、`planner-views.js:178–198`、`planner-settings.js:347–389`、`app.js:1–16,156–187`、`syllabus-integration.js:3–14`。

**新增畫面或動作的最短路徑**

1. 沿用頁面函式回傳 HTML 字串，套 `shell(content, title)`；動態文字及屬性用 `escapeHtml`，只更新一行文字時用 `textContent`。把畫面接到 `render()` 的設定頁或主路由表；主導覽要同步手機 `nav()` 與桌機 `dashboardSidebar()`。渲染會先關視窗，再替換 `app.innerHTML` 並綁回互動。見 `app.js:190–194,218–223,242–275,1403–1455`。
2. 模板按鈕加 `data-action`，資料鍵放 `data-id` 等屬性，於 `handleActionButton` 的 `actions` 登記。表單主鈕設 `type="submit"`，其他鈕設 `type="button"`，讓 Enter 與點按匯入同一動作。需等待的動作也要在 `networkLabels` 加中文進度，交給 `perform`；可參考單科重產。見 `app.js:1586–1605,1767–1775,1796–1799,1960–1975`、`planner-workflow.js:230–247,332–363`。
3. 儲存前驗證，依所屬模組寫入、採用回傳快照後再換頁。需要局部即時更新可參考範圍摘要；需要重繪後定位則參考第 3 步回到頁首並聚焦標題。見 `app.js:693–736`、`planner-settings.js:347–389`。新靜態資產另依第 2 節更新。

事件有兩個入口：`bindInteractiveControls(root)` 對現有 `[data-action]` 直接綁定並停止冒泡；稍後插入的按鈕也能由 document 的 `closest("[data-action]")` 委派到同一個 handler。表單 submit 也共用 `handleFormSubmit`，新增功能時只需登記一個動作。見 `app.js:1378–1400,1772–1775,1796–1799,1972–1975`。

## 4. PWA 實際使用的 API 契約

表中 GET 欄位是 query，PUT／POST 欄位是 JSON body。成功通常為 200；`PlannerAPI.request` 用相對路徑、`cache: "no-store"`，非成功或非 JSON 就丟出帶 `status` 的錯誤。ID 一律保留字串，路徑上的動態值用 `encodeURIComponent`。見 `planner-api.js:2–21`、`planner-workflow.js:39–42,59–69`、`app.js:1614–1617`。

### 課綱與帳號（Python）

表內的「班別參數」指 `{semester, serial_no, user_id}`，查目錄時 `semester` 是四碼字串（例如 `1151`）。「個人課程」是 2.0 物件，含 `user_id, course_key, source, course, start_date, end_date, grading[], assessments[], weekly_schedule[]` 和準備後的 `readiness:{plannable,missing:[{field,message}]}`。程式先確保分析存在，再查此帳號是否已有個人課程；最新分析的草稿與已存覆核版有不同入口。見 `syllabus-integration.js:31–47`、`syllabus_extracting/personal_course.py:159–184`、`syllabus_extracting/course_preparation.py:404–447`。

| 方法與完整路徑 | 送出 → 成功回應與 UI 用途 | 實作 |
|---|---|---|
| `GET /api/v1/courses/by-slot` | `{semester,weekday,period}` → 符合該星期與節次的目錄列陣列。UI 讀 `semester, serial_no, code, name, name_en, note, instructor, sessions, sessions_raw`；`sessions[]` 含 `weekday,start_time,end_time`。同一格查回後以關鍵字在本機篩選。 | `syllabus-integration.js:50–70,239–246`、`app.js:518–531,1064–1066`、`syllabus_extracting/personal_course.py:150–156` |
| `GET /api/v1/courses/catalog` | `{semester}` → 同格式的全學期目錄列陣列。修正舊課程或重建缺少的上課格時，以課程鍵找唯一班別；無法唯一對應就顯示錯誤。 | `syllabus-integration.js:104–115`、`planner-settings.js:138–144`、`syllabus_extracting/web.py:68–71` |
| `GET /api/v1/analyses` | 班別參數 → 2.0 共用分析，含 `analysis_id, course_key, sources[], course, grading[], assessments[], weekly_schedule[], start_date, end_date`。PWA 等它成功後才讀 status；服務可在缺分析時擷取並呼叫 Groq。 | `syllabus-integration.js:31–40`、`syllabus_extracting/web.py:72–73`、`syllabus_extracting/personal_course.py:159–169` |
| `GET /api/v1/user-courses/status` | 班別參數 → `{exists,analysis_outdated}`，分流至已存課程或草稿，決定是否顯示重新覆核。 | `syllabus-integration.js:35–40`、`syllabus_extracting/web.py:82–86`、`app.js:1174` |
| `GET /api/v1/user-courses` | 班別參數 → 個人課程本體。PWA 在 `exists` 時取已存版；服務會準備已存資料，若沒有該課則回草稿。 | `syllabus-integration.js:38–40`、`syllabus_extracting/web.py:74–81` |
| `GET /api/v1/user-courses/draft` | 班別參數 → 從共用分析及帳號設定準備的個人課程本體。用於首次選課或明確選「重新覆核最新分析」。 | `syllabus-integration.js:38–40,257`、`app.js:1229–1245`、`syllabus_extracting/web.py:87–89` |
| `PUT /api/v1/user-courses` | 班別參數另加 `course`（整份編過的個人課程）、`study_preferences:{familiarity,difficulty,target_grade}`、`re_review` 布林、`replaced_activities` 具名行程陣列 → `{course}`。正常送空取代清單，確認取代時才帶衝突行程；存成後重讀帳號與規劃資料。 | `syllabus-integration.js:43–47`、`app.js:1249–1252,1261–1265,1280–1297,1319–1332`、`syllabus_extracting/web.py:115–122` |
| `GET /api/v1/user-state` | `{user_id}` → `{exists,state:{user,user_courses}}`。即使帳號不存在也回 200 與尚未儲存的預設結構；依 `exists` 判斷。 | `syllabus-integration.js:21–28`、`syllabus_extracting/web.py:62–65` |
| `PUT /api/v1/planner-user-state` | `{user_id,settings:{}}` → `{state}`。PWA 使用後端預設規則；服務只在帳號缺少時建立，再讀回快照。 | `syllabus-integration.js:249–255`、`syllabus_extracting/web.py:109–110`、`syllabus_extracting/user_state.py:270–282` |
| `PUT /api/v1/user-state` | `{user_id,state,expected_updated_at}` → `{state}`。以 `updateState(change)` 先讀最新快照，修改負責欄位並帶該版 `state.user.updated_at` 送出。版本衝突回 409，重新讀取後再套修改。 | `syllabus-integration.js:21–28`、`syllabus_extracting/web.py:111–114,123–128`、`syllabus_extracting/user_state.py:253–267` |

### 帳號欄位與不可變的儲存語意

| 欄位（相對於回應的 `state`） | PWA 讀寫與相容性 |
|---|---|
| `user.semesters[學期]` | 鍵用 `115-1` 形式，值為 `{start_date,end_date}`，日期用 `YYYY-MM-DD`。開始必填，結束可為 `null`，由課綱模組自起日推 18 週。學期改動在同一交易重審該帳號同學期已存課程，UI 要刷新 planning-input 才能看到新資格。見 `planner-settings.js:444–475`、`syllabus_extracting/user_state.py:51–64,253–267`、`syllabus_extracting/course_preparation.py:35–43`。 |
| `user.fixed_activities[]` | 具名固定行程為 `{title,weekday,start_minutes,end_minutes}`。星期一到日為 1–7，起點整點，自 08:00 起，結束可到 24:00、以 5 分鐘為單位；這組分鐘值與可讀時段的字串格式不同。由帳號重建課表；取代班別衝突行程走存課 API。見 `planner-settings.js:121–135,334–344`、`syllabus_extracting/user_state.py:135–150`、`syllabus_extracting/personal_course.py:350–354`。 |
| `user.original_weekly_slots`、`user.availability[0].weekly_slots` | 原始意願與扣除具名行程後的有效時段。**兩者都存區間陣列**，例如 `[{"weekday":1,"start_time":"18:00","end_time":"19:30"}]`。同日可多段，半小時對齊、起訖遞增、不重疊，`24:00` 可作終點。格子、分鐘索引、`Map` 僅供編輯；讀舊帳號時回退到永久規則，儲存時合併連續格。灰格下原有意願要保留，移除行程後應恢復。上課時段另由排程器扣除。見 `planner-settings.js:147–200,347–368`、`syllabus_extracting/user_state.py:36–39,67–86,182–203`、`src/availability.ts:85–96`。 |
| `user.availability[]` | 第 0 筆永久，`valid_from/valid_to` 均為 `null`。每筆有 `weekly_slots, session_minutes, daily_max_minutes, break_minutes, exam_buffer_days`。非常時期從第 1 筆起，起訖皆必填、含首尾、期間不可重疊；命中的整份規則**取代**平常規則，過期回到平常。開窗先帶平常週表，預覽後才寫入，再決定草稿重排。見 `planner-settings.js:308–315,370–374`、`planner-views.js:161–198`、`syllabus_extracting/user_state.py:89–118`、`src/availability.ts:34–41,78–87`。 |
| `user.date_overrides[]` | `{date,slots:[{start_time,end_time}]}` 覆蓋單日；`slots:[]` 代表整天忙碌。3-2 只列整天忙碌日；儲存依增刪日期更新，保留其他日期既有的部分時段覆寫。見 `planner-settings.js:299–309,347–369`、`src/planning-input-view.ts:18`、`src/availability.ts:82–87`。 |
| `user.setup_progress` | `{stage,highest_stage,plan_id,study_page?}`。步數 1–4，`plan_id` 是當時版本或 `null`；第 3 步才寫子頁 1–3。往返時將本頁編輯與目的位置一併 PUT；啟動時版本相符才續填，舊記錄缺子頁回 3-1。見 `planner-settings.js:97–113,347–359`、`app.js:693–706`、`planner-workflow.js:203–219`。 |
| `user_courses[]`、`user.updated_at` | 以 `course_key` 找列，讀寫 `active,familiarity,difficulty,target_grade`；退選將 active 設為 false。完整快照保留其他列／欄，使用者版本戳用於並行寫入檢查。回報產生的速度、掌握度由排程器儲存。見 `planner-settings.js:316–333,375–386`、`planner-workflow.js:112–121`、`syllabus_extracting/user_state.py:235–243,253–261`、`src/feedback-routes.ts:71–100`。 |

### 排程、歷史與回報（Node）

「計畫」是 `{schedule,tasks[],schedule_blocks[],notes[]}`，另可帶警告與重排資訊。`schedule.plan_id/scope` 定版本與期間，`tasks[].task_id` 是任務，`schedule_blocks[].block_id/task_id/date/start_time/end_time` 指向可逐段回報的安排。「草稿」是 `{status:"needs_decision",draft_id,scope,tasks,overall,short_term,message,data_warnings,…}`；UI 讀缺口的起迄、所需／可用／短缺分鐘，及 `short_term[].suggestions.add_time.availability_rule`。初排、重排、單科重產、草稿決定均以這兩種形狀分流。見 `src/planner.ts:364–371,404–410,439–449`、`planner-workflow.js:1–26`、`planner-views.js:126–141`。

| 方法與完整路徑 | 請求 → 成功回應與操作 | 實作 |
|---|---|---|
| `GET /api/planning-input` | `{user_id}` → `{user_id,timezone,availability[],date_overrides[],courses[],data_warnings}`。課程含鍵、名稱、起迄、上課時段、設定；略過原因取 `data_warnings.skipped_courses`。 | `planner-workflow.js:151–179,199–210`、`src/planning-input-view.ts:6–39`、`src/server.ts:321–324` |
| `GET /api/planning-progress` | 傳 `user_id`，回應含 `message` 與本次階段快照。送出 POST 後開始輪詢，每次讀完約一秒後再讀，POST 結束即取消。 | `planner-api.js`、`src/planning-progress.ts`、[API 欄位與範例](interface.md) |
| `POST /api/plans` | `{user_id,scope:{from,to,course_keys:[]}}` → 計畫或草稿。全選傳空陣列，代表期間內所有可用課程；部分選取傳鍵清單。日期不合法或零門時禁送，handler 再檢查一次。 | `app.js:57–69,726–751`、`planner-workflow.js:151–179`、`src/planner.ts:220`、`src/server.ts:126–156` |
| `GET /api/plans/latest` | `{user_id}` → 最新計畫或 200 `null`。有課程版本資訊時附 `reschedule:{needed,reasons}`；啟動、回報後及離開歷史檢視皆從此重讀。 | `src/server.ts:300–311`、`planner-workflow.js:29–36,100–108,203–215` |
| `GET /api/plans` | `{user_id}` → `[{plan_id,created_at,from,to}]`，由新到舊，沒有則 `[]`。 | `src/plan-history.ts:67–70`、`planner-views.js:259–269` |
| `GET /api/plans/{plan_id}` | `{user_id}` → 該帳號的指定計畫，找不到回 404。PWA 標記歷史版並開週表。 | `src/server.ts:300–317`、`app.js:1614–1619`、`planner-workflow.js:59–60` |
| `POST /api/plans/latest/adjust` | `{user_id,trigger,trigger_ref}` → 計畫或草稿。普通重排沿用現有任務；無回報提示時送 `user_adjust,null`。 | `planner-workflow.js:53–56`、`src/server.ts:219–236` |
| `POST /api/plans/latest/regenerate-course` | `{user_id,course_key}` → 計畫或草稿。只替這門課剩餘期間呼叫 AI，帶入已完成項目。 | `app.js:1601–1605`、`src/server.ts:190–211,228–236` |
| `POST /api/plans/drafts/{draft_id}/decision` | `{user_id,action}` → 計畫或草稿。`reschedule` 讀目前設定再排，`accept_pending` 接受部分任務待排；草稿失效 404／409 時重讀 latest。 | `app.js:1620–1621`、`planner-workflow.js:39–50`、`src/server.ts:165–185,213–236` |
| `POST /api/tasks/{task_id}/completions` | `{user_id,actual_minutes,difficulty,understanding,block_id?}` → `{task,review_task,user_course,reschedule}`。PWA 送實際分鐘 1–1440、兩項評分各 1–5；逐段必帶所點的 block_id，整項確認才省略。 | `planner-views.js:86–112`、`planner-workflow.js:59–69`、`src/feedback.ts:55–85,96–125`、`src/feedback-routes.ts:71–100` |
| `POST /api/plans/latest/missed` | `{user_id}` → `{missed_blocks,missed_tasks,reschedule}`，陣列是此次標記的 ID。UI 依重排建議更新提示。 | `planner-workflow.js:75–88`、`src/feedback-routes.ts:103–114` |
| `POST /api/tasks/{task_id}/skip` | `{user_id}` → 更新的任務本體，狀態 `skipped`；釋出尚未開始的 planned 段。PWA 由逾期任務詳情進入。 | `planner-views.js:92–94,113–115`、`planner-workflow.js:70–81`、`src/server.ts:269–288` |
| `POST /api/tasks/{task_id}/extend` | `{user_id,deadline}` → 更新的任務本體，狀態 `pending`。限已過期限的 missed 任務，新期限介於當地今天與課程結束日，之後可重排。 | `planner-views.js:113–115`、`planner-workflow.js:70–88`、`src/server.ts:259–268,285–288` |

**錯誤如何呈現。** JSON 錯誤取 `{error}`。現行 Python GET／PUT 的欄位驗證與 Node 的 `RequestError` 回 **400**。**422** 是代理測試刻意注入的上游回應，代理會透傳；沒有「欄位錯誤一律等 422」這項契約。403 查 Host／Origin 或 Python PUT 的 JSON 類型。404 可代表指定版本、任務或草稿不存在。429／503、網路逾時或 5xx 應保留輸入並原位提示重試；代理無法連 Python 回 502，缺少所選模型金鑰時，初排回 503。見 `syllabus_extracting/web.py:90–106,123–128`、`src/errors.ts:16–22`、`src/server.ts:81–96,171–183,245–252`、`src/syllabus-proxy.ts:18–30`、`test/syllabus-proxy.test.ts:22,41`、`planner-workflow.js:249–261,344–354`。

**409 要依操作辨識。** 已回報段重送的精確訊息是「這段已回報過」，重讀 latest 並提示已完成；整項重送、帳號版本衝突、已有規劃進行中、草稿原版已被取代，各有自己的處理。回報若在途中斷線，先重讀確認，讀失敗就保持 `needsRefresh`，避免重複認列分鐘。服務中斷顯示原位錯誤或啟動畫面的「重新載入」。正式畫面沒有 mock／demo 備援。見 `src/feedback.ts:96–103`、`src/server.ts:130–132,219–222`、`syllabus_extracting/user_state.py:255–259`、`planner-workflow.js:39–49,77–108,203–225`、`app.js:1406–1412`。

## 5. 要保留的設計規則

- **沿用原型的外框與元件。** 保留霧景 `.shell-mist`、可暫停的頁首動物動畫、桌機側欄與手機底部導覽。內容用 `.content`、`.page-title`、`.section-title`、`.stack`／`.stack-lg`、`.row-between`；分層用 `.card`、`.card.soft`、`.status.confirmed`、`.status.warning`；欄位用 `.field`，時間表沿用 `.schedule-wrap`、`.schedule-cell`。原作者的卡片、藍色主鈕與時間表可比對 `65cdea8:frontend/dist/styles.css:64–81,164,205,425`；現版見 `styles.css:1–48,151–219,223–232,275–276,542–556`、`app.js:203–239,271–279,323–328`。
- **每頁一個主要動作。** `.btn.primary` 留給下一步或當下可完成的一件事；`.btn.secondary` 用於修改／返回，`.btn.ghost` 用於關閉或短操作，確認退選用 `.btn.danger`。今日首屏先給下一段，管理工具放計畫面板，單科操作放該科任務區。畫面用課名班別、時段、中文狀態；任務鍵、課程鍵、UUID 放在資料屬性，生成的文字也要走 `studentPlanText`。見 `styles.css:187–220`、`planner-views.js:1–3,32–46,202–229,245–257`、`app.js:1099–1104`、`frontend/test/wp3.spec.js:12–13,100–102`。
- **送出要能看見等待，也能放心重試。** 用真正的 `:disabled` 灰底與禁止游標，按鈕換「儲存中…」等文字，同組操作鎖住；表單需交給 `FormData` 的輸入用 `inert` 防改。容器設 `aria-busy`，原操作旁附 `role="status"`；失敗以 `role="alert"` 放回欄位或按鈕旁，保留輸入、恢復焦點。下一次嘗試清舊錯誤。慢回應時雙擊與 Enter 均只送一次。見 `styles.css:211–218`、`planner-workflow.js:274–329,332–363`、`app.js:1768–1775`、`frontend/test/browser.mjs:66–71`、`frontend/test/step3.spec.js:30–41,99–106`。
- **視窗用原生 dialog。** 共用入口是 `openDynamicModal`；放入含 `h2` 的 `<dialog class="modal-backdrop">`，長表單用 `.modal.course-picker.stack`。入口呼叫 `showModal()`，標題供 `aria-labelledby` 並接焦點；處理 Tab／Shift+Tab、Esc 及等待時的關閉限制。結束用 `closeAndRestore()` 或沿用會還原焦點的 render，確認重繪後也回到原觸發鈕。見 `app.js:1087–1096,1451–1455,1547–1583,1977–2015`、`styles.css:309–328,769–774`、`planner-views.js:161–175`。

| 已採用的產品決定 | 新畫面也要符合的行為 |
|---|---|
| A1 回報範圍 | 點今日／週表的時段就預填該段分鐘、送該段 ID。「完成整項任務」只放在任務詳情，再列會一併完成的時段供確認。見 `app.js:875–885,1607–1610`、`planner-views.js:80–112,202–219`。 |
| A2 服務中斷 | 留住輸入與真實服務的重試入口。正式頁面不生成示範課、任務或本機計畫。見 `planner-api.js:22–43`、`planner-workflow.js:203–225,249–261`、`app.js:1403–1412`。 |
| A3 帳號續填 | 固定行程、原始可讀區間、步驟與子頁跟帳號；私人補充及基本資料表單中的裝置偏好依帳號鍵存在本機。見 `planner-settings.js:97–132,347–368`、`planner-workflow.js:211–219`、`app.js:156–181`。 |
| A4 部分規劃 | 至少一門可排且已選才可產生；其餘課可列原因及「去補資料」。使用 `planningScope().keys` 維持全選／部分的 API 語意。見 `planner-workflow.js:151–195`、`app.js:726–749`。 |
| A5 非常時期 | 預覽「平常／這段期間」兩套完整週表，說明有效期及到期恢復。規則儲存成功、重排失敗時，只提供重排重試。見 `planner-views.js:126–141,144–198`。 |
| 私人補充 | 維持 `SHOW_SUPPLEMENT = false`。原有文字、圖片欄位與裝置資料保留，等補充確實影響規劃再討論啟用。見 `app.js:158–181,484–496,674–677,739–750`。 |

## 6. 測試與截圖

產生計畫時，閱讀松鼠下只有一行 `role="status" aria-live="polite"`。初排依序顯示「讀取課程資料」、「分析每週學習目標」、「安排讀書任務」、「排入可讀時段」、「完成」。單科重產跟隨該門課的階段。相同階段內，批次、等待或模型切換都不更新這行文字。舊伺服器只回 `message` 時顯示「產生計畫中…」。成功後短暫顯示「完成」，再進入計畫或草稿。失敗會關閉松鼠視窗，保留設定並在原處顯示錯誤與重試按鈕。

`frontend/test/stages.spec.js` 以離線模型驗證上述行為。各階段與錯誤截圖位於 `.local/screenshots/stages/`，檔名結尾標示 `390x844` 或 `1440x900`。三張 `tasks-*` 對應三次批次取樣，畫面都應只有「安排讀書任務」。

**低記憶體機器一次只跑一套，等上一套程序結束再跑下一套。** 從根目錄執行下列指令；PowerShell 若限制 npm 腳本，可用 `npm.cmd`。這份交接是靜態核對，最近一次拆頁驗收紀錄是 v83 的 Node 89、Edge 17、Python 75；v84 的結果須由接手分支實跑後記錄。見 `package.json:9–15`、`doc/pwa-ux-review.md:121–123`、`index.html:10–21`、`sw.js:2`。

1. `npm test` — Node 原生測試執行 `test/*.test.ts`，涵蓋排程、回報、課綱來源、代理與整合流程。見 `package.json:11`、`test/syllabus-proxy.test.ts:22–41`、`test/release-flow.test.ts:1–20`。
2. `npm run test:e2e` — 執行 `frontend/test/*.spec.js`，已設 `--test-isolation=none --test-concurrency=1`。維持單一 Edge，兩個尺寸依序驗收。見 `package.json:12–15`、`frontend/test/browser.mjs:7–25`。
3. `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v` — 課綱、課程準備、帳號、儲存與 Python HTTP 服務。見 [總交接](../HANDOVER.md) 的「如何執行」、`syllabus_extracting/test_course_preparation.py:1–20`、`syllabus_extracting/test_user_state.py:1–20`、`syllabus_extracting/test_web.py:1–20`。

`frontend/test/browser.mjs` 以 `playwright-core` 驅動安裝好的 **`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`**，共用 headless 瀏覽器，每案例獨立 context。尺寸是 390×844 與 1440×900，語系繁中、時區台北、固定時鐘、阻擋外連，預設封鎖 SW；SW 專測另開允許模式。測試用 `test/support/release.mjs` 啟臨時 Python 服務、SQLite、真實 Node 路由並注入離線模型。`閱讀115-1_CE3007-A/0` 是這個**假模型**用課程鍵及序號串出的任務標題，不能據此設計正式文案或推斷 Gemini 品質。見 `frontend/test/browser.mjs:7–55`、`frontend/test/sw.spec.js:6–21`、`test/support/release.mjs:14–27,48–72`。

| `frontend/test/` 下的規格 | 讀哪些案例 |
|---|---|
| `workflow.spec.js:7–44,69–92,122–153,171–227` | 建帳、查班、覆核失敗再存、範圍、生成進度、只送一次 POST、逐段回報、歷史版及 viewer 帳號。 |
| `semester.spec.js:6–45,57–75` | 跨學期切換、必填起日、已存但被略過的課在補登日期後恢復資格。 |
| `reports.spec.js:6–53` | 跨畫面舊資料重送段回報的 409、其他錯誤仍顯示、學習庫未重算、逾期操作可達。 |
| `sw.spec.js:6–56` | 裝新版只清自家舊 cache，其他快取保留，兩種 API 讀新資料，離線只取得清單資產。 |
| `wp1.spec.js:7–117,138–173` | 服務中斷後重試、鍵盤焦點、固定行程與帳號續填、非常時期視窗可捲可取消、只重試決策。 |
| `wp2.spec.js:9–57,74–140` | 規劃範圍與零門防送、今日、週表、歷史、逐段與整項確認、進度與缺口。 |
| `wp3.spec.js:6–44,48–102,111–136` | 缺件直達欄位、修正後回原處、推估值標記、日期與可讀時段、設定收合、非常時期預覽。 |
| `step3.spec.js:6–56,65–123` | 三子頁、舊帳號／重整續填、7×48 格、觸控與拖曳跨灰格、鍵盤、寫入失敗重試與區間往返一致。 |

截圖留在本機 `.local/screenshots/`，其中 `ux-audit/` 為原版比對，`ux-wp1/`、`ux-wp2/`、`ux-wp3/`、`step3/` 為各輪驗收。這些檔案不提交；新 checkout 沒有圖片也可依規格與斷言重走。截圖工具按名稱及尺寸寫檔，對已有的 wp1／wp2 after 圖會跳過覆寫。見 `.gitignore:2`、`frontend/test/browser.mjs:45–52`、`frontend/test/step3.spec.js:28,56,71`、`doc/pwa-ux-review.md:5–7,86–88,121`。

## 7. 已完成

編號沿用原審查，適合拿來挑回歸案例；舊審查列的是當時的症狀。三包的交付分組見 `doc/report-2026-12-02.md:85–93`，拆頁與已採用決定見 `doc/pwa-ux-review.md:111–131`。

| 編號／工作包 | 現在的行為 | 現版核對點 |
|---|---|---|
| 01／1 | 慢請求立即變灰、換字、清舊錯誤，重送受鎖。 | `planner-workflow.js:289–341`、`styles.css:211–218` |
| 02／1 | 側欄可回已解鎖步驟，保留未解鎖限制。 | `app.js:226–239,1017–1029,1586–1589` |
| 03／1 | 非常時期長視窗可捲到儲存及取消。 | `planner-views.js:166–175`、`styles.css:769–774`、`frontend/test/wp1.spec.js:138–173` |
| 04／1 | 具名行程與續填位置存入帳號，重整可取回。 | `planner-settings.js:99–131,334–344`、`planner-workflow.js:211–219` |
| 05／2 | 今日先呈現下一個能回報的讀書段，無段時有空狀態。 | `planner-views.js:202–229` |
| 06／2 | 今日與週表預設回報一段；整項由詳情開確認清單。 | `app.js:875–885,1607–1610`、`planner-views.js:80–112` |
| 07／3 | 課程頁顯示排程資格、缺件可修、退選先確認，單科重產回到該科。 | `app.js:956–996,1099–1122`、`frontend/test/wp3.spec.js:85–102` |
| 08／1 | 共用視窗命名、初始焦點、Tab 圈限及關閉還原。 | `app.js:1547–1583,1977–2015` |
| 09／2、3 | 正向勾選可排課、即時計數、零門禁送；每門略過課有對應修正入口。 | `planner-workflow.js:151–195`、`app.js:726–741` |
| 10／3 | 缺件列與推估值可定位、展開、修改；章節以名稱選取。 | `syllabus-integration.js:129–178`、`app.js:1114–1122`、`frontend/test/wp3.spec.js:89–100` |
| 11／3 | 每週時段與單日忙碌改成結構化輸入，非常時期有取代預覽；平常時段再升級為格線。 | `planner-settings.js:82–94,177–200,299–309`、`planner-views.js:156–175` |
| 12／3 | 設定先放常用操作，帳號收合；可複製／切換，學期及學校支援範圍使用中文說明。 | `app.js:296–319,997–1003`、`planner-settings.js:392–421` |
| 13／2 | 任務列分時段／標題／狀態，進度列出完成項數、段數、實讀分鐘；手機週表有滑動提示。 | `planner-views.js:65–74,231–244`、`app.js:887–923` |
| 14／1 | 技術性服務錯誤轉中文、可原位重試；重複段回報會提示並刷新。 | `planner-workflow.js:89–108,249–261,344–354`、`app.js:275` |
| 15／1 | 等待時鎖同組操作，跨重繪再套用；時段已存、重排失敗可單獨重試。 | `planner-workflow.js:289–329`、`planner-views.js:126–130,185–198` |
| 16／2 | 四步同一套進度，末步為「確認規劃範圍」；草稿顯示缺口，歷史列顯示區間、台灣時間與目前版本。 | `app.js:226–238,278–279`、`planner-views.js:131–141,259–269` |
| 第 3 步拆頁 | 3-1 共用設定 → 3-2 可讀時段與忙碌日期 → 3-3 各科學習狀況，按上／下一步寫入目的子頁，可接續上次位置。 | `app.js:674–713`、`planner-settings.js:347–389`、`frontend/test/step3.spec.js:99–123` |
| 覆核來源連結簡化 | 只呈現「中央大學課綱」或「中央大學課程查詢」，保留可點來源；只接受 HTTPS 的 `cis.ncu.edu.tw`，連結開新頁。覆核與已存版本共用同一函式。 | `syllabus-integration.js:94–101,179`、`app.js:943–953` |

## 8. 待處理 UI 問題與驗收

原審查「需產品決定」的五項現在都有決議；後續驗收請沿用第 5 節 A1–A5。下列待決的是私人補充啟用條件與 viewer 去留。版面項目依現行模板及 CSS 定位；其中 3-2 現有手機驗收圖截在「整天忙碌的日期」收合時，展開後的實際寬度、偏移量留待畫面驗收。見 `doc/pwa-ux-review.md:125–131`、`frontend/test/step3.spec.js:41–56`、`planner-settings.js:299–308`。

| 待處理項目與位置 | 建議修改 | 驗收方式 |
|---|---|---|
| **3-2 忙碌日期欄偏窄、「移除」對齊**。平常週表已換格線，格上已無舊「移除」鈕。日期列仍用 `.row` 置中整個「標籤＋日期框」，`.field` 未分配剩餘寬度，input 的 100% 只相對於 label。「移除」在這裡是 ghost 按鈕。見 `planner-settings.js:82–94,299–307`、`styles.css:160,209–226`。 | 只對 `[data-busy-dates]` 內每列補雙欄樣式，日期欄 `minmax(0,1fr)`、動作欄 `auto`，按鈕與輸入框底邊對齊。維持 `.field`、`.btn.ghost.small-btn` 與 `.row` 標記，移除 handler 會用 `closest(".row")`。見 `app.js:1624–1633`。 | 在兩尺寸展開、新增兩日期；完整年月日與選日圖示可見，兩個「移除」同欄、與各自的日期框對齊，手機無頁面橫捲。刪一列、確認焦點、儲存重載，僅另一日仍為忙碌。 |
| **「評分比例合計須為 100%」混在可跳欄位中**。後端的 `field:"grading"` 是跨列約束，目前 `reviewPath` 硬指第一列比例，缺件模板對每筆都建按鈕；第 4 步亦會列出這一筆。見 `syllabus_extracting/course_preparation.py:416–422`、`syllabus-integration.js:117–126,169–177,182–207`、`planner-workflow.js:137–149,187–195`。 | 在缺件摘要與「評分方式」用既有 `.small`／`.status.warning` 顯示合計與差額。具體缺配分才作跳欄按鈕；若唯一問題是總和，可讓「去補資料」展開評分方式並聚焦區段標題。沿用後端缺件與現有 0.01 容差。 | 用「兩欄皆有值但合計 90」及「一欄空白」各驗一次。前者清楚提示差 10 個百分點，後者能直達真正空欄；調為 100 後即時提示更新，存課重讀後與 readiness 一致。 |
| **非常時期仍是逐日選單**。視窗用 `slotsEditor(permanent.weekly_slots,"exception")`；開始、結束標籤與「移除」在 `.custom-activity-times` 的起點對齊，舊週時段移除鈕仍在此處。見 `planner-views.js:156–188`、`planner-settings.js:9–48`、`styles.css:808–809`。 | 可共用 3-2 的格線操作與區間轉換，但給視窗獨立草稿和容器，不直接借用平常頁的 `state.weeklyEdits`。若先保留選單，先將「移除」對齊選單底邊。保留起迄、上限、完整雙週表比較與長視窗捲動。見 `planner-settings.js:147–203`、`planner-views.js:144–175`。 | 從短缺草稿開窗，先看見平常時段，能改半小時與 24:00、預覽立即更新；取消後永久規則原封，日期重疊可原位修，儲存後有效期內取代、到期恢復。重排失敗再試只送 decision，沒有第二筆限期規則。 |
| **私人補充何時開放（產品）**。程式與裝置資料仍在，開關為 false，初排 payload 只有帳號與範圍。見 `app.js:179–181,484–496,739–750,1696–1703`。 | 維持隱藏；和排程器負責人先決定文字／圖片如何成為規劃輸入、如何呈現用途，確定契約後才恢復原卡片。 | 現階段驗收 3-3 無補充入口、既有裝置資料可保留。若日後開放，以一筆補充從 UI 走到正式規劃輸入並能驗證其用途，再啟用旗標。 |
| **viewer 開發頁去留（產品）**。`/` 仍供 viewer，`/planner/` 是 PWA；原報告提出的「單科重產」「排程依據」已在 PWA。見 `doc/report-2026-12-02.md:82`、`src/server.ts:25–46,101–124`、`app.js:1601–1605,1762`。 | 與排程器負責人決定保留開發入口或退役；先對照 viewer 的讀寫操作及測試依賴，再決定首頁導向、開發入口與說明。 | 從正式入口可完成選課、生成、讀依據、回報、調整與單科重產。若保留，能區分使用者／開發入口；若退役，一併更新根路徑、啟動提示、使用文件及目前開 viewer 的 E2E。見 `scripts/dev.mjs:73–77`、`frontend/test/workflow.spec.js:204–227`。 |
| **本次讀碼發現：手機導覽缺少目前頁的可讀狀態**。桌機導覽有 `aria-current="page"`，手機只切換 `.active`。見 `app.js:218–224,246–258`。 | 手機 `.nav-btn` 沿用桌機的條件屬性；可見文字與原版面維持現狀。 | 在手機依次切換今日、計畫、課程、進度，每次可見導覽恰有一個 `aria-current="page"`，與藍色作用中按鈕及畫面一致。 |
| **本次讀碼發現：剪貼簿失敗時沒有手動取回帳號的入口**。帳號區僅提供複製鈕與用來輸入另一帳號的密碼欄，失敗要求允許剪貼簿。見 `planner-settings.js:392–397`、`app.js:1636–1641`。 | 在原位錯誤旁提供使用者主動展開的「手動複製」與唯讀可選取欄。平時繼續收合，維持代碼不出現在一般頁面的設計。 | 模擬剪貼簿遭拒，使用鍵盤能手動複製並到另一 context 切回同帳號；收合後主畫面與 toast 均不顯示代碼。 |

## 9. 注意事項與容易踩到的陷阱

- **舊畫面先查版本與來源。** 檢查是否開在 Node 的 `/planner/`，是否漏升某一個 URL，是否仍由舊 SW 控制。新 JS 檔也要加入 Node 的 `plannerAssets` 才能從 3000 正常載入。其他來源或只開靜態 HTML 無法提供整套同源 API。見 `src/server.ts:39–46,92–116`、`planner-api.js:3–7`、`sw.js:1–7,21–27`。
- **Windows 路徑與記憶體。** 從 repo 根目錄執行指令，空白路徑加引號；dev 會找 `python`、`py -3`、`python3`，但整合測試支援程式直接啟動 `python`，E2E 也固定了 Edge 執行檔位置。低記憶體環境避免同時開多個 Codex／Edge 或並跑三套測試；先確認環境符合再跑第 6 節。見 `scripts/dev.mjs:42–48,62–67`、`test/support/release.mjs:19–29`、`frontend/test/browser.mjs:10–25`、`doc/report-2026-12-02.md:5–7`。
- **課程資料只有一個維護入口。** UI 將修改交給 Ryan 的 API，讓服務保存人工覆核值、重新計算 `readiness`；排程器依此略過不可排課，缺舊欄位時提供重審提示。UI 要從 planning-input 重讀可排清單。已成功 PUT、重讀失敗時，只重試讀取；已有 `committed` 分支可沿用。見 `syllabus_extracting/personal_course.py:320–358`、`syllabus_extracting/course_preparation.py:404–447`、`src/syllabus-source.ts:40–59`、`app.js:1261–1265,1294–1298,1319–1332`。
- **同一任務可以跨多段。** 依照 server 的 task_id／block_id 串接畫面。回報後以 latest 同步；要重排剩餘任務就走 adjust，重新初排會呼叫 AI 產生任務。資料快照、日期覆寫及隱藏時段都需能往返儲存。見 `planner-workflow.js:53–69,100–108`、`src/server.ts:139–149,223–236`、`frontend/test/step3.spec.js:65–68,107–116`。

延伸閱讀：啟動與操作見[前端說明](../frontend/README.md)，模型介面見[分析引擎說明](../frontend/ANALYSIS_ENGINE.md)，完整排程資料形狀見[介面規格](interface.md)。[架構圖](architecture.md) 的更新註記在 `doc/architecture.md:5–10`，讀舊圖時以該段與現行路由為準；更早的「服務中斷切 mock」與「瀏覽器測試尚未完成」分別由 `planner-workflow.js:203–225` 與 `frontend/test/workflow.spec.js:7–17` 等現行實作取代。
