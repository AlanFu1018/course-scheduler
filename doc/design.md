# 學習規劃系統設計

`release/v1`（`531aea9`）串起兩件事：讓學生覆核自己的課綱與可讀書時間，再依期限安排學習任務。回報完成後，系統保存每科實際速度與各章掌握度，據此調整剩餘時段。維護時可從下圖定位資料由誰寫入。前端請求格式見[介面參考](interface.md)，另一支 PWA 的串接問題見[差異清單](diff.md)。（`syllabus_extracting/personal_course.py`、`src/planner.ts`、`src/feedback-routes.ts`、`src/adjust.ts`）

## 模組與資料流

```text
中央大學課綱與查詢列
  -> Python extract.py + Groq -> 共用課綱分析
  -> Python web.py / review.html -> 使用者覆核 -> 個人課程、讀書時段、每科狀態
                                                       |
                                            Ryan 的 2.0 SQLite
                                                       |
                                 syllabusDbPlanningSource.load(user_id)
                                                       |
                                       合併計畫庫的學習結果、校驗、記憶體內補值、資料警告
                                                       |
                      AI 逐週重點 -> 每兩週拆任務 -> 程式算估時與容量
                                                       |
                     時間不足 -> 儲存草稿 -> 使用者決定 --+
                                                       v
                                   程式排時段 -> 完整計畫與階段快照
                                                       |
                                             viewer 的週曆與任務
                                                       |
                       回報完成 -> 任務、時段、速度、掌握度、待排複習
                       檢查漏做 -> 標記錯過時段         |
                                                       v
                         取最新計畫與目前設定 -> 重排 -> 新版連回舊版
```

| 層次 | 入口與責任 |
|---|---|
| 課綱與設定 | `syllabus_extracting/extract.py` 擷取與分析，`personal_course.py` 建立覆核副本，`user_state.py` 驗證個人設定，`storage.py` 存 SQLite，`web.py` 供查詢與儲存。 |
| 規劃輸入 | `src/data.ts` 統一資料來源與驗證，`src/syllabus-source.ts` 對接 2.0，`src/availability.ts` 計算每日空檔。`src/planning-input-view.ts` 投影給畫面使用。 |
| 初排與調整 | `src/planner.ts` 串接 `llm.ts`、`estimate.ts`、`shortfall.ts`、`scheduler.ts`；`feedback.ts` 處理學習回饋，`adjust.ts` 依舊計畫重排。 |
| 服務與顯示 | `src/server.ts`、`src/feedback-routes.ts` 提供本機 HTTP；`src/checkpoints.ts`、`src/plan-history.ts` 管理計畫庫。`viewer/app.js` 處理操作，`viewer/weekly-calendar.js` 合併課表與自習時段。 |
| PWA 原型 | `6b6ca43:frontend/dist/analysis-engine.js` 註冊 mock，`frontend/dist/syllabus-integration.js` 接該分支自己的 Python。`release/v1` 目前以 `viewer/` 為入口，PWA 尚待整合。見 `src/server.ts` 的 `assets` 與 `HANDOVER.md` §3。 |

## 資料模型與責任

**以個人覆核過的 2.0 資料為準。** 共用分析可以更新，不會連帶改掉學生已確認的日期與評量。個人課程保留 `source.analysis_id`、`sources` 與資料來源雜湊；重新覆核時才採用新分析。排程器以唯讀連線查詢 Ryan 的三張表，將覆核後的課程偏好與計畫庫中的學習結果合併，供初排、重排、估時及輸入檢視使用。舊版 SQLite 與檔案仍是替代輸入。（`syllabus_extracting/personal_course.py:36–71,120–156`、`src/server.ts` 啟動段、`test/syllabus-source.test.ts`）

