# 學習規劃模組 交接文件

最後更新：2026-11-29

`release/v1` 整合學習規劃模組與 Ryan 的課綱模組，以課綱模組的 2.0 SQLite 為正式資料來源。v1 的目標是本機單人使用，PWA 尚未合併。

### 文件索引

| 文件 | 用途 |
|---|---|
| [README.md](README.md) | 啟動、設定與本機操作流程 |
| [doc/design.md](doc/design.md) | 資料流、排程規則與設計原因 |
| [doc/interface.md](doc/interface.md) | API、欄位與前端操作順序 |
| [doc/diff.md](doc/diff.md) | 各模組的差異與待討論事項 |
| [doc_template/](doc_template/) | 資料格式規格與範本 |

---

## 1. 這個模組做什麼

根據課綱（每週進度、評量）、個人學習狀況（熟悉度、難度、目標成績、速度、章節掌握度）和可用時間，產生指定期間的讀書任務與時段。使用者回報完成狀況後，依實際速度和理解程度調整後續計畫。

```
課綱 2.0 SQLite（個人課綱、學習狀況、可用時間）
        │
        ▼
 ① Gemini 逐週分析學習重點（outline）
 ② Gemini 每兩週一批產生任務與估時
        │
        ▼
 ③ 程式檢查時間夠不夠 ──不夠──► 停下來請使用者決定（加開時段／降低目標／接受待排）
        │夠
        ▼
 ④ 程式排時段（依截止日、優先度；不呼叫 Gemini）
        │
        ▼
     計畫（schedule + tasks + schedule_blocks）
        │
        ▼
 ⑤ 使用者回報完成 ──► 速度與章節掌握度寫回課綱 DB 的 user_course_states
        │
        ▼
 ⑥ 依目前狀況重新排程（generateAdjustedPlan；不呼叫 Gemini）
```

Gemini 只負責「理解內容」（①②），程式核算分鐘數、檢查缺口並排時段。完成回報、漏做或修改設定後，都可用⑥重排。

---

## 2. 如何執行

從專案根目錄執行，需要 Node.js 24 以上。初次產生計畫前，將 `.env.example` 複製為 `.env`，填入 `GEMINI_API_KEY`。選好來源後執行 `npm start`，開啟終端機顯示的網址。

| 模式 | 來源與操作 |
|---|---|
| 測試檔案（fixtures） | 不設兩個 DB 路徑，讀取 `test/data/`，帳號為 `u_0001`。可產生計畫與重排，完成回報需要可寫入的 DB。 |
| 測試用 2.0 DB | 執行 `python scripts/seed_syllabus_db.py --reset` 還原測試帳號 `u_0001` 的課程與學習狀態，再於 `.env` 設定 `SYLLABUS_DB_PATH=.local/syllabus-test.sqlite3`。 |
| Ryan 的實際課綱 DB | 在 `syllabus_extracting/` 安裝 `groq`、設定 `GROQ_API_KEY`，執行 `python web.py`。到 `http://127.0.0.1:8765` 覆核並儲存課程；規劃端在根目錄的 `.env` 設定 `SYLLABUS_DB_PATH=syllabus_extracting/data/course_scheduler.sqlite3`，使用同一帳號。 |

