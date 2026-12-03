# release/v1 串接討論清單（依規格分類）

最後更新：2026-12-03

章節推估由 Ryan 的課綱模組負責。共用分析優先沿用課綱章節，其次依教材對應，最後依逐週主題建立穩定的學習單元。排程器限制模型 選用批次內的章節 ID，再依任務所屬課程移除無效引用。章節仍為選填。

初排與單科重產共用 `PLANNER_LLM`。預設 `auto` 優先 Gemini，暫時不可用時用同一個請求改試 Groq。Groq 沿用課綱模組的金鑰，排程模型以 `GROQ_MODEL` 個別設定。混用兩家時，已驗證的批次可續跑，兩個來源都記入 `schedule.model`。

## 比較基準

| 對象 | 本次核對的提交 | 說明 |
|---|---|---|
| 排程器（我們） | `release/v1`（`2fe9818`） | 正式課綱來源是 Ryan 的 2.0 SQLite，另有本機計畫資料庫。 |
| PWA（jiluenjang-web） | `origin/feature/ncu-study-planner-prototype`（`65cdea8`） | 前一版清單核對的是 `6b6ca43`。`65cdea8` 又改了 `syllabus_extracting/` 與 `frontend/dist/`。 |
| Ryan（課綱模組） | PWA 分支內的 `syllabus_extracting/`（`65cdea8`） | **以此為 Ryan 模組的現行版本。** `origin/feat/syllabus-extracting`（`53bcfd2`）是較舊的版本，不再追蹤。 |
| Bmy-hi（動態調整） | `origin/feat/dynamic-adjustment`（`786fd41`，舊實作）、`origin/feat/dynamic-adjustment-integration`（`a34d503`） | 後者已經由 PR #1 併入發行版。 |

**前一版的漏洞。** 前一版只拿 Ryan 的分支當 Ryan 模組的現況。課綱擷取已併入 PWA 分支，團隊決定（2026-12-02）此後只以 PWA 分支內的 `syllabus_extracting/` 為準，不再比對 `feat/syllabus-extracting`。

**相容性實測（2026-12-02）。** 把 PWA 分支的 `syllabus_extracting/` 放進 `release/v1` 後，`npm test` 66 項通過，Python `unittest` 30 項通過（Ryan 分支版為 21 項）。排程器讀 SQLite 的部分不受這些改動影響。

## 分工原則

本版依以下原則重新判斷每個分歧。

1. **課程與使用者資料歸 Ryan。** 課綱 DB 的正確性、穩定性、寫入一致性都由 Ryan 模組負責。排程器只透過 Ryan 提供的介面取用資料。
2. **資料可存取性有分歧時，以 Ryan 為準。** 包含資料存在哪、格式為何、什麼條件算完整、誰能改哪些欄位。
3. **不完整的課不排。** 排程器拿到不完整的課程時，警告使用者，不把該課排入。排程器不自行補資料。
4. **例外：非常時期。** 目前無法存入「限期加開時段」，但排程器的時間不足決策需要它。這一項保留，要和 Ryan 討論出做法。
5. **PWA 負責 UI，用我們給的 API。** PWA 自己 mock 的資料格式與規則，一律以後端（排程器、Ryan）為準。PWA 分支裡屬於 Ryan 模組的改動，由 Ryan 決定是否採用。

**標記說明**