| 2.0 表／主鍵 | 內容 | 規劃器如何使用 |
|---|---|---|
| `syllabus_analyses(semester, serial_no)` | 最新分析 JSON、`analysis_id`、`course_key`、資料版本與時間 | Python 查分析、建草稿；Node 規劃不直接查這張表。模板 `doc_template/1_syllabus_analysis_v2.jsonc`。 |
| `users(user_id)` | `data_json` 是使用者本身，含時區、意願規則、`date_overrides`、`calendar_sources`，可選填 `semesters` | 課綱模組可依學期（例如 `115-1`）查 `start_date` 與可為 `null` 的 `end_date`。Node 從 `users` 起做一次 LEFT JOIN，尚無課程的帳號也能載入。週規則的 `null` 起訖是開放邊界。 |
| `courses(user_id, course_key)` | 個人覆核的日期、教材、上課時段、評分類別、評量、週進度、來源 | 讀已存的鍵並核對 ID 與版本；保留所有來源及證據，從 `role=syllabus` 補相容欄 `syllabus_url/type/raw_text_hash`。上課用已轉換的 `sessions`，保留 `sessions_raw` 作來源。 |
| `user_course_states(user_id, course_key)` | `active`、熟悉度、難度、目標成績 | 以相同的使用者與課程鍵取得偏好，再合併計畫庫的 `learning_states`。尚無該列時沿用來源已有的速度與掌握度。缺速度時係數為 1、樣本數為 0、無類型紀錄，缺掌握度時使用空物件。 |

表與映射見 `syllabus_extracting/storage.py:13–49`、`src/syllabus-source.ts` 的 `syllabusDbPlanningSource`、`doc_template/2_course.jsonc`、`doc_template/3_user_state.jsonc`。輸出計畫、任務仍標 `schema_version: "1.5"`；`doc_template/4_schedule.jsonc` 與 `5_tasks.jsonc` 描述資料形狀，其中逐任務、逐時段分表是設計示意。現行持久化方式見下節。

### 缺資料時哪些內容仍能排

1. 課綱模組以 `personal_course.prepare_course(course, state)` 準備個人課程。只有缺值才可推算，並保留使用者已填或已確認的值。推估值以 `estimated` 標示，`evidence` 用繁體中文說明推算依據。`courses.data_json.readiness` 記錄 `plannable`、缺漏清單 `missing`（每筆含 `field` 與補填說明 `message`）與 ISO 8601 檢查時間 `checked_at`。
2. 排程器照讀 2.0 資料庫中的配分、日期、週次及每週日期範圍。`plannable=false` 時，整科列入 `skipped_courses`，每則缺漏訊息加上課名。缺 `readiness` 的舊列須在課綱覆核頁重新儲存，或執行 `python syllabus_extracting/personal_course.py --recheck`。對標為可排的課，`validateCourses` 再檢查日期、週次、章節引用及配分等結構，類別總和容許與 100 相差 0.01 個百分點。驗證失敗只略過該科。測試檔可省略 `readiness`，直接接受結構驗證。詳見 `src/syllabus-source.ts`、`src/data.ts`。
3. 合併學習狀態後，只採用仍在課程內的章節掌握度，舊章節 ID 列入 `data_warnings.ignored_mastery`。輸入檢視提供全部資料警告，草稿與最終計畫依選課範圍過濾。草稿等待決定期間若有課程失去可排資格，初排會移除該科任務，調整版將未完成的任務標為 `superseded`。詳見 `src/planner.ts`、`src/adjust.ts`。

## 初次規劃與設計取捨

### 從週重點到任務

`generateInitialPlan` 選擇啟用且日期與範圍交集的課，排除最晚任務期限已早於起日的評量。以週一為界切週，首尾截在所選範圍內。模型先依整段課程、週進度及個人狀態產生每週重點，程式為重點編 ID；再以兩個有課的日曆週為一批產生任務。每批提供重點、先前任務摘要及各評量最晚期限。可用分鐘、行事曆訂閱網址與個人行事曆事件不在這兩個 prompt 的輸入內。（`src/planner.ts` 的 `generateInitialPlan`）

每個輸入週要有對應分析；每個重點至少有一項同課任務。驗證課程、章節、評量引用、日期、非空標題與理由、0–1 優先度及四個正數估時參數。考試任務最晚考前一天，其他評量最晚當天，且都受課程期間限制。對一份已回來的分析或任務 JSON，若內容驗證失敗，把錯誤和前次輸出一起交回模型，**只修正一次**。這與 HTTP 暫時失敗的重試分開計數。（`src/planner.ts` 的 `validateTask/generateValidated/generateInitialPlan`）

