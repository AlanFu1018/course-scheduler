# 課綱與個人課程交接

目前流程：查詢中央大學課程 → 取得或沿用共用課綱分析 → 使用者覆核 → 儲存個人課程。正式身分驗證、排程與遠端 UI 尚未完成。介面 `../review.html` 僅透過 `../web.py` API 操作資料。

`../storage.py` 是唯一持久化入口，SQLite 位於 `../data/course_scheduler.sqlite3`。四個表為 `syllabus_analyses`（學期＋序號）、`users`（user_id）、`courses` 與 `user_course_states`（user_id＋course_key）。每列保存完整 2.0 JSON，並把查找鍵分欄。新課的個人課程與學習狀態使用同一筆交易寫入。程式不讀、不匯入、不刪除舊 JSON；不要再新增檔案儲存分支。

`../extract.py` 是 CLI 與分析核心，`../personal_course.py` 處理查詢、沿用分析、覆核驗證，`../user_state.py` 處理使用者狀態。API 的分析與課程回應維持 2.0 JSON；使用者狀態回應維持 `{user, user_courses}`。使用者第一次登入需設定每週讀書時段；新課熟悉度／難度／目標成績預設 2／4／85，速度 factor 1、samples 0，章節掌握度為空。

再次擷取會更新同一門課的共用分析。原有個人課程和修改維持原狀；`/api/v1/user-courses/status` 提示分析是否更新，使用者按重新覆核時從 `/api/v1/user-courses/draft` 取得新草稿，確認儲存後才改用新來源。未確認時仍可編輯自己的舊課程。

課綱的 `sources` 有課綱及課程查詢列，各自的 hash 由程式計算。`sessions_raw` 由程式依[官方節次表](https://pdc.adm.ncu.edu.tw/Course/course/COUR_U.pdf)轉換，無法辨識則警告。搜尋結果的 `00001` 與課綱頁的 `1` 以數值比對，避免前導零造成誤判。

Groq 整理教材、評分、評量及逐週主題；授課進度欄明寫週次才為 `confirmed`，評量欄提及考試週不算授課進度。補齊週次為 `estimated`。若教材章節清單為空，模型產生的評量及逐週章節 ID 會被清空，評量本身保留。不要編造日期、教材章節、評分比例或評量。格式或驗證失敗最多再生成 3 次；HTTP 429 依服務建議等待後另行重試最多 3 次。輸出上限 7600 tokens，以降低 HTTP 413 風險。

修改後執行 `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v`。測試使用暫存 SQLite 和離線模擬，不能取代 NCU 與 Groq 的實際驗證。不要提交 API key、產生的資料庫或使用者資料；舊 JSON 可能仍受 Git 追蹤，提交前檢查變更。
