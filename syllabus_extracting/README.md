# 中央大學課綱與個人課程

輸入學期與課程序號，程式讀取中央大學公開課綱及課程查詢結果，呼叫 Groq 整理教材、評分、評量與逐週進度。程式會自動建立 SQLite 資料庫，依下列順序選用第一個非空路徑：

1. 環境變數 `NCU_SYLLABUS_DB`，相對路徑以 Python 的工作目錄為準。
2. 環境變數 `SYLLABUS_DB_PATH`，與 Node 共用，相對路徑以儲存庫根目錄為準。
3. 預設使用本模組下的 `data/course_scheduler.sqlite3`。

舊 JSON 不匯入、不讀取，也不由程式刪除。

資料採 2.0 格式，詳見 `doc_template/1_syllabus_analysis_v2.jsonc`、`2_course.jsonc`、`3_user_state.jsonc`。資料庫的 `syllabus_analyses` 以學期與課程序號查找最新分析；`users`、`courses`、`user_course_states` 分別儲存使用者設定、個人課程與各課學習狀態。API 對網頁仍回傳原有 JSON 形狀，使用者狀態為 `{user, user_courses}`。

## 執行

需要 Python 3.10+。先執行 `python -m pip install groq` 並設定 `GROQ_API_KEY`，然後在本目錄執行：

```powershell
python extract.py --semester 1151 --serial-no 52016
python web.py
```

網頁位於 `http://127.0.0.1:8765`。以測試使用者 ID 進入，首次登入須設定至少一格每週讀書時段。查詢課程後可覆核分析並儲存個人課程；首次儲存時，課程及該課學習狀態會在同一筆資料庫交易中寫入。熟悉度、難度、目標成績預設為 2、4、85。每門課的速度（`speed`）與章節掌握度（`chapter_mastery`）由 Node 排程器存於 `.planning-checkpoints.sqlite` 的 `learning_states` 表。修改偏好時，本模組會原樣保留舊紀錄中的這兩個欄位。測試登入沒有密碼驗證。

同一服務的 `http://127.0.0.1:8765/planner/` 提供 PWA。本機 PWA 採用獨立的瀏覽器識別，首次儲存時由 `PUT /api/v1/planner-user-state` 建立使用者設定；未指定 `weekly_slots` 時預設每天 08:00–23:00 可讀，之後可在設定中修改。重試時保留已存在的使用者狀態。課程搜尋回傳的 `sessions` 由原始節次解析，可供 PWA 依課表格篩選。課程鍵為「學期_課號」，例如 `115-1_CE3007-A`；中央大學的課號已含班別字尾。重新擷取時沿用資料庫中原有的課程鍵。

同一課程重新擷取會更新共用分析，但不直接修改個人課程。網頁提示分析已更新；使用者確認重新覆核並儲存後，個人課程才改用新分析。

CLI 預設模型為 `openai/gpt-oss-20b`，可用 `--model` 覆寫。Groq 回傳格式有誤或評分類別配分不完整時，最多帶原因再生成 3 次，並保留可用的分析。四次皆無可用 JSON 物件才顯示「課綱分析失敗：AI 回傳格式不符，請重試」，既有分析仍在。HTTP 429 依 Groq 提供的等待時間重試最多 3 次，其他網路或權限錯誤另行回報。單次輸出上限為 4600 tokens，遇到 HTTP 413 時依訊息縮小上限重試一次。

## 可讀時段與生活行程

覆核頁編輯 `user.availability[0]` 的平常時段與讀書參數。這條永久規則的 `valid_from`、`valid_to` 都是 null。非常時期可在後面新增規則，兩個日期皆須填 YYYY-MM-DD，含首尾日，各期間不可重疊。該期間使用限期規則的完整每週時段表與四項參數，期滿後恢復平常設定並保留歷史規則。每條規則至少要有一格，時段以 30 分鐘為單位，同日不可重疊，24:00 僅可作為結束時間。

每週固定的生活行程從 `weekly_slots` 扣除。單次行程用 `user.date_overrides` 列出當天所有剩餘時段，同樣使用半小時格線。每個日期只可出現一次，例如 `{"date":"2026-12-05","slots":[]}` 表示整天無法讀書。v1 不提供 ICS 匯入。

透過 `GET /api/v1/user-state?user_id=...` 取得完整狀態，修改後以 `{user_id,state}` 送回 `PUT /api/v1/user-state`。覆核頁儲存平常時段時會保留限期規則及單日覆寫。

退選時，在 `state.user_courses` 找到對應的 `course_key`，將該筆的 `active` 設為 JSON 布林值 `false` 後送回完整狀態。重新修讀時將同一筆改為 `true`。覆核頁也可在「修改使用者狀態」取消或勾選「修讀中」後儲存。兩種操作都保留課程紀錄，既有的 `speed` 與 `chapter_mastery` 欄位皆為唯讀。