模型給 `base_minutes/difficulty_mult/familiarity_mult/speed_factor`；程式將四者相乘，四捨五入至最接近的 5 分鐘，最低 5 分鐘，另存當時的 `basis`。初排確實採用模型給的四參數；自動新增複習任務及動態調整時，程式才依目前的個人狀態選取速度係數。為了表達實際工作量，時間不足時保留原估時，讓使用者選擇是否改設定或接受待排。（`src/planner.ts` 的 `estimateMinutes/generateInitialPlan`、`src/estimate.ts`、`HANDOVER.md` §5.2）

**容易誤判的標籤由程式校正。** `past_exam/mock_exam/final_review` 若未關聯 `exam`，類型改 `review`。接著校正 `sprint`：只有關聯考試且類型為 `past_exam/mock_exam/error_review/final_review/review` 才保留；其他的 `reading/notes` 改 `learn`，其餘改 `practice`。更改標籤保留估時四參數。批次摘要也由實際排入數量與時段產生，避免模型按標題誤標「衝刺」或寫出與結果不符的摘要。（`src/planner.ts` 的 `validateTask/finalizePlan`、`src/scheduler.ts:18–22`、`HANDOVER.md` §5.3）

### 共用容量與缺口決策

- 每天採用生效起日最晚的規則，同起日選最後加入的規則。以該日覆寫取代每週意願時段（空陣列表示當天不讀），扣掉上課時間，即使未選該課自習。整科略過時，只要課程起訖日及上課時段有效，仍保留上課時間。已停修的課程會釋出時段。另扣 `treat_as=busy` 的行事曆事件，全天事件的結束日期不含當日。Ryan 的 DB 目前傳入空的事件陣列。（`src/availability.ts`、`src/syllabus-source.ts`）
- `dayCapacity` 取「達到最短單段的空檔分鐘總和」與「每日上限扣已保留分鐘」較小者。先用課程起日、期限、備考與衝刺規則形成每項任務的可排日期窗，再比較同期間所有受限任務的需求與共用容量。總分鐘通過仍可能因分段或休息限制排不下。（`src/scheduler.ts` 的 `dayCapacity/taskWindow/overloadedIntervals/pack`）
- 全期需求大於容量，或有**含首尾至少 28 個日曆天**的超載區間，產生 `overall`。全期缺口可為 0 而長區間仍有缺口。少於 28 天的局部尖峰列 `short_term`；全期也不足時另找開始較晚或每日平均缺口較大的短區間。完全無可排日期也回報原因。兩類可同時出現。（`src/shortfall.ts` 的 `assessShortfall`）
- 整體建議給每週需增加幾分鐘、光提高每日上限能否補足、相關課程與目前目標。短期建議可給限期額外時段、每日增量；有衝刺需求才試算最小可行的延長考前保留天數，最多 21 天。無解的建議為 `null`。排程器只回傳建議，不寫 `availability`。使用者在設定來源調整後沿用草稿再排，或直接接受待排；若降低成績目標而想改任務內容，須重新產生。（`src/shortfall.ts` 的 `regularTime/addTime/extendExamBuffer`、`src/server.ts` 草稿路由、`HANDOVER.md` §5.2）

### 程式排時段

交接紀錄指出早期模型排程會遺漏晚間空檔、截止日及休息限制。現在模型負責內容與優先度，由程式以相同輸入與既定規則選時段，並在輸出前自行檢查。交接文件列的歷史改善數字屬當時觀察，並非程式保證。（`HANDOVER.md` §5.1、`src/planner.ts` 的 `finalizePlan/validatePlacement`）

