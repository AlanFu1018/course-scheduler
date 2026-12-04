# 學習規劃模組

1 GB Linux VM 可直接載入 GitHub Actions 建好的映像，使用 Docker Compose 啟動。可透過 SSH 通道測試，或使用 Tailscale Funnel 的 `.ts.net` 網址對外提供 HTTPS。見 [Linux VM 部署](deploy/README.md)。

## 快速開始

需要 Node.js 24 以上及 Python 3.10 以上。從專案根目錄操作。

1. 開啟 `.env`。首次下載若缺少此檔，請複製 `.env.example` 為 `.env`。課綱擷取使用 `GROQ_API_KEY`。產生計畫可使用同一把金鑰或 `GEMINI_API_KEY`。
2. 執行 `npm run dev`（PowerShell 也可用 `npm.cmd run dev`）。它會啟動兩個服務。已填 Groq 金鑰且 Python 缺少 SDK 時，首次啟動會用 pip 將套件安裝到專案的 `.local/`。
3. 開啟 [讀書規劃器](http://127.0.0.1:3000/planner/) 選課、覆核課綱、設定讀書時段並產生計畫。按 Ctrl+C 即可停止兩個服務。

同一個網址下，`/` 是排程檢視頁，`/review` 是獨立課綱覆核頁。三個介面請使用相同的使用者 ID。課綱與設定共用 `SYLLABUS_DB_PATH`，Python 會在首次使用時建檔。只開排程器與 viewer 可執行 `npm start`。

團隊在 `config/llm.yaml` 設定初排及單科重產可用的供應商與模型。預設 `auto` 依 `fallback_order` 先試 Gemini 再試 Groq，略過停用或沒有金鑰的供應商。若只要一家，將 `planner.provider` 改成 `gemini` 或 `groq`。金鑰只放本機 `.env`。修改設定後重啟，啟動訊息會列出實際可用的順序與模型。

單次執行可用 `PLANNER_LLM`、`GEMINI_MODEL`、`GROQ_MODEL` 覆寫 YAML 對應值。若既有 `.env` 已填這三項，想採用團隊設定時請移除或註解。`LLM_CONFIG_PATH` 可指定其他檔案。找不到檔案時使用內建預設，讀到無效設定時會指出檔名與欄位並停止啟動。

## 文件索引

- [系統設計](doc/design.md) — 模組分工、資料流、排程與調整規則、已知問題。
- [前端介面參考](doc/interface.md) — 本機啟動、HTTP 路由、回應欄位與操作流程。
- [串接討論清單](doc/diff.md) — 依規格分類的待決定事項、依分工原則已定案的項目，以及非關鍵分歧的處理方式。
- [交接文件](HANDOVER.md) — 開發決策、分支狀況與後續工作。
- [資料格式模板](doc_template/) — 課綱、個人課程、學習狀態、計畫與任務的 JSONC 範例。

測試帳號 `u_0001` 的八門課使用 `test/data/我的課表.png` 的上課時段，課號、教學進度、評量與學習狀態是模擬資料。日期預填學期第一週，可自行調整。模型依目標成績、掌握度、難度與學習速度估時。可用分鐘數、行事曆的私密訂閱網址與原始事件保留在本機。程式不會要求模型為了配合容量縮短估時。

## 本機完整流程

### 用測試課綱從規劃頁走一遍

從專案根目錄執行以下指令。種子腳本只讀取 `test/data`，無需連線中央大學或設定 Groq 金鑰。首次產生計畫仍需在 `.env` 設定所選供應商的金鑰。

```sh
python scripts/seed_syllabus_db.py --reset
SYLLABUS_DB_PATH=.local/syllabus-test.sqlite3 npm start
```

PowerShell 的啟動方式是先執行 `$env:SYLLABUS_DB_PATH = '.local/syllabus-test.sqlite3'`，再執行 `npm.cmd start`。腳本預設建立帳號 `u_0001`；再次加上 `--reset` 會還原該帳號的測試課程與學習狀態。歷次計畫另存在 checkpoints 資料庫，重設後請重新產生計畫。

1. 開啟 `http://127.0.0.1:3000`，確認頁首顯示「資料來源：課綱資料庫」。輸入 `u_0001` 並按「載入資料」。「資料不完整」會列出缺少起訖日期的測試課程，以及計算機網路缺少日期的練習一。
2. 選擇測試學期（2026-09-07 至 2026-12-25）內涵蓋今天的日期範圍，讓漏做檢查有過去的時段，也讓重排有未來的時段。例如在 11 月 29 日測試可選 11 月 23 日至 12 月 6 日。勾選一門課後按「產生計畫」。若出現「時間不足」，可按「接受，低優先度任務留在待排」儲存計畫。
3. 在一項有章節的學習任務展開「回報完成」，選整個任務或單一時段，填實際分鐘、難度與理解程度。勾選「需要再複習」並送出，即可看到更新後的速度係數、需複習章節、新增的複習任務及重排原因。
4. 按「檢查錯過的時段」查看已過時且未回報的時段與任務，再按對應結果的「依回饋重新排程」。若仍有時間缺口，接受待排即可查看新版計畫。已過期限的錯過任務也可選擇跳過或延後期限。

### 用實際課綱

從今日行程或週計畫點開讀書時段，表單會預填該段分鐘數。按「確認已完成這一段」可回報該時段。要記錄整項任務的進度，可在難度與理解程度下方調整「整項任務累計完成度」，例如從 45% 調到 60%，再按「紀錄進度」。按「改成回報整項任務」會先填入 100%，按「確認已完成整項任務」才會儲存並釋出尚未開始的未來時段。

1. 依快速開始啟動服務。在 `/planner/` 確認使用者 ID，設定每週讀書時段。也可直接開啟[課綱覆核頁](http://127.0.0.1:3000/review)。
2. 查詢課程後，覆核開課與結束日期、評量日期及配分，設定熟悉度、難度與目標成績，再儲存個人課程。
3. 在 PWA 產生計畫，或在[排程檢視頁](http://127.0.0.1:3000/) 輸入同一個 `user_id`，按「載入資料」，選擇課程有效期間內的日期與課程後按「產生計畫」。若出現「資料不完整」，回到覆核頁依提示補資料。
4. 完成任務後，可直接在規劃頁回報、檢查錯過的時段並重排。若使用 PowerShell，也可執行以下範例。將帳號改成第一步使用的 ID，從清單選取實際完成的任務，填寫實際分鐘數、難度與理解程度。回報會更新該科的學習速度與章節掌握度。回到規劃頁按「依目前狀況重新排程」即可使用新狀態。

```powershell
$userId = 'u_0001'
$api = 'http://127.0.0.1:3000/api'
$plan = Invoke-RestMethod "$api/plans/latest?user_id=$userId"
$plan.tasks | Select-Object task_id, title, status
$taskId = Read-Host '已完成的 task_id'
$body = @{ user_id = $userId; actual_minutes = 45; difficulty = 3; understanding = 4 } | ConvertTo-Json
Invoke-RestMethod "$api/tasks/$taskId/completions" -Method Post -ContentType 'application/json' -Body $body
```

## 模組串接

- 後端依序使用 `SYLLABUS_DB_PATH`（正式 2.0 SQLite）、`PLANNING_DB_PATH`（舊版 SQLite）、預設的 Ryan 課綱 DB。測試程序可顯式設定 `NODE_ENV=test` 載入 `test/data`。個人資料格式見 `doc_template/`，正式資料表定義見 `syllabus_extracting/storage.py`。可從 `src/syllabus-source.ts` 匯入 `syllabusDbPlanningSource(db)`。
- 其他模組可直接使用 `src/data.ts` 的 `sqlitePlanningSource(db)` 或 `filePlanningSource(paths)`，再把 `load(userId)` 的回傳值交給 `src/planner.ts` 的 `generateInitialPlan(input, scope, llm)`。直接呼叫時預設在記憶體執行；要保存草稿與批次進度，可參照 `src/server.ts` 傳入 `checkpointRun`。
- 檢視頁由 `viewer` 提供。規劃 API 是 `POST /api/plans`，接收 `{ user_id, scope: { from, to, course_keys } }`。日期使用 `YYYY-MM-DD`，空的 `course_keys` 代表該使用者在範圍內的所有啟用課程。完成的計畫包含 `schedule`、`tasks` 和 `schedule_blocks`。
- AI 先分析整段期間的每週重點，再以兩個日曆週為一批產生任務。任務內容、重點對應或期限違規時，程式請模型修正一次。所有批次完成後，後端才核對各日期區間的總需求與共用容量。通過檢查後，由後端依截止日與優先度安排時段，必要時提前預習。實際排程還須滿足每段長度與休息限制。只有完整排入的任務才會輸出時段。
- 介面透過 `GET /api/planning-progress?user_id=…` 顯示批次進度。429 與 503 會參考服務端建議時間並退避重試最多三次。在 `auto` 模式下，服務重試耗盡或日配額不足會改試備援，同一輪規劃至少 60 秒後才會再試該服務。Groq 的分鐘配額不足時會依回應標頭等待。錯誤訊息會區分本機設定的單次輸入上限和供應商回報的 HTTP 413。
- 若規劃中斷，保留 `.planning-checkpoints.sqlite`，用相同帳號、日期、課程、學習資料及模型設定再按「產生計畫」。程式會沿用已儲存的批次與分組，成功後清除該次暫存。

`npm test` 使用暫存 SQLite、檔案替身和固定的模型回應，可在沒有金鑰時執行。

## 時間不足時如何決定

若整段期間的時間不足、有超載區間或任務沒有可排日期，`POST /api/plans` 會在排程前以 HTTP 200 回傳 `status: "needs_decision"`、`draft_id`、`scope`、全部待排的 `tasks`、`overall`、`short_term` 及中文摘要 `message`。兩種缺口可同時出現。草稿及其任務重點儲存在本機 `.planning-checkpoints.sqlite`。使用預設資料來源時，可在 `test/data/3_user_state.json` 編輯學習設定。

- **整體時間不足**　整段規劃期間的需求超過容量，或有至少 28 個日曆天（含首尾）的超載區間時，`overall` 會列出整段期間的分鐘數及長區間的缺口。例如學期總時間夠用時，整段的 `missing_minutes` 為零，仍可在 `intervals` 看到較早期限的缺口。其餘情況下 `overall` 為 `null`。請依 `adjust_regular_time.weekly_extra_minutes` 增加每週可用時間。若 `raise_daily_max_to` 有值，沿用現有時段並將平常規則的每日上限至少提高到該值即可補足整體缺口。可複製建議的 `availability_rule` 修改學習設定中原本的規則。若期間內有多條平常規則，各自保留原有效日期與時段。若只提高上限仍不足，請擴充每週時段並確認每日上限足夠。
- **短期時間不足**　`short_term` 列出少於 28 天的超載區間、各科所需分鐘數及建議，沒有短期缺口時為空陣列。若整段期間也不足，另列起始可排日較晚或每週平均缺口較大的短區間；沒有可排日期的任務也會列出原因。若 `add_time` 有值，請新增該區間的非常時期規則。同日有多條有效規則時，起日較晚者優先；同起日採用最後加入的規則。若其中的 `raise_daily_max_to` 是 `null`，還需依 `extra_minutes_per_day` 擴充規則中的 `weekly_slots`。若日期限制使加開時段不可行，`add_time` 為 `null`。衝刺任務也可能有 `extend_exam_buffer` 建議，可將考前保留期延長至能補足該區間的最少天數（最多 21 天）。儲存時段或保留期設定後，按「我已調整學習設定，重新排程」。
- **接受待排**　按「接受，低優先度任務留在待排」。排程器沿用原估時，在超載區間優先保留高優先度任務，並在待排任務記錄原因。
- **降低目標成績**　在學習設定的資料來源調整相關課程的 `target_grade`，再按「產生計畫」。這會重新呼叫 AI，依新目標產生任務。

重新排程及接受待排使用 `POST /api/plans/drafts/{draft_id}/decision`，JSON 請求為 `{ "user_id": "u_0001", "action": "reschedule" }` 或將 `action` 設為 `"accept_pending"`。兩者都重新讀取目前設定、沿用已產生的任務，無須呼叫 AI。`reschedule` 若仍有缺口，以相同草稿 ID 回傳更新後的數字。成功排程會沿用原計畫 ID 與建立時間，儲存完整計畫和各階段資料，並刪除草稿。草稿不存在或屬於其他帳號時回傳 HTTP 404。

## 依目前狀況重新排程

有計畫後可按「依目前狀況重新排程」，或呼叫 `POST /api/plans/latest/adjust`，傳入 `{ "user_id": "u_0001" }`。完成回饋或漏做檢查回傳 `reschedule.needed` 時，可將其中的 `trigger` 和 `trigger_ref` 一併送到 `reschedule.endpoint`。尚無計畫時回傳 HTTP 404。

調整流程不呼叫 AI。程式從使用者時區的今天排到原計畫結束日，沿用任務 ID、完成紀錄與自動加入的複習任務。它依目前速度、難度與章節掌握度更新估時，扣除已完成的比例與已鎖定時段，並保留已完成時段。完成重排時會儲存新版本，將原計畫標為 `superseded`，可從新版本的 `supersedes` 查回原計畫。

若時間不足，回應會帶有 `needs_decision` 草稿。調整可用時間後，使用同一個草稿決定端點送出 `reschedule`，或用 `accept_pending` 接受待排。程式會重新讀取原計畫的最新回饋與目前設定。原計畫已被其他版本取代時，草稿決定會回傳 HTTP 409。

- `POST /api/tasks/{task_id}/skip` 接收 `{ "user_id": "u_0001" }`，將最新計畫中尚未完成的任務標為跳過，並取消它後續的已排時段。
- `POST /api/tasks/{task_id}/extend` 另需 `deadline`（YYYY-MM-DD），用於已過截止日的錯過任務。新期限須介於今天與課程結束日之間。成功後任務變為待排，按重新排程即可安排。兩個端點均回傳更新後的任務。

重排、跳過及延期均可使用測試程序的 fixtures，變更保存在本機 checkpoints 資料庫。完成回報需設定 `SYLLABUS_DB_PATH` 或 `PLANNING_DB_PATH` 才能保存個人學習狀況。

## 歷次計畫

完成的計畫和三階段資料存入本機 `.planning-checkpoints.sqlite`，以使用者 ID 和計畫 ID 查詢。頁面重新整理會載入最近一次成功的計畫。以下唯讀端點均需傳入 `?user_id=…`。

- `GET /api/plans` 列出歷次計畫 ID 與建立時間。
- `GET /api/plans/latest` 與 `GET /api/plans/{plan_id}` 讀取完整的最終排程、任務與時段。
- `GET /api/plans/{plan_id}/stages` 讀取逐週分析、各任務批次（含重點對應與核算估時）、由計畫 notes 產生的 placement_batches（含日期、摘要與待排原因）。最終可執行時段以完整計畫的 `schedule_blocks` 為準。