讀取順序：`SYLLABUS_DB_PATH` → `PLANNING_DB_PATH`（舊版 SQLite）→ 測試檔案。續跑進度、草稿與歷次計畫另存於 `.planning-checkpoints.sqlite`。[本機完整流程](README.md#本機完整流程)

| 離線測試（根目錄執行） | 2026-11-29 實跑結果 |
|---|---|
| `npm test`（PowerShell 可用 `npm.cmd test`） | 66 項通過，0 項跳過 |
| `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v` | 21 項通過，0 項跳過 |

---

## 3. 分支狀況

| 分支 | 作者 | 內容 | 狀態 |
|---|---|---|---|
| `main` | AlanFu1018 | 初始化與規格範本 | 仍在初始化提交 `d2b79d3` |
| **`release/v1`** | AlanFu1018、Bmy-hi、Ryan | 規劃模組與課綱模組共用 Ryan 的 2.0 SQLite | GitHub 整合分支 `origin/release/v1`，目前在 `2fa301f` |
| `feat/scheduler` | AlanFu1018 | 程式排程器、時間不足決策流程 | 已包含在 `feat/adjusted-plan` |
| `feat/adjusted-plan` | AlanFu1018、Bmy-hi | `generateAdjustedPlan`、速度計算修正，並已合併 PR #1（動態調整的測試） | 已納入 `release/v1` |
| `feat/dynamic-adjustment-integration` | Bmy-hi | 動態調整測試（`test/feedback.test.ts`） | 已透過 PR #1 合併進 `feat/adjusted-plan` |
| `feat/dynamic-adjustment` | Bmy-hi | 舊版動態調整，含另一套 `reschedule.ts` | **已被取代**，不要再合併 |
| `feat/syllabus-extracting` | Ryan | 課綱分析、個人課程與學習設定 | 已合併至 `53bcfd2`；Ryan 持續開發，後續提交需再併入 |
| `feature/ncu-study-planner-prototype` | jiluenjang-web | PWA 前端原型 | 遠端 `6b6ca43` 尚未合併 |

整合歷史：`c7fddbe` 將 PR #1 的測試併入 `feat/adjusted-plan`；`7e03649` 將 Ryan 的 `53bcfd2` 併入 `release/v1`。Ryan 分支本身含較早的合併 `2e6c8bc`（`syllabus-ana`）。

本機的 `feat/dynamic-adjustment` 和遠端分叉了（多 1 個、少 4 個 commit）。保留本機獨有提交，不再合併舊實作。

下一步：先與 PWA、Ryan、Bmy-hi 逐一討論[串接差異](doc/diff.md)，確認 v1 要納入的變更並驗收，再開 `release/v1` → `main` 的 PR。

---

## 4. 檔案地圖

| 檔案 | 負責 |
|---|---|
| `src/server.ts` | HTTP 伺服器與 API 路由，只接受本機同源請求 |
| `src/data.ts` | 讀取並驗證輸入（測試檔案或 SQLite） |
| `src/syllabus-source.ts` | 讀取正式 SQLite，推算配分與日期，列出略過的課程與評量 |
| `src/planning-input-view.ts` | 整理規劃頁的輸入資料 |
| `src/availability.ts` | 算出每天可讀書的時段：意願時段 − 上課 − 行事曆 ± 單日覆寫 |
| `src/planner.ts` | `generateInitialPlan`：①② 呼叫 Gemini，接著串起 ③④ |
| `src/llm.ts` | Gemini 呼叫、429／503 退避重試 |
| `src/scheduler.ts` | ④ 程式排程器，以及截止日、考前保留期等日期規則 |
| `src/shortfall.ts` | ③ 計算時間缺口，分成整體不足或短期不足，並算出建議 |
| `src/estimate.ts` | 共用的估時公式、倍率表、速度選擇 |
| `src/feedback.ts` | ⑤ 完成回報、速度與掌握度更新、自動複習、錯過時段、是否需要重排 |
| `src/feedback-routes.ts` | ⑤ 的 API |
| `src/adjust.ts` | ⑥ `generateAdjustedPlan` |
| `src/checkpoints.ts` | 續跑進度與草稿 |
| `src/plan-history.ts` | 歷次計畫 |
| `src/errors.ts` | 錯誤種類與 HTTP 狀態碼：輸入錯誤 400、Gemini 問題 502、程式錯誤 500 |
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
- 截止日早的先排，截止日相同再看優先度（優先度由 Gemini 給）。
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
`POST /api/plans` 會從課綱重新產生整份計畫，並且呼叫 Gemini。回報完成後的重排**不能走這條路**，否則完成狀況、自動複習、錯過的任務都會消失。重排一律用 `generateAdjustedPlan`（`POST /api/plans/latest/adjust`）：
- 沿用還沒完成的任務，包括自動複習和錯過的任務。
- 用新的速度和掌握度重算分鐘數。做到一半的任務只重算剩下的部分。
- 保留已完成的時段，以及仍可安排任務的未來鎖定時段（停修見 5.8）。
- 已過截止日的錯過任務，交給使用者選「跳過」或「延後期限」。
- 新計畫的 `supersedes` 指向舊計畫，舊計畫標成 `superseded`。

### 5.5 速度用移動平均
新的一次回報只佔 30%，比值限制在 0.4～2.5，係數限制在 0.3～3。例如 60 分鐘的任務實際讀了 90 分鐘，之後同類任務約變成 70 分鐘；要連續幾次都比較慢，才會逐漸接近 90 分鐘。速度以「該任務估時當時用的係數」為計算基準；逐段回報時，以那一段的長度當預估值。

### 5.6 正式資料來源是課綱模組的 2.0 SQLite
規劃器直接讀取 `users`、`courses`、`user_course_states`，沿用資料庫存好的 `course_key`。Ryan 的設定 API 禁止修改速度與章節掌握度，因此完成回報由規劃器直接寫回 `user_course_states`。計畫庫連線以 `ATTACH` 接上課綱庫，回報與學習狀態在同一筆交易提交或回滾。遇到寫入鎖，Node 最多等 5 秒，Python 等 10 秒。

### 5.7 資料不完整時，能推算就推算
- 評量配分為 `null` 時，若能確定類別剩餘配分，就由同類未配分的評量均分。每週日期範圍缺漏時，從開課當週的週一按週次補算。
- 有日期的評量依日期算週次；更正既有錯誤週次才記入 `adjusted_fields`。推算只用於本次規劃，不寫回課綱。
- 依負責人對規格的解讀，無日期或日期超出課程期間時，只將該評量列入 `excluded_assessments`，同課其餘可用內容照排。
- 缺開課日期、配分無法推算等單科問題列入 `skipped_courses`，其他課照排。帳號不存在或使用者層級設定錯誤，整次讀取仍會失敗。

### 5.8 停修的課保留紀錄，釋出時段
停修後重排，該課未完成任務標為 `superseded`，保留任務 ID、完成回報及已完成時段，釋出未來時段（含鎖定段）。重新啟用後若要再為該課建立任務，目前須整份重新產生計畫。

---

## 6. 尚未完成／已知問題

| 項目 | 說明 |
|---|---|
| 合併到 `main` | 先完成第 3 節的分工討論與驗收。 |
| 單科重新產生 | 停修後重新啟用、目標成績或評量改變而要重拆任務時，目前只能整份重產。[動態調整討論](doc/diff.md#請複核的整合改動與呼叫端) |
| 舊計畫第一次重排 | 缺 `estimate.basis` 時依倍率反推原等級；改用實際速度後，分鐘數可能跳動。[系統設計](doc/design.md#動態調整) |
| 完成回報需要資料庫 | 測試檔案唯讀；需回報時使用第 2 節的測試 DB 或實際 DB。 |
| 單一永久時段規則 | Ryan 的介面只收一條永久規則，短期缺口目前只能改原規則或接受待排。[Ryan：哪些課與時段能排](doc/diff.md#哪些課與時段能排) |
| 行事曆忙碌時段 | 正式 2.0 DB 沒有 ICS 匯入或 `calendar_events` 表，尚無法扣除訂閱行事曆的事件。[Ryan：哪些課與時段能排](doc/diff.md#哪些課與時段能排) |
| 完成回報冪等性 | 任務仍未完成時，重送同一段回報可能重複計入速度與掌握度。[Bmy-hi：完成重送](doc/diff.md#回報如何影響下一版計畫) |
| 覆核頁整份存檔 | Ryan 的覆核頁儲存整份學習狀態；若完成回報恰在驗證後、寫入前提交，舊值可能蓋掉新樣本。[Ryan：資料來源與寫入責任](doc/diff.md#資料來源與寫入責任) |
| 首次掌握度跳動（已記錄，暫不修改） | 章節首次直接採用當次理解分數，遇到低分又可能新增複習，下一版負擔可能一次增加很多。[Bmy-hi：回報如何影響下一版計畫](doc/diff.md#回報如何影響下一版計畫) |
| PWA 介面差異 | 帳號、課程鍵、任務與多段時段的表示方式仍須對齊，前端目前使用模擬排程。[PWA：計畫與回饋](doc/diff.md#計畫與回饋) |
| 端到端驗證 | 已用種子腳本建立的 DB 搭配真實 Gemini 跑通「產生 → 完成回報 → 寫回學習狀態 → 重排」。真實 NCU 課綱搭配 Groq 的流程尚未驗證。[本機完整流程](README.md#本機完整流程) |
| Gemini 遵守規則 | 任務驗證失敗時請模型修正一次，仍可能失敗；可用 `GEMINI_MODEL` 更換模型。[初次規劃](doc/design.md#從週重點到任務) |

---

## 7. 開發時的注意事項

- `syllabus_extracting/` 由 Ryan 維護，修改前先與他確認。
- `doc/` 放團隊文件，資料規格以 `doc_template/*.jsonc` 為準；修改程式時，不要順便改規格。
- 合併前跑完第 2 節的 Node、Python 兩套測試，確認全部通過且跨語言案例有執行。新功能請附測試。動態調整的測試要確保**沒有呼叫 Gemini**：測試裡用一個「被呼叫就報錯」的假模型。
- 前端只用 `textContent` 顯示內容，不用 `innerHTML`。
- 修改 `viewer/` 後，記得更新 `viewer/sw.js` 的快取版本號，否則瀏覽器會繼續用舊檔案。
- 續跑存檔的版本號在 `src/server.ts`（初排呼叫 `checkpointRun` 時，輸入陣列的第一項，目前為 `5`）。如果改了步驟結構，要把版本號加一。