1. 先剔出無可排日期的任務。超載時在該區間完整受限的任務中，優先讓最低優先度者待排；同分先移出期限較晚者，再比估時較長者。保留文字原因。（`src/scheduler.ts` 的 `scheduleTasks`）
2. 剩餘項目用最早期限優先（EDF），期限相同排高優先度。目標週是可放寬的起點：先在該週及以後依每週需求均分每日負載，不夠再逐步放寬至每日硬上限；仍不足才往較近的先前日期預習。（`src/scheduler.ts` 的 `scheduleTasks/place`）
3. 每段最短 `min(20, session_minutes, daily_max_minutes)`，最長 `session_minutes`；同一天可多段，段間至少 `break_minutes`。專門備考三種任務限該考試前 14 天內；關聯該考試的任務在保留期內只排複習類，衝刺必須在該保留期。不是跨課程全面停排新進度。（`src/scheduler.ts` 的 `minimumBlock/dateRestriction/dayOptions`）
4. 任務須完整放得下才提交新時段；可能排得下但與其他任務互卡時，嘗試移動受影響的已排任務。每次修復最多造訪 1,000 個搜尋節點，整次排程共用 12,000 個的額度，避免接近滿載時搜尋過久。失敗保留待排理由。初排不留半套時段；重排可保留先前完成或鎖定的段。（`src/scheduler.ts` 的 `pack/repair/scheduleTasks`、`src/planner.ts` 的 `validatePlacement`）

## 動態調整

**學習回饋。** 完成可報整項或單一時段。記錄實際分鐘、當次難度、各章理解程度、是否需複習、是否準時、當時估時與 `speed_factor`。逐段回報的估時取該段長度；整項取任務估時。重送已完成段回 409「這段已回報過」，整項已完成再回報也回 409。拒絕時保留回報、複習項及學習狀態原值。舊回報缺少係數快照時，採這筆樣本併入前的科目預設速度。速度觀測值為「估時當時用的係數 × 限制在 0.4–2.5 的實際／估時比例」。新係數取舊平均的 70% 加這次觀測的 30%，限制在 0.3–3 並留兩位小數。同步更新科目預設與任務類型的平均及樣本數；同類達 3 筆才用類型速度。當次難度保存在回報，更新章節用的是理解分數。（`src/feedback.ts` 的 `parseCompletion/nextSpeed/updateUserCourse`、`src/estimate.ts` 的 `speedFor`、`test/adjust.test.ts:92–126`）

**掌握度與複習。** `understanding._all` 套用至該任務各章。首次取整科熟悉度與本次理解分數的平均，之後取上次章節掌握度與本次分數的平均。兩者都四捨五入到整數，例如 2.5 記為 3。當次分數 ≤2 或本人勾選需複習，即標記該章；同一原任務最多新增一個 `auto_review`，初始為 `pending`，基準每章 30 分鐘。從使用者當地今天加 3 天與原任務期限取較晚者，再以父任務關聯評量日、課程結束日及計畫結束日的最早者為上限。上限早於今天時，期限取今天。逾期完成、有章節需複習，或實際／估時比例小於 0.75、大於 1.33，回應會建議重排。（`src/feedback.ts` 的 `reviewEstimate/reviewDeadline/afterCompletion`、`src/feedback-routes.ts` 的 `complete`）

**漏做。** 檢查時，已到結束分鐘且仍 `planned` 的時段標 `missed`；一項 `scheduled` 任務若有漏段且已無 `planned` 段，也標 `missed`。手動漏做端點採台北時間，重排時依使用者時區再次檢查。漏做且過期限者保留原因，讓本人跳過或延後至今天與課程結束日之間，再重排。（`src/feedback.ts` 的 `markMissed`、`src/server.ts` 的 `editTask`、`src/adjust.ts`）

**重排沿用任務。** `generateAdjustedPlan` 從使用者當地今天起至原計畫結束日，今天的新段從目前分鐘開始，有零頭秒則進到下一分鐘。保留 `task_id` 與完成紀錄，沿用已完成、跳過及被取代的任務；已完成段與仍適用的當日以後鎖定段固定，先扣除其占用和休息。課程停修、移除、缺學習設定或未通過資料檢查時，未完成任務標為 `superseded`，釋出其未來鎖定段與一般時段。摘要依課列出原因和項數。可用課程的待排、未完成及可補做的錯過任務依原期限重排；新複習也參與。這條路徑不重新呼叫模型，以保留已發生的學習紀錄；初次產生路徑會建立新的一組任務。（`src/adjust.ts`、`src/scheduler.ts` 的 `reserveStudyTime`、`test/adjust.test.ts`、`HANDOVER.md` §5.4）

