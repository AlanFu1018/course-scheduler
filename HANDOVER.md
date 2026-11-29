# 學習規劃模組 交接文件

最後更新：2026-11-29

這份文件說明這個模組做什麼、目前做到哪裡、為什麼這樣設計，以及還沒完成的事。API 細節和欄位定義請看 `README.md`，資料格式看 `doc_template/`。

---

## 1. 這個模組做什麼

根據課綱（每週進度、評量）、個人學習狀況（熟悉度、難度、目標成績、速度、章節掌握度）和可用時間，產生整學期的讀書任務與時段。使用者回報完成狀況後，依實際速度和理解程度調整後續計畫。

```
課綱 + 個人狀況 + 可用時間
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
 ⑤ 使用者回報完成、錯過時段、修改設定
        │
        ▼
 ⑥ 依目前狀況重新排程（generateAdjustedPlan；不呼叫 Gemini）
```

Gemini 只負責「理解內容」（①②），所有數字和規則（③④⑥）都由程式負責。

---

## 2. 如何執行

- 需要 Node.js 24 以上，不需要安裝套件，也沒有編譯步驟。
- `cp .env.example .env`，填入 `GEMINI_API_KEY`（預設模型 `gemini-3.1-flash-lite`）。
- `npm start` 後開啟終端機顯示的網址。測試帳號是 `u_0001`。
- `npm test` 用固定的假模型回應，不需要 API 金鑰。
- 正式資料庫用 `SYLLABUS_DB_PATH` 指定，優先於舊版 `PLANNING_DB_PATH`。兩者皆未設定時讀 `test/data/`。兩個模組的啟動步驟見 README 的「本機完整流程」。
- 本機會產生 `.planning-checkpoints.sqlite`，用來存續跑進度、草稿和歷次計畫，已加入 `.gitignore`。

---

## 3. 分支狀況

| 分支 | 作者 | 內容 | 狀態 |
|---|---|---|---|
| `main` | AlanFu1018 | 初始化與規格範本 | 尚未合併任何功能 |
| **`release/v1`** | AlanFu1018、Bmy-hi、Ryan | 規劃模組與課綱模組共用 Ryan 的 2.0 SQLite | 已整合兩個模組，PWA 尚未合併 |
| `feat/scheduler` | AlanFu1018 | 程式排程器、時間不足決策流程 | 已包含在 `feat/adjusted-plan` |
| `feat/adjusted-plan` | AlanFu1018、Bmy-hi | `generateAdjustedPlan`、速度計算修正，並已合併 PR #1（動態調整的測試） | 已納入 `release/v1` |
| `feat/dynamic-adjustment-integration` | Bmy-hi | 動態調整測試（`test/feedback.test.ts`） | 已透過 PR #1 合併進 `feat/adjusted-plan` |
| `feat/dynamic-adjustment` | Bmy-hi | 舊版動態調整，含另一套 `reschedule.ts` | **已被取代**，不要再合併 |
| `feat/syllabus-extracting` | Ryan | 課綱分析、個人課程與學習設定 | 已合併到 `release/v1` |
| `feature/ncu-study-planner-prototype` | jiluenjang-web | PWA 前端原型 | 尚未合併到 `release/v1` |

注意：本機的 `feat/dynamic-adjustment` 和遠端分叉了（多 1 個、少 4 個 commit）。這個分支已經被取代，直接不用就好。

---

## 4. 檔案地圖

| 檔案 | 負責 |
|---|---|
| `src/server.ts` | HTTP 伺服器與 API 路由，只接受本機同源請求 |
| `src/data.ts` | 讀取並驗證輸入（測試檔案或 SQLite） |
| `src/syllabus-source.ts` | 讀取正式 SQLite，推算配分與日期，列出略過的課程與評量 |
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
- Gemini 常因為標題有「衝刺」兩個字就填 `phase: sprint`。程式會把不合法的 sprint 依 `type` 自動改成 `learn` 或 `practice`：`reading`、`notes` 改成 learn，其他改成 practice。只改標籤，分鐘數不變。sprint 只能用在「關聯考試，而且類型是複習或考題練習」的任務。
- 排程理由（每兩週的摘要）由程式依實際結果撰寫。Gemini 寫的摘要常跟實際結果不符。