## 資料規則

- `sources` 保存課綱與課程查詢列的網址、擷取時間、內容 hash；hash 與課程識別由程式產生，教師姓名保留網站原文。
- 上課節次由程式依[中央大學官方節次表](https://pdc.adm.ncu.edu.tw/Course/course/COUR_U.pdf)轉換。`Mon234/E6-A204` 代表週一 `09:00–11:50`；原文保留在 `sessions_raw`。缺少或無法辨識時給警告，不猜時間。
- 授課內容或進度欄明寫的週次標 `confirmed`；只在評量欄提及「第 9 週期中考」不等於第 9 週授課主題已公布。根據主題及授課週數補齊的週次標 `estimated`，僅供讀書規劃。若有 11 個主題、16 週，主題依序均勻分配，跨週只加（1）、（2）標號。
- 配分可直接核對類別的原文百分比。同類別的加總或倍數（如兩次 25% 共 50%）標為 `estimated`，算式記入依據與提醒。無法核對的配分、評量日期或週次留空，章節範圍保留有效的引用。已知配分總和有誤時保留各項與合計提醒。若原文明列本課及另一實習課各自完整的配分，本課採用自己的評分表，實習資料保存在共用分析的 `related_rubric`。
- 已知授課週數但沒有逐週進度時，按週數均分可核對的課綱主題。模型的跨週標號、順序或分配有誤均可修復，先前的生成錯誤不影響修復。沒有可用主題時以「第 N 週課程內容（課綱未列週次主題）」代替。推估週次附依據與覆核提醒。

## 學期日期與排程就緒狀態

在課程覆核頁填寫該學期開始日，可按「儲存學期日期並預覽」檢查推估結果，再儲存個人課程。學期日期屬於帳號設定，也可透過 `PUT /api/v1/user-state` 更新 `state.user.semesters`。例如 `{"115-1":{"start_date":"2026-09-07","end_date":null}}`。結束日可留空，預設為開始日起算 18 週的最後一天。

`personal_course.prepare_course(course, state)` 回傳獨立副本。建立個人草稿與存檔時，Python 依以下規則補值。

- 依課程鍵選取學期，補上開課日。以最後編號的授課週 N 計算結束日（開課日加 N 週減 1 天），最晚至學期結束日。沒有編號週次時採用學期結束日。每週日期為開課當週週一起算的第 w 週，從週一至週日。
- 若僅一個類別缺少配分，可用 100% 扣除其餘已知類別補值。各類別扣除已知的單項配分後，由同類別中缺配分的評量均分餘額。期中、期末、考試、測驗等類別缺對應評量時，建立一筆有穩定 ID 的考試，沿用類別配分，範圍留空。
- 已知評量日期時以日期校正週次。缺日期時優先採用已知週次，否則第 i 次期中考排在第 `round(N*i/(k+1))` 週，其他考試排在第 `round(N*i/k)` 週（各組共 k 次，i 從 1 起算，最早第 1 週）。期末考與其他評量排在末週。日期取該週最早的上課日，無上課時段時取週一。存檔時以伺服器的學期課程目錄時段為準，缺該班別時採用共用分析的時段。
- 推估值標為 `estimated` 並附繁體中文依據。起訖日及週日期範圍維持既有格式，其依據分別位於 `start_date_meta`、`end_date_meta`、`weekly_schedule[].date_range_meta`。人工修改標為 `user_supplied`。週次校正保留原日期依據，校正理由記在 `date.week_meta`。

`courses.data_json.readiness` 記錄 `plannable`、逐欄的 `missing` 提示及 ISO 8601 的 `checked_at`。可排程的課程需有起訖日、完整且合計 100%（容差 0.01）的評分類別、每項評量的配分與課程期間內的日期，以及每週日期範圍與主題或章節。推估值可用來排程。覆核頁會顯示需要補填的欄位。

從儲存庫根目錄執行下列指令可替既有資料補值並寫回就緒狀態。第一個指令處理全部帳號，第二個限單一帳號。重新檢查只補缺值並校正評量週次。

```powershell
python syllabus_extracting/personal_course.py --recheck
python syllabus_extracting/personal_course.py --recheck --user demo_user
```

修改後執行 `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v`。現有測試使用暫存 SQLite 與離線模擬，仍需有 Groq key 的 NCU 實際驗證。Python 3.13 若遇到網站憑證缺少 Subject Key Identifier，程式只對 `cis.ncu.edu.tw` 關閉額外的嚴格 X.509 檢查，其餘憑證驗證仍啟用。