- `basis` 記錄科目難度與任務章節中最低掌握等級（章節無紀錄用整科熟悉度）。難度 1–5 的倍率表為 0.8、0.9、1、1.1、1.2；掌握度表為 1.3、1.2、1、0.9、0.8。以「原倍率 × 新等級表值／舊等級表值」保留模型原估的相對差異，再套目前速度。舊任務少 `basis` 時，`inferBasis` 分別從表反推；辨識不到的那一項保留原倍率。（`src/estimate.ts`、`src/adjust.ts`、`test/adjust.test.ts:180–212`）
- 部分完成時以原時段未完成分鐘占總分鐘的比率換算剩餘估時，再扣鎖定段。已有 `unplaced_minutes` 時，把未排工作也納入比率，避免多次重排把它消掉。重新跑缺口檢查；成功後新計畫的 `supersedes` 指向舊計畫，舊版標 `superseded`。獨立的初次產生另起版本鏈。`latest` 依同帳號最後插入的計畫取值。（`src/adjust.ts`、`src/plan-history.ts`、`test/adjust.test.ts:158–179,213–229`）

## 持久化、交易與錯誤

| `.planning-checkpoints.sqlite` 表 | 用途與生命週期 |
|---|---|
| `planning_steps(run, step, data)` | 初排以版本常數 5、供應商與模型組合、範圍、完整輸入的 JSON 計算 SHA-256。儲存 `identity/outline/tasks-N`；相同鍵重試可沿用完成步驟。HTTP 即時進度文字另存在程序記憶體。 |
| `plan_drafts(draft_id, user_id, run, created_at, data)` | 初排缺口存任務、重點等；調整缺口存原版 ID 與觸發原因，決定時重讀目前資料。成案後清同 run 的草稿與續跑步驟。 |
| `saved_plans(plan_id, user_id, created_at, data)` | 每版一份完整 JSON；回饋與跳過／延期可就地更新目前快照。對舊 `latest_plans` 表有匯入相容處理。 |
| `learning_states(user_id, course_key, updated_at, data)` | 每位使用者每科一列。完成回報更新時間戳，JSON 只保存 `speed`（整科與各任務類型）及 `chapter_mastery`。 |
| `saved_plan_steps(plan_id, step, data)` | 成案時複製已完成步驟（排除 identity）；讀取 stages 時結合任務與 `notes` 提供階段檢視。 |

表定義與讀寫見 `src/checkpoints.ts`、`src/plan-history.ts`、`src/server.ts` 的 `checkpointRun/saveFinal`。初排成案、調整版取代與清草稿在 `BEGIN IMMEDIATE` 交易內，失敗回滾。三種來源模式的完成回報都在計畫庫的一筆交易內更新 `saved_plans` 與 `learning_states`。課綱與 fixtures 模式的偏好由課綱覆核頁維護，舊版模式則由排程器更新 `PLANNING_DB_PATH` 的偏好。Node 的 SQLite 連線最多等待鎖 5 秒。Python 連線等 10 秒、開外鍵，新增個人課程與初始狀態一起提交。漏做端點僅在發現新漏段時更新計畫 JSON。（`src/server.ts`、`src/feedback-routes.ts`、`syllabus_extracting/storage.py`、`test/adjust.test.ts:258–273`）