### 5.4 調整計畫不重新產生
`POST /api/plans` 會從課綱重新產生整份計畫，並且呼叫 Gemini。回報完成後的重排**不能走這條路**，否則完成狀況、自動複習、錯過的任務都會消失。重排一律用 `generateAdjustedPlan`（`POST /api/plans/latest/adjust`）：
- 沿用還沒完成的任務，包括自動複習和錯過的任務。
- 用新的速度和掌握度重算分鐘數。做到一半的任務只重算剩下的部分。
- 已完成的時段和鎖定的時段保留不動。
- 已過截止日的錯過任務，交給使用者選「跳過」或「延後期限」。
- 新計畫的 `supersedes` 指向舊計畫，舊計畫標成 `superseded`。

### 5.5 速度用移動平均
新的一次回報只佔 30%，比值限制在 0.4～2.5，係數限制在 0.3～3。例如 60 分鐘的任務實際讀了 90 分鐘，之後同類任務約變成 70 分鐘；要連續幾次都比較慢，才會逐漸接近 90 分鐘。速度以「該任務估時當時用的係數」為計算基準；逐段回報時，以那一段的長度當預估值。

---

## 6. 尚未完成／已知問題

| 項目 | 說明 |
|---|---|
| 合併到 `main` | 見第 3 節 |
| 目標成績、課程評量改變後的部分重新產生 | 目前只能整份重新產生（呼叫 Gemini）。理想做法是只重新產生受影響的課程、今天之後的任務，並把已完成的任務告訴 Gemini 避免重複 |
| 舊計畫第一次重排時分鐘數會跳動 | 舊計畫的 `speed_factor` 是 Gemini 填的，重排時會換成資料裡的實際速度。新產生的計畫有存 `estimate.basis`，不會有這個問題。舊任務沒有 `basis` 時，會從倍率反推當初的等級（`inferBasis`）；倍率不在表裡就維持不變 |
| 完成回報需要資料庫 | 以 `SYLLABUS_DB_PATH` 或 `PLANNING_DB_PATH` 保存速度與掌握度；測試檔案僅供讀取 |
| 加開非常時期時段 | Ryan 的 `user_state.py` 只允許一條起訖日期皆為 null 的永久時段規則。規劃器建議的額外限期規則目前無法透過 Ryan 的介面儲存；可調整既有每週時段或接受待排 |
| 端到端驗證 | 2026-11-29 已用 `scripts/seed_syllabus_db.py` 建立的測試資料庫（課綱模組的 2.0 格式），搭配真的 Gemini 跑通「產生計畫 → 回報完成 → 寫回 `user_course_states` → 重新排程」。還沒用 NCU 真實課綱跑過，那需要 Groq 金鑰 |
| 一次回報對估時的影響可能太大（**已記錄，暫不修改**） | 速度有移動平均（新的一次只佔 30%），但**章節掌握度在沒有舊紀錄時，會直接採用這次的理解分數**，沒有緩衝（`feedback.ts` 的 `updateUserCourse`）。實測：整門課熟悉度 4、Ch12 第一次回報理解度 2，加上速度 1.0 → 1.3，Ch12 的任務從 85 分鐘變成 145 分鐘（+73%）。理解度低時另外還會加一項自動複習，等於補償了兩次。可能的修法：沒有舊紀錄時，跟整門課的熟悉度取平均（這個例子會變成 3，任務約 120 分鐘） |
| Gemini 遵守規則的能力 | flash-lite 對規則的遵守度不高。目前的對策是驗證後請它修正一次，加上程式自動改正標籤。如果還是常失敗，可以考慮換更強的模型（改 `GEMINI_MODEL`） |

---

## 7. 開發時的注意事項

- 規格以 `doc_template/*.jsonc` 為準；修改程式時，不要順便改規格。
- `npm test` 必須全部通過才能合併。新功能請附測試。動態調整的測試要確保**沒有呼叫 Gemini**：測試裡用一個「被呼叫就報錯」的假模型。
- 前端只用 `textContent` 顯示內容，不用 `innerHTML`。
- 修改 `viewer/` 後，記得更新 `viewer/sw.js` 的快取版本號，否則瀏覽器會繼續用舊檔案。
- 續跑存檔的版本號在 `src/server.ts`（`checkpointRun` 的第一個參數）。如果改了步驟結構，要把版本號加一。