| 標記 | 意思 |
|---|---|
| 【待決定】 | 需要開會決定。列出選項與建議。 |
| 【保留待議】 | 依原則 4 特別保留的問題。 |
| 【依原則】 | 依上面的原則已經有結論，只需對方確認或照做。 |
| 【非關鍵・已判斷】 | 判斷不需要大家抉擇，直接照所寫的方式處理。總表見[文末](#non-key)。 |

<a id="pwa-split"></a>

## PWA 分支內容拆分

PWA 分支同時含有 PWA 自己的 UI 和 Ryan 模組的改動，以下分開處理。

### PWA 自己的部分（歸 PWA）

| 範圍 | 內容 | 處理方式 |
|---|---|---|
| `frontend/dist/` 的 UI（`app.js`、`styles.css`、`index.html`、圖片）、`design/` | 課表、選課、各科設定、今日、週曆、回顧 | PWA 自行維護。 |
| `frontend/dist/analysis-engine.js`、`frontend/ANALYSIS_ENGINE.md` | mock 排程（固定模板排任務），以及 `POST /api/v1/plans/analyze` 的替換範例 | **mock，不作為規格。** 改接排程器 API，見 [D](#spec-d)。 |
| `frontend/dist/syllabus-integration.js` | 呼叫 Ryan 的 `/api/v1/…`。自建 `planner-UUID` 帳號。`65cdea8` 起，存課前用課程目錄的 `sessions` 覆蓋課綱草稿的 `course.sessions` | 呼叫端歸 PWA。帳號見 [A3](#spec-a)，覆蓋上課時段見 [B7](#spec-b)。 |
| `frontend/dist/sw.js` | Service Worker | 歸 PWA，修改方式見 [F2](#spec-f)。 |
| 本機 `state`（localStorage `ncu-study-planner-prototype-v4`） | 計畫、任務、進度、回顧的快照 | 正式計畫改由排程器提供，見 [D3](#spec-d)。 |

### PWA 分支中屬於 Ryan 模組的改動（歸 Ryan 決定）

對照 Ryan 的 `53bcfd2`。前五項會影響資料規格。

| # | 改動 | 位置 | 對排程器的影響 |
|---|---|---|---|
| R1 | `course_key` 由「學期_課號」改成「學期_課號_序號」，例如 `115-1_CE3007-A_52015`。重新擷取時沿用舊鍵。實測 115-1 全校 2333 個班別，課號本身就帶班別字尾（`CE3007-A`、`CE3007-B`），沒有兩個序號共用同一課號，所以原本的「學期_課號」已能區分分班。 | `extract.py` 的 `build_result`、`extract` | 無。排程器把 `course_key` 當不透明字串。規格由 Ryan 定，見 [B6](#spec-b)。 |
| R2 | 新增 `PUT /api/v1/planner-user-state`。`initialize_planner_state` 為新帳號建立**七天 00:00–24:00** 的可讀時段，帳號已存在就不動。 | `user_state.py`、`storage.py` 的 `insert_user_if_missing`、`web.py` | 有。凌晨也會被排入，見 [C2](#spec-c)。 |
| R3 | 學期課程目錄：抓全部分頁，記憶體與 SQLite 各快取 30 分鐘，過期在背景更新。新增 `semester_catalogs` 表、`GET /api/v1/courses/catalog`、`GET /api/v1/courses/by-slot`。 | `personal_course.py`、`storage.py`、`web.py` | 無。排程器不讀這張表。 |
| R4 | 課名拆成 `name`、`name_en`、`note`。 | `extract.py` 的 `TableParser`、`personal_course.py` 的 `course_rows` | 無。 |
| R5 | 「Weeks 2-4」「第 12 週至第 15 週」這類範圍算作明確排定的週次，標 `confirmed`。 | `extract.py` 的 `explicitly_scheduled_weeks` | 間接。`confirmed` 的週次變多，見 [B5](#spec-b)。 |
| R6 | 節次加 E、F（22:00–23:50）。上課時段可用空白分隔。 | `extract.py` | 無。 |
| R7 | Groq：輸出上限 7600 → 4600 tokens。遇 413 時自動縮小上限重試一次。gpt-oss 模型設 `reasoning_effort: low`。沒有 API key 時直接報錯。 | `extract.py` | 無。README 仍寫 7600，需更新。 |
| R8 | `NCU_SYLLABUS_DB` 可覆寫 DB 路徑。 | `storage.py` | 兩邊路徑要指向同一檔案，見 [A4](#spec-a)。 |
| R9 | `web.py` 檢查 Host／Origin，PUT 只收 JSON，回應加 `no-store`。在 `/planner/` 提供 PWA 靜態檔，埠號可用 `NCU_PLANNER_PORT` 改。 | `web.py` | 部署入口，見 [F1](#spec-f)。 |
| R10 | 新增 9 項測試（目錄、分頁、快取、413、週次範圍、初始化帳號）。 | `test_*.py` | 無。 |

**已決定並併入 `release/v1`（2026-12-02）。**

| # | 決定 | 實際改動 |
|---|---|---|
| R1 | 不採用，維持「學期_課號」。 | `build_result` 改回 `115-1_CE3007-A` 格式。重新擷取時沿用 DB 中原有鍵的邏輯保留。測試改為驗證鍵格式。 |
| R2 | 不用全天，改成合理預設再讓人改。 | `initialize_planner_state` 未帶 `weekly_slots` 時預設每天 08:00–23:00（`PLANNER_DEFAULT_HOURS`），也接受使用者自選的 `weekly_slots`。PWA 需在初次設定提示使用者確認時段。 |
| R9 | 先採用，單一入口（F1）定案後再調整。 | 發行版還沒有 `frontend/dist/`，PWA 前端併入前 `/planner/` 會回 404。 |
| R3–R8、R10 | 全部採用。 | R7 同步把 README 的 7600 改為 4600。 |

驗證：Python 31 項、Node 66 項測試通過。

`review.html` 兩版相同。PWA 分支的 `doc/` 是 `main` 的舊規格副本。`doc_template/` 只差 `weekly_schedule` 的一行註解，見[非關鍵總表](#non-key)。

<a id="spec-a"></a>

## A. 模組邊界：排程器怎麼向 Ryan 取資料、寫回資料

**要決定什麼。** Ryan 對外提供哪些讀取與寫入介面、用什麼形式。排程器產生的學習結果（速度、章節掌握度）存在哪、由誰寫入。帳號由誰建立。

**現況。** Node 以唯讀連線直接查 Ryan 的 SQLite（`users`、`courses`、`user_course_states`）。完成回報時，Node 以 `ATTACH` 直接改寫 `user_course_states.data_json` 的 `speed`、`chapter_mastery`。Ryan 的 `PUT /api/v1/user-state` 禁止改這兩欄。覆核頁儲存整份學習狀態，若回報剛好在它驗證後、寫入前提交，新樣本會被舊值蓋掉。（`src/syllabus-source.ts`、`src/feedback-routes.ts:51–146`、`src/server.ts:277–293`、`syllabus_extracting/user_state.py:80–99`）

依原則 1，「排程器直接寫 Ryan 的 DB」要改掉。兩程序同時存檔的問題，也改歸 Ryan 處理。

**已決定（2026-12-02）：A1–A5 全部採用建議。**

| # | 決定 | 實作 |
|---|---|---|
| A1 | 直接讀 SQLite，三表的表名、主鍵、`data_json` 格式列為 Ryan 對外契約。 | Node 只以唯讀連線開啟 Ryan 的 DB。 |
| A2 | 速度與章節掌握度存排程器自己的 DB。 | `.planning-checkpoints.sqlite` 新增 `learning_states` 表，完成回報只寫這張表與 `saved_plans`，移除 `ATTACH`。舊資料列的 `speed/chapter_mastery` 只在第一次回報前作為唯讀的初始值。Ryan 的 `build_course_state` 不再建立這兩欄。偏好（熟悉度、難度、目標、`active`）只能經 Ryan 的介面修改，Node 的 `PUT /api/users/{user_id}/courses/{course_key}` 在正式來源回 409。 |
| A3 | 帳號由 Ryan 的 API 建立（`planner-user-state`、`user-state`），PWA 與 viewer 顯示目前 ID 並可輸入既有 ID 切換，不做帳號清單。 | PWA 端待改。 |
| A4 | Python 與 Node 共用 `SYLLABUS_DB_PATH`。 | `storage.py` 依序讀 `NCU_SYLLABUS_DB`、`SYLLABUS_DB_PATH`（相對路徑以專案根目錄為準）、預設路徑。 |
| A5 | Ryan 改格式要升版並附遷移，排程器補相容測試。 | 規則，無程式改動。 |

| 項目 | 現況 | 選項與建議 | 決定者 |
|---|---|---|---|
| **A1 讀取介面形式**【待決定】 | 排程器直接讀三表 SQL 與 `data_json`。 | (a) 維持直接讀，Ryan 把三個表名、主鍵、`data_json` 格式當成對外契約，改動前通知。(b) Ryan 提供 HTTP 讀取端點，回傳使用者設定、個人課程、學習狀態。**建議 v1 用 (a)，排程器只讀。** Ryan 日後要改表時再換成 (b)。 | Ryan |
| **A2 速度與掌握度的寫入**【待決定】 | 排程器直接寫 Ryan 的 DB。 | (a) Ryan 開一個寫入介面，只收 `speed`、`chapter_mastery`，交易和防覆蓋由 Ryan 負責。(b) 兩欄改存排程器的計畫 DB，Ryan 的 DB 不存。**選 (b) 時，覆蓋問題直接消失**，但 Ryan 的模板 `3_user_state` 要拿掉這兩欄。資料放哪依原則 2 由 Ryan 定，Bmy-hi 一起確認回報流程。 | Ryan、Bmy-hi |
| **A3 帳號建立與識別**【待決定】 | 三個入口各用不同 ID：viewer 用 `u_0001`、覆核頁用 `demo_user`、PWA 自建 `planner-UUID`（存在 localStorage）。 | 帳號是 Ryan 的資料。由 Ryan 定建立帳號和選回既有帳號的介面，PWA 與排程器都用同一個 ID。驗收：同一帳號從選課到完成回報全程走得通。 | Ryan（PWA 照做） |
| **A4 正式 Python 與 DB 路徑**【依原則】 | Ryan 分支與 PWA 分支各有一份 `syllabus_extracting/`。 | Ryan 決定 [R1–R10](#pwa-split) 中哪些併入，最後只留一份。DB 路徑只能解析出一個。排程器用 `SYLLABUS_DB_PATH` 指向 Ryan 指定的檔案；若 A1 選 HTTP，改成服務網址。 | Ryan |
| **A5 格式升版**【依原則】 | 排程器的 `supportedVersion` 收 `1.5`、`2.0`。 | 相容的選填欄位：Ryan 先通知。改名、刪欄、改型別或語意：升版並附遷移方式。排程器跟著改讀取端並補測試。 | Ryan 主導，排程器配合 |

<a id="spec-b"></a>

## B. 課程完整性：什麼樣的課可以交給排程

**要決定什麼。** 依原則 2、3，由 Ryan 定義「可交付排程」的條件與標示方式。排程器只做一件事：完整就排，不完整就警告並且不排。

**現況。** Ryan 的 `validate_course` 接受空的起訖日、空配分、未定日期的評量，所以存課成功不代表能排。新擷取的課程起訖日一律是 `null`，PWA 的覆核編輯器又沒有起訖日欄位，結果填完週進度仍會整科被略過。排程器目前會自行推算：配分由同類評量均分、缺的每週日期從開課週補算、更正過時的週次、只排除缺日期的單一評量。（`syllabus_extracting/personal_course.py` 的 `validate_course`、`src/syllabus-source.ts:19–95`、`frontend/dist/syllabus-integration.js` 的 `editor`）

| 項目 | 現況 | 選項與建議 | 決定者 |
|---|---|---|---|
| **B1 必填欄位**【待決定】 | 排程器要求：起訖日、評分類別齊全且合計 100、評量有日期、有章節或週主題。Ryan 只在配分全填時才檢查合計。 | Ryan 列出可排的最低條件。建議至少包含：課程起訖日、評分合計 100、每個評量有日期與配分、每週有日期範圍。合計的容差以 Ryan 為準（Ryan 0.01，我們 `1e-8`，我們改成 Ryan 的值）。 | Ryan |
| **B2 不完整的粒度**【待決定】 | 排程器目前只排除缺日期的那個評量，其餘照排。 | 依原則 3，排程器預設**整科不排**。若 Ryan 的規格允許把個別評量標成「待定」，排程器才只略過那一項。需要 Ryan 決定是否有「待定評量」這種狀態。 | Ryan |
| **B3 由誰判定完整**【待決定】 | 排程器自己檢查。 | (a) Ryan 在資料中標示（例如狀態欄位），或提供檢查介面回傳缺漏清單。(b) 排程器依 B1 自行檢查。**建議 (a)**：覆核頁和 PWA 存課時就能提示使用者去補，排程器的警告與 Ryan 的規則不會不一致。 | Ryan |
| **B4 推算歸 Ryan**【依原則】 | 推算在排程器裡，只改記憶體副本，不寫回。 | 配分均分、補每週日期、更正週次，若要做就由 Ryan 在覆核或存檔時做、寫入 DB 並標 `estimated`。**排程器移除自己的推算**，改成依 B1–B3 警告並略過。 | Ryan（是否推算），排程器（移除） |
| **B5 推估週次可排程**【已決定】 | 課綱有授課週數但未列每週主題。 | Ryan 依原文主題分配週次，缺主題時使用通用週標籤，標為 `estimated` 並附依據。PWA 與覆核頁顯示提醒，其餘資料齊全即可排程。 | Ryan、PWA |
| **B6 ID 穩定性**【依原則】 | R1 把 `course_key` 加上序號；實測課號已含班別字尾，加序號不是必要的（2026-12-02 抓 115-1 全校課程目錄）。重新覆核若換掉章節 ID，既有掌握度的引用會失效，整次讀取都會失敗。 | `course_key`、章節 ID、評量 ID 的規則和遷移方式由 Ryan 定。排程器需要的只有：ID 不變；要變時給遷移方式並通知。 | Ryan |
| **B7 上課時段以哪個來源為準**【依原則】 | `65cdea8` 起，PWA 存課前用課程目錄的 `sessions` 覆蓋課綱擷取的 `course.sessions`。 | 這是資料正確性問題，依原則 1 歸 Ryan：由 Ryan 決定以目錄或擷取結果為準，在 Ryan 模組內處理。PWA 不要在送出前改資料。 | Ryan（PWA 照做） |

**學期日期（已實作）。** PWA「基本資料」與覆核頁共用 `PUT /api/v1/user-state`。儲存學期起訖後，課綱模組一次更新該帳號同學期所有已存課程的推估日期與排程資格，保留人工修改。

課綱模組依評分類別與配分原文補足考試場次，採用各場明列配分或均分類別配分，依考試種類推估週次並附原文依據；已存課程可用 `--recheck` 或儲存學期日期重新推算。

**共用課綱擷取（已決定並實作）。** 同類別百分比可按原文加總或乘算，推算結果附算式並標為 `estimated`。單項配分、評量日期或章節無法核對時，保留課程並逐項提醒。配分總和異常保留原值供覆核，逐週主題可依原文重新分配。1151 學期 6 門課共 12 份 Groq 回應已離線重播，設定學期開始日後 6 門個人課程皆可排程。

**排程器這邊的後續改動（照 B 定案後執行）。** 移除 `inferWeights` 和每週日期補算。依 B2 的結論改寫 `readyCourse`。`data_warnings` 的訊息改成「缺什麼、去哪裡補」。

<a id="spec-c"></a>

## C. 可讀書時段

**要決定什麼。** 可讀時段規則的資料格式、誰能寫入、新帳號預設值，以及哪些外部行程要扣掉。依原則 2，格式由 Ryan 定。只有非常時期依原則 4 保留討論。

| 項目 | 現況 | 選項與建議 | 決定者 |
|---|---|---|---|
| **C1 非常時期（限期加開時段）**【保留待議】 | 短期缺口時，排程器建議「加一條有起訖日的規則」，每天取符合日期且起日最晚的一條。Ryan 的 `validate_state` 只收**一條永久規則**（`valid_from/valid_to` 都要是 `null`），PWA 分支也一樣。所以建議存不進去，目前只能改原本的永久規則或接受待排。（`src/shortfall.ts`、`src/availability.ts:34–41`、`syllabus_extracting/user_state.py:33–69`） | 排程器需要這個能力。建議：索引 0 保留永久規則，後面允許多條有合法起訖日的限期規則，套用同樣的格線與上限檢查。使用者在 PWA 選定實際時段後，經 Ryan 的介面寫入。覆核頁只編輯第一條時，要保留其餘規則。**請 Ryan 評估能否支援，以及 v1 是否必要。** | Ryan、排程器 |
| **C2 新帳號預設時段**【待決定】 | R2 讓 PWA 建立的新帳號七天 00:00–24:00 都可讀。Ryan 原本的覆核頁則要求至少設一格。 | 依原則由 Ryan 決定。排程器的需求：可讀時段應由本人確認，否則凌晨也會排任務。建議 Ryan 改成初次設定必填，或給合理預設（例如 08:00–23:00）並要求 PWA 讓使用者確認。 | Ryan |
| **C3 全域預設值**【依原則】 | 依「單次分鐘／每日上限分鐘／考前天數／休息分鐘」：Ryan 新帳號 50／180／3／10，PWA 畫面 45／120／7，休息沿用 Python 的 10。 | 以 Ryan 為準。PWA 先讀回帳號的現有規則填表，存成功後才可要求規劃。 | Ryan（PWA 照做） |
| **C4 行事曆與生活行程**【待決定】 | 模板有 `calendar_sources/calendar_events`，排程器也會扣除 busy 事件，但 Ryan 的 DB 沒有事件表，也沒有匯入功能。PWA 的自訂生活行程只存在瀏覽器裡。 | 決定 v1 是否要扣這些時間。要的話，資料存在 Ryan 那邊（原則 1），由 Ryan 提供存放與讀取方式，排程器的讀取已經支援。**建議 v1 不做 ICS**。PWA 的自訂行程要佔用讀書時間，就經 Ryan 的介面存成忙碌時段。 | 全員（範圍），Ryan（格式） |

**已決定（2026-12-02）**

| # | 決定 |
|---|---|
| C1 | v1 要做。`availability[0]` 是永久規則，後面可接多條限期規則（`valid_from/valid_to` 皆必填），檢查規則相同（30 分鐘對齊、不重疊、上限合理），限期規則之間的期間不可重疊。語意是**取代**：限期規則是該期間完整的時段表，PWA 先帶入平常的時段讓人加開。過期規則保留。流程：排程器回傳建議 → 使用者在 PWA 選時段 → 經 Ryan 的 `PUT /api/v1/user-state` 存入 → 呼叫草稿決定端點重排。 |
| C2 | 已由 R2 決定：預設每天 08:00–23:00，可修改。 |
| C3 | 以 Ryan 的預設值為準（50／180／3／10），PWA 讀回填表。 |
| C4 | v1 不做 ICS 匯入。PWA 每週固定的生活行程從 `weekly_slots` 扣掉，單次行程存成 `date_overrides`，皆經 Ryan 的 `user-state` 存入，不新增資料表。 |

<a id="spec-d"></a>

## D. 排程 API：PWA 改用排程器的介面

**發行版決定。** PWA 依排程器介面產生計畫，從中央課程目錄選課。服務或模型無法使用時保留輸入，在原操作處提供重試。下表對照原型與發行版。[介面規格](interface.md)

| 項目 | 原型行為（歷史） | 改接方式 | 標記 |
|---|---|---|---|
| **D1 產生計畫** | `window.NCUAnalysisEngine` 的 provider 是 `mock`。 | 改呼叫 `POST /api/plans`，傳 `user_id` 與 `scope`（`from/to/course_keys`）。分別處理已排好的計畫和 `needs_decision`。產生期間顯示 `/api/planning-progress`。 | 【依原則】 |
| **D2 任務與時段** | 任務 `id` 是數字，每項只有一組 `day/time/duration`。按鈕呼叫 `Number(dataset.id)`。 | 保留字串 `task_id/block_id`。清單按任務計數，行事曆逐段畫 `schedule_blocks`，逐段回報時傳 `block_id`。 | 【依原則】 |
| **D3 計畫保存** | 整份計畫存在 localStorage。 | 用 `GET /api/plans/latest?user_id=…` 恢復，歷史用 `plan_id` 載入。localStorage 只放 UI 偏好。 | 【依原則】 |
| **D4 每科偏好** | 熟悉度是三種文字、難度四種，`targetScore` 是字串（60–100）。覆核時不送偏好。 | 照 Ryan 的格式：`familiarity/difficulty` 為 1–5 整數，`target_grade` 為 0–100 整數。首次存課傳 `study_preferences`，之後走 Ryan 的偏好端點並讀回。 | 【依原則】 |
| **D5 警告與缺口決策** | mock 回 `warnings/reasons`，重排走本機流程。 | 顯示 `data_warnings`（整科略過與排除項目）與時間不足（整體或短期）。用 `POST /api/plans/drafts/{draft_id}/decision` 重排或接受待排。保留 `pending_reason` 與逾期任務的跳過／延期。 | 【依原則】 |
| **D6 何時產生計畫** | 存設定和完成設定都會跑一次 mock。 | 正式版每次產生都會呼叫 AI，只在使用者按「產生計畫」時呼叫一次。之後改設定只提示重排（`latest/adjust`），不整份重產。 | 【非關鍵・已判斷】 |
| **D7 移除課程** | `removeSection` 只清畫面上的課表格子。 | 退選：經 Ryan 的介面改 `active`。本次不排：放進 `scope.course_keys`。空清單表示全部可排的課。 | 【非關鍵・已判斷】 |
| **D8 日期範圍與學期** | 學期固定 `1151`，規劃範圍沒有上限。 | 範圍最多 365 天（後端限制），學期清單用 Ryan 的目錄。 | 【非關鍵・已判斷】 |
| **D9 課程補充** | 筆記、圖片存在 `courseSupplements`，不送進規劃。 | v1 不當規劃輸入。PWA 標示「僅供個人參考」。 | 【非關鍵・已判斷】 |
| **D10 今日行程與理由** | 畫面加入午晚餐、彈性時間，另有示範理由與進度百分比。 | 理由改用 `task.reason`、`notes`、`schedule.summary`。餐休這類畫面補上的項目標示為非任務。 | 【非關鍵・已判斷】 |

<a id="spec-e"></a>

## E. 完成回報與動態調整（Bmy-hi）

**要決定什麼。** 回報的語意（重送、部分完成）、回報對下一版計畫的影響，以及課程或目標改變後由誰觸發重排。學習結果寫到哪裡見 [A2](#spec-a)。

| 項目 | 現況 | 選項與建議 | 決定者 |
|---|---|---|---|
| **E1 重送與冪等**【待決定】 | 完成回報沒有報告 ID。任務還沒全部完成時，同一段重送會重複計入速度與掌握度。（`src/feedback.ts:95–159`） | 建議用戶端產生穩定的 `report_id`，同一 ID 重送就回傳原結果。用多段任務驗收。 | Bmy-hi、排程器 |
| **E2 部分進度與撤銷**【依原則】 | PWA mock 有百分比進度和取消完成。後端只收整段或整項完成，沒有撤銷。 | 依原則 5，v1 照後端：只回報確實完成的段落，PWA 拿掉百分比與撤銷。之後要不要支援由 Bmy-hi 決定，屆時要先定剩餘量、速度樣本、掌握度與衍生複習怎麼更正。 | Bmy-hi（後續） |
| **E3 首次掌握度與雙重補償**【待決定】 | 章節第一次直接採用本次理解分數，分數 ≤ 2 又會新增複習。交接實測：一項任務 85 → 145 分鐘（+73%）。目前已記錄，暫不修改。 | 討論第一次改用「整科熟悉度與本次分數的平均」，以及低分時是否仍加複習。比較包含複習分鐘在內的總需求。 | Bmy-hi、排程器 |
| **E4 自動複習期限**【待決定】 | 父任務期限還在未來就沿用（可能只到明天）；期限已過反而給七天。上限用計畫結束日，不是單科結束日。（`src/feedback.ts:200–205`） | 決定最短複習時間，以及考試日、單科結束日、計畫結束日誰優先。用「父期限是今天」和「明天」各驗收一次。 | Bmy-hi、排程器 |
| **E5 速度公式複核**【待決定】 | 逐段回報以該段長度為預估值。以估時當時的速度係數為基準。從第一筆起做 70／30 的移動平均，比值限 0.4–2.5。舊實作 `786fd41` 用整項估時與目前係數。 | 請 Bmy-hi 複核分母、係數快照、第一筆樣本，以及舊資料缺 `speed_factor` 時的回退值。 | Bmy-hi |
| **E6 課程或目標改變後**【待決定】 | `latest/adjust` 只重估、重排既有任務。目標成績或評量改變要重拆任務，目前只能整份重產（呼叫 AI）。`afterCourseUpdate` 只有測試在呼叫，Ryan 存課後不會通知排程器。 | 決定 Ryan 存課後由誰通知（介面形式跟著 A1 走）、誰判斷是重排還是重產、誰提示使用者。另外討論只重產受影響的單科並保留既有回報。 | Bmy-hi、Ryan、排程器 |
| **E7 停修與重新啟用**【待決定】 | 停修後重排，該課未完成的任務標 `superseded`，釋出未來時段。重新啟用後要整份重產才會有新任務。 | 和 D7 一起定：退選是否走「改 `active` → 重排」。重新啟用時引導整份重產，或提供單科恢復。 | Bmy-hi、排程器 |
| **E8 漏做檢查端點** | `POST /api/plans/latest/missed` 只檢查不重排。`adjust` 本身也會標漏做。 | 保留 `missed`，viewer 已在用，成本低。PWA 要先提醒再決定重排時才呼叫。 | 【非關鍵・已判斷】 |
| **E9 舊分支退場** | 舊 `origin/feat/dynamic-adjustment` 有另一套 `reschedule.ts` 和 `POST /api/plans/latest/reschedule`。 | 不再合併舊實作。Bmy-hi 盤點有沒有外部呼叫者後，封存分支。 | 【依原則】 |

**已決定（2026-12-02）**

| # | 決定 |
|---|---|
| E1 | 不用 `report_id`。已標為完成的時段再收到回報，回 409「這段已回報過」，不重算；前端當作成功處理。 |
| E2 | v1 只回報確實完成的段落或整項，不支援百分比與撤銷。 |
| E3 | 章節第一次回報的掌握度取「整科熟悉度與本次理解分數的平均」；理解 ≤ 2 仍新增複習任務。 |
| E4 | 自動複習期限 = 今天 +3 天（原任務期限更晚則沿用），但不晚於相關考試日、課程結束日、計畫結束日中最早者。 |
| E5 | 請 Bmy-hi 複核速度公式；舊回報缺 `speed_factor` 時用當時的課程係數。 |
| E6、E7 | 排程器在計畫中記下各課資料的更新時間，讀取時比對，有變更就在 `reschedule.reasons` 提示。只有日期變動就重排；評量增刪、目標成績改變或重新啟用時，只重新產生該課的任務：保留已完成回報，舊的未完成任務標為 `superseded`，其他課不動。 |
| E8 | 保留 `missed` 端點。 |
| E9 | 不再合併舊實作，Bmy-hi 確認沒有外部呼叫者後封存舊分支。 |

<a id="spec-f"></a>

## F. 部署與整合（全員）

**要決定什麼。** 使用者開哪個網址、內部服務怎麼分流、v1 的範圍，以及各分支怎麼併。

| 項目 | 現況 | 選項與建議 | 決定者 |
|---|---|---|---|
| **F1 單一入口與埠號**【待決定】 | Node 在 `127.0.0.1:3000` 提供 viewer 和排程 API，會檢查 Host／Origin。PWA 分支的 Python 在 `8765/planner/` 提供 PWA。不同埠是不同來源，瀏覽器從 8765 直接呼叫 3000 會被擋。 | 選一個對外網址，由它代理另一個服務：`/api/v1/` 給 Python，其餘 `/api/` 給 Node。代理要符合 Node 的 Host／Origin 檢查。 | 全員 |
| **F2 Service Worker** | PWA 的 SW 啟用時會刪掉同源所有其他快取（包括 viewer 的），只排除 `/api/v1/`，其餘 GET 都會寫入快取。 | PWA 只清自己前綴的快取、只快取列出的靜態檔、排除整個 `/api/`，避免離線時拿到舊的計畫或個資。 | 【非關鍵・已判斷】PWA 照做 |
| **F3 v1 範圍**【待決定】 | 已用測試 DB 搭配真實 Gemini 跑通「產生 → 回報 → 寫回 → 重排」。真實 NCU 課綱搭配 Groq 尚未驗證。沒有密碼驗證。 | 確認 v1 是否以「單機、單人、同源」交付。C1（非常時期）、C4（ICS）、真實課綱驗收是否為發行條件。 | 全員 |
| **F4 合併流程**【待決定】 | `release/v1` 已含 Ryan `53bcfd2` 與 Bmy-hi 的測試。PWA 分支尚未併入，裡面同時有 PWA 前端與 Ryan 模組的改動。 | 收件點是 `release/v1`。Ryan 先確認 [R1–R10](#pwa-split)，由 Ryan 把認可的部分併入 `syllabus_extracting/`。PWA 前端（`frontend/`）另外併。驗收後再開往 `main` 的 PR。 | 全員 |
| **F5 測試門檻**【依原則】 | Node `npm test`、Python `unittest` 兩套。 | 合併前兩套都要跑完，跨語言案例不能跳過。另指派一人用同一帳號驗收「覆核 → 產生 → 完成 → 寫回 → 重排」。 | 全員 |

**實作狀態（2026-12-02）**

| # | 狀態 |
|---|---|
| D | PWA 已改接排程器 API（D1–D10），改動在分支 `feat/pwa-scheduler-api`（工作目錄 `../course-scheduler-pwa`），並複製到 `release/v1` 的 `frontend/` 供整合測試。需 PWA 負責人審。 |
| F1 | **暫定採用建議做法**，方便現在就能整合測試：使用者只開 `http://127.0.0.1:3000`，Node 把 `/api/v1/`、`/planner/`、`/review` 轉送給 Python（`src/syllabus-proxy.ts`）。`npm run dev` 一次啟動兩個服務。仍需全員確認。 |
| F2 | 已照非關鍵判斷修改 PWA 的 Service Worker。 |
| F3、F4 | 待全員決定。 |
| F5 | Node 88 項、Python 50 項測試通過；PWA 瀏覽器自動測試尚未完成。 |

<a id="non-key"></a>

## 非關鍵分歧總表（已判斷，不需討論）

| 項目 | 判斷 | 執行者 |
|---|---|---|
| 被略過的課的上課時間 | 目前整科被略過時，它的上課時間不會從可讀時段扣掉。改成：只要上課時段與起訖日有效，就照樣扣除；缺起訖日則在警告中說明無法扣除。 | 排程器 |
| 配分合計容差 | 改用 Ryan 的 0.01（B1）。 | 排程器 |
| `doc_template` 的 `weekly_schedule` 註解 | 發行版寫「可安排預習或補讀」，Ryan 與 PWA 的副本寫「何時教完才開始讀」。這描述的是排程器怎麼用資料，而排程器確實會在排不下時提早預習，所以維持發行版的寫法。 | 排程器（Ryan 併檔時沿用） |
| 測試資料的考前天數（7 天） | 測試資料只供排程器的測試用，不影響 Ryan 新帳號的預設值。 | 不需處理 |
| 節次 E、F（22:00–23:50） | 排程器用分鐘處理時段，沒有影響。 | 不需處理 |
| `syllabus_extracting/README.md` 的 token 上限 | 程式已改成 4600，README 仍寫 7600。 | Ryan |
| D6–D10、E8、F2 | 見各表。 | 見各表 |

## 建議討論順序

1. **Ryan**：先確認 PWA 分支的 R1–R10，再談 A1–A3、B1–B3、B5、C2。C1 照原則 4 保留，一起評估做法。
2. **Bmy-hi**：A2（和 Ryan 一起）、E1、E3、E4、E5、E6、E7。
3. **PWA**：D 類與 F2 是照做清單，直接交付。只需參與 F1。
4. **全員**：F1、F3、F4，以及 C4 的範圍。