| 情況 | 對外行為 |
|---|---|
| 輸入、資料校驗錯誤／未預期程式錯誤 | `RequestError` → 400；未分類錯誤（含排程自我檢查失敗）→ 500。HTTP 回 `{"error":"訊息"}`。 |
| 模型回應不完整、一般上游錯誤、修正後仍違反任務驗證 | `LlmResponseError` → 502。未設 API key 的初排另外回 503。 |
| 上游 429／503／500、請求逾時 | 每次請求逾時 90 秒，最多額外重試 3 次。退避參考 `Retry-After`、配額重設時間及 `retryDelay`。日配額用盡直接結束該供應商的嘗試。429、503 或逾時可觸發自動備援，最終仍失敗時回 429／503 及 `Retry-After`。HTTP 500 重試用盡回 502。已保存的成功步驟可續用。 |

依據為 `src/errors.ts`、`src/llm.ts` 的 `generate/request/decode`、`src/planner.ts` 的 `generateValidated`、`src/server.ts`。HTTP 的 403、404、409 及回應分支另見[介面參考](interface.md)。

## 課程變更與單科重產

初排、草稿成案及調整都將選課範圍內的 `course_versions` 寫入計畫。每科保存來源更新時間、目標成績、啟用狀態、評量內容與日期的獨立 SHA-256 雜湊，以及用來更新期限的原評量日期和課程結束日。評量依 ID 排序再比對。缺少來源時間戳時仍可比對內容。舊計畫在下次成案時建立基準。

讀取 latest 或調整時計算差異。日期變動交給程式重排，原本貼齊評量期限的任務會跟著移動。評量增刪、內容或目標成績變動，以及重新啟用課程，會提示單科重產。一般調整會保存最新指紋，另用 `task_basis` 保留既有任務的產生依據，讓尚待重產的提示持續出現。

單科重產共用初排的逐週分析、分批提示與驗證。兩階段都只送該科、當地今天至原計畫結束的範圍，以及該科已完成任務摘要。程式保留完成任務、各任務已收到的回報、已完成段及學習狀態，將該科未完成舊任務標成 `superseded`，釋出其鎖定段。其他課沿用任務 ID，與新任務一起走調整的排程與缺口檢查。缺口草稿持久保存已產生的任務，決定時重讀目前計畫與可用時間。成案才在同一交易中存新版及標記舊版。

## 尚未完成與已知問題

以下對照 `HANDOVER.md` §6；涉及實測的數字是交接紀錄，程式與自動測試可佐證機制，無法單靠原始碼獨立重現當次外部服務的結果。

| 項目 | 現況與待辦 |
|---|---|
| 合併主線、PWA | §3、§6 記錄 `release/v1` 待合併 `main`；PWA 位於獨立分支，其分析仍走 mock。串接決策見[差異清單](diff.md)。 |
| 舊計畫第一次調整估時跳動 | `inferBasis` 只能辨認表內倍率，速度會換成資料中的實際值。新計畫有 `basis` 可追蹤等級，但初排速度仍由模型提供，不能保證首次重排的分鐘數相同。`src/estimate.ts`、`src/planner.ts`、`src/adjust.ts`。 |
| 非常時期規則 | 排程器能建議額外限期規則，Ryan 介面只接受一條永久規則。現可改既有每週時段或接受待排。`src/shortfall.ts`、`syllabus_extracting/user_state.py:39–53`。 |
| 端到端驗證 | 交接記錄 2026-11-29 用種子 2.0 DB 與真 Gemini 跑通初排、完成寫回與重排；NCU 真實課綱加 Groq 的整條流程仍待驗證。離線資料與測試入口為 `scripts/seed_syllabus_db.py`、`test/seed-script.test.ts`、`test/syllabus-source.test.ts`、`test/feedback.test.ts`。 |
| 模型遵守規則 | 現行對策為內容驗證、一次修正與標籤校正。交接保留更換 `GEMINI_MODEL` 或 `GROQ_MODEL` 的選項。`src/llm.ts`、`src/planner.ts`、`.env.example`。 |
| 行事曆事件與 ICS | 2.0 DB 無 `calendar_events` 表或 ICS 匯入實作；`calendar_sources` 是設定，來源目前回 `calendar_events: []`。舊版讀取器能使用已存在的事件列。`syllabus_extracting/storage.py`、`src/syllabus-source.ts`、`src/data.ts` 的 `sqlitePlanningSource`。 |
