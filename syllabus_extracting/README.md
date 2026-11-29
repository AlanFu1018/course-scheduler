# 中央大學課綱與個人課程

輸入學期與課程序號，程式讀取中央大學公開課綱及課程查詢結果，呼叫 Groq 整理教材、評分、評量與逐週進度。所有新資料只存於 `data/course_scheduler.sqlite3`。資料庫會自動建立；舊 JSON 不匯入、不讀取，也不由程式刪除。

資料採 2.0 格式，詳見 `doc_template/1_syllabus_analysis_v2.jsonc`、`2_course.jsonc`、`3_user_state.jsonc`。資料庫的 `syllabus_analyses` 以學期與課程序號查找最新分析；`users`、`courses`、`user_course_states` 分別儲存使用者設定、個人課程與各課學習狀態。API 對網頁仍回傳原有 JSON 形狀，使用者狀態為 `{user, user_courses}`。

## 執行

需要 Python 3.10+。先執行 `python -m pip install groq` 並設定 `GROQ_API_KEY`，然後在本目錄執行：

```powershell
python extract.py --semester 1151 --serial-no 52016
python web.py
```

網頁位於 `http://127.0.0.1:8765`。以測試使用者 ID 進入，首次登入須設定至少一格每週讀書時段。查詢課程後可覆核分析並儲存個人課程；首次儲存時，課程及該課學習狀態會在同一筆資料庫交易中寫入。熟悉度、難度、目標成績預設為 2、4、85；新課速度為 factor 1、samples 0，章節掌握度為空。測試登入沒有密碼驗證。

同一服務的 `http://127.0.0.1:8765/planner/` 提供 PWA。本機 PWA 採用獨立的瀏覽器識別，首次儲存時由 `PUT /api/v1/planner-user-state` 建立每週七天全天可讀的設定。重試時保留已存在的使用者狀態。課程搜尋回傳的 `sessions` 由原始節次解析，可供 PWA 依課表格篩選。新分析的課程鍵包含課程序號，重新擷取舊分析時沿用原有的課程鍵。

同一課程重新擷取會更新共用分析，但不直接修改個人課程。網頁提示分析已更新；使用者確認重新覆核並儲存後，個人課程才改用新分析。

CLI 預設模型為 `openai/gpt-oss-20b`，可用 `--model` 覆寫。Groq 格式或內容驗證失敗時，會帶錯誤原因再生成最多 3 次；四次都失敗則報錯，且不覆寫既有分析。HTTP 429 會依 Groq 提供的等待時間自動重試最多 3 次；其他網路或權限錯誤不重試。單次請求的輸出上限為 7600 tokens，以降低免費方案的 HTTP 413 風險。

## 資料規則

- `sources` 保存課綱與課程查詢列的網址、擷取時間、內容 hash；hash 與課程識別由程式產生，教師姓名保留網站原文。
- 上課節次由程式依[中央大學官方節次表](https://pdc.adm.ncu.edu.tw/Course/course/COUR_U.pdf)轉換。`Mon234/E6-A204` 代表週一 `09:00–11:50`；原文保留在 `sessions_raw`。缺少或無法辨識時給警告，不猜時間。
- 授課內容或進度欄明寫的週次標 `confirmed`；只在評量欄提及「第 9 週期中考」不等於第 9 週授課主題已公布。根據主題及授課週數補齊的週次標 `estimated`，僅供讀書規劃。若有 11 個主題、16 週，主題依序均勻分配，跨週只加（1）、（2）標號。
- 沒有可靠來源的日期、教材章節、評分比例與評量事項不編造；日期與章節陣列可留空。
- 模型若在教材章節清單為空時仍產生評量或每週的章節 ID，程式會清空無法確認的引用；評量本身仍保留。若有教材章節清單，仍須通過章節引用驗證。

修改後執行 `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v`。現有測試使用暫存 SQLite 與離線模擬，仍需有 Groq key 的 NCU 實際驗證。Python 3.13 若遇到網站憑證缺少 Subject Key Identifier，程式只對 `cis.ncu.edu.tw` 關閉額外的嚴格 X.509 檢查，其餘憑證驗證仍啟用。
