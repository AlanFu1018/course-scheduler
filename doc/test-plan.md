# course-scheduler 發行驗收與測試計畫

**最高優先是用同一帳號走通兩個寫入邊界。** 覆核存課、學期日期、偏好與非常時期時段都要經 Python 驗證。完成回報則必須在 Node 計畫庫內一次提交，重送同一段後，學習樣本與計畫內容都應維持第一次提交的值。現有測試已打通 Python 存課 → Node 讀課，也已驗到正式課綱庫在 Node 回報前後逐位元組相同。兩段之間仍缺少使用真實 HTTP、同一套資料一路跑到草稿決定的測試。

查核日期為 2026-12-02。範圍為 `release/v1`（HEAD `2fe9818`）與 `feat/pwa-scheduler-api`（HEAD `65cdea8`），包含讀取當時尚未提交與尚未追蹤的檔案。工作樹有同步實作，以下「直接」表示讀到相應斷言，不表示本次執行通過。此次只執行了 PWA 的語法檢查。完整套件、瀏覽器與雙服務流程均列為實作輪的驗收項目。

依據以 `doc/diff.md` 的分工原則及決議為先。查核時檔內 R、A、C、E 有決議表，B 段仍是討論表，未列出 a–g 的字母。以下 B 項對照 `doc/design.md` 的就緒契約、`doc/interface.md` 的 2.0 資料警告、課綱 README 的學期與推估規則，以及本輪 B 交付規格。D 採改接清單，F2 採快取規則。保留 HANDOVER §5.1–5.5、§5.8 的程式排段、估時、回報與重排原則，資料歸屬以 A/B 為準，重新啟用以 E7 為準。F1 同源代理只用作測試環境，正式部署入口仍待定。

## 一、決議與現有斷言

測試索引置於文末。表中的 `S5` 等代號可查到完整相對路徑與原始測試名稱，均指發行工作樹，另有標註者除外。「間接」表示只測到其中一層。「缺」表示在指定套件找不到對應斷言。C、E、D 的 **pending implementation（實作中）** 係整體交付狀態，該列仍列出已具備的局部覆蓋。

### 課綱模組採用項目

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| R1 課程鍵 | K2 直接比對新鍵 `115-1_CE3007-A` 並區分 A/B。K1、K15 驗搜尋與分析的序號隔離；這兩項沒有驗個人課程鍵。 | 已有含序號的舊鍵重新擷取仍原樣返回，個人課、歷史回報仍可讀；新建鍵無序號。PWA 舊副本有相反斷言，見第二節。 |
| R2 初始化時段 | U1 比對七天所有 `08:00–23:00` 且重送不覆寫；U2 比對自選週一晚間並拒絕 19:15。 | 走 HTTP 及初設畫面，使用者可確認、縮短、重載。另測明確送空清單和未帶欄位的區別，確認 UI 不會把清空意圖靜默還原為七天。 |
| R3 目錄分頁與快取 | K3–K7、K1 直接驗跨頁序號、跨節次共用抓取、記憶體重建後用 SQLite、過期先回舊值後背景更新、逾時保留舊值及失敗可重試。 | 目前以函式代替兩條 GET，TTL 測試跟著實作常數走；以獨立 1,799／1,801 秒的快取年齡查 `catalog`、`by-slot` 的內容與抓取次數。 |
| R4 課名拆欄 | K3 直接比對 `name/name_en/note` 三個值，含巢狀 HTML 與舊快取更新。 | 增加缺英文、缺備註、純中文及目錄 HTTP 序列化。 |
| R5 明列週次 | W1、W2、W12 直接驗英文與全形中文範圍為 confirmed、評量文字不算授課週，未明列週不得冒充 confirmed。 | 同一課交錯 confirmed/estimated，閱覽與覆核後仍能分辨來源。 |
| R6 E/F 與空白分隔 | K4 的 `Mon123/R1 WedF/R2` 能依週三 F 查到序號；只間接驗解析。 | 對 E、F、連續 EF、空白分隔另一教室逐筆比對 weekday、22:00–22:50、23:00–23:50、EF 22:00–23:50 及 room；錯序／重複節次應報錯。 |
| R7 Groq | W5 直接驗 413 後恰兩個 body、4600→3944、同 messages 且無等待；W4 是獨立的 429 重試；W15 驗四次無效生成不覆寫。 | 檢查 gpt-oss 的 `reasoning_effort: low`、其他模型的選項、第二次 413 的終止與無 key 的明確錯誤／零上游呼叫，並查 README 的 4600。 |
| R8 資料庫路徑 | L1 直接驗預設、相對／絕對 `SYLLABUS_DB_PATH`、`NCU_SYLLABUS_DB` 覆蓋及空值回退。S5 驗 Node 正式來源優先。 | Python 由模組目錄啟動、Node 由另一個工作目錄，以同一絕對路徑實際讀到同一個新增帳號。 |
| R9 本機 Web 入口 | U8 用 Python Handler 成功 PUT 且讀覆核頁，只間接覆蓋；缺 Host/Origin、非 JSON、標頭及 /planner/ 部署斷言。S5 用的是 Node。 | 用替代埠啟動，JSON 成功／錯誤均 `Cache-Control: no-store`，錯 Host／異 Origin／非 JSON PUT 回 403 且不寫入；同源 JSON 可讀寫。`/planner` 跳至 `/planner/`；有前端時 HTML/JS 200，缺檔時 404。靜態檔和 JSON 分別驗快取標頭。 |
| R10 保留新增回歸 | 比對 53bcfd2→65cdea8，九項為課程鍵（release 改為 K2）、目錄五項 K3–K7、初始化 U1、範圍 W2、413 W5。K2、U1 的預期隨 R1/R2 決議更新，U2 是額外補強。 | 以分頁、快取恢復、週次、413、初始化等行為驗收。舊文件的「新增 9 項」或通過總數不足以證明這批案例仍被發現、執行。 |

### 模組邊界

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| A1 三表唯讀契約 | S1、S5、S6 直接涵蓋 2.0 讀取、使用者隔離、Python 寫 → Node 唯讀開啟、來源優先與正式檔內容不變。P2 測的是舊型 SQLite/fixture。 | 對實際 Python 產生的 DB 驗 `users(user_id)`、`courses(user_id,course_key)`、`user_course_states(user_id,course_key)` 的主鍵與 `data_json`。同鍵不同人、同人不同課均不串資料；讀取、產生、重排也應能在唯讀來源上完成。 |
| A2 學習結果歸計畫庫 | S5 驗舊初值、一次回報後 `learning_states` 的係數／樣本／掌握度、`saved_plans` 的狀態、另一人隔離與偏好 PUT 409。K9、K13、Z1 驗 Ryan 新列省略學習欄位、舊列保留；F8 注入寫入失敗驗兩者回滾及重試。 | 正式雙服務下連續兩筆、重啟後仍以計畫庫為準；Ryan 同時或稍後儲存偏好不抹掉回報。失敗重送、成功重送分別驗交易全集。Ryan 檔比對應在 Python 沒有合法寫入的區間取樣。 |
| A3 同帳號建置／切換 | U1、U3、K9、S6 分別驗初始化、讀回、人員隔離和跨語言讀取，均未點過 PWA/viewer。 | 兩個 UI 顯示目前 ID，可手輸已存在 ID、切回原帳號；無帳號清單、無偷偷新建，改帳號後計畫、偏好、課表及在途請求都不洩漏前一人的資料。 |
| A4 共用路徑 | L1、S5 直接測兩端各自優先順序。S6 用 Python `storage.DB_PATH` 注入，未驗兩個程序的環境解析。 | 兩程序用同一個 `SYLLABUS_DB_PATH`；清除 Python 專用覆蓋與 legacy 覆蓋，查 `source-info`、帳號、課程鍵。相對路徑另從規定的專案根測。 |
| A5 升版與遷移 | P2、S1、S6、K11 部分涵蓋 1.5／2.0 與舊 2.0 無 readiness 的 `--recheck`。K11 驗指定帳號與全體模式。 | 加最小版本契約資料集；相容新增選填欄保持舊語意，不支援版本／破壞性型別須有可定位錯誤，遷移前後 ID、來源、回報仍相連。每次破壞性變更附版本說明、遷移器與重跑測試。 |

### 課程就緒與 Python 推估

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| B1 最低可排條件 | Q1、Q4、Q6、P3、S7 直接驗課程起訖、類別總和容差 0.01、單項配分／課期內日期、週日期與主題或章節；S7 驗偽陽性 readiness 仍逐科結構檢查。 | 同一批 99.99、100.01、99.989、100.011 經 Python 存檔及 Node 讀取；含零配分、起訖日當天、缺主題只留有效章節，逐欄比對 missing。 |
| B2 整科略過 | S1、S4、S7、Z1 直接比對被略過科目、推估前後資料、`excluded_assessments=[]`、健康科目仍可排；S2 比對略過課的有效上課時間仍占用。 | 同課一項壞、其餘好，所有任務與 LLM 輸入均無該課；有起訖扣課堂、無起訖提示無法扣、停修不扣。初排／草稿／調整傳同一缺漏理由。 |
| B3 Python 宣告就緒 | K10、K11、Q1、Q6、S1、S4 直接驗 `{plannable,missing,checked_at}`、待補欄位、重存與舊列指引，Node 逐條加上課名。 | 覆核預覽 → PUT → SQLite 實值 → Node 警告 → UI 顯示逐項相符；明確測「可儲存但不可排」。 |
| B4 推估歸屬 | Q1–Q6、K10、K12 直接驗 Python 的草稿與存檔推估；S1 逐值比對原始評量和週進度，S7 拒絕修補，且查 DB 仍是錯週次。 | 每個推估欄附可讀的繁中依據；同一筆資料反覆覆核、存檔不重複建考試、不覆蓋人工值。 |
| B5 可使用推估值 | K10 驗 estimated 的日期、配分與週範圍仍 plannable；S6 驗生成的考試可讀，S4 驗合格課可排，W2 驗天然 confirmed。 | 進入實際 `POST /api/plans`，核對使用此考試和日期。PWA 顯示 estimated、confirmed、user_supplied 與依據，編輯一欄只改那一欄的來源。 |
| B6 穩定識別 | K2、K15、K16 驗課程鍵、分析索引與覆核邊界；Q3 驗推估兩次考試列表完全相同；S3 驗舊掌握度引用不存在時警告並略過該章。 | 重新擷取／覆核後相同章節、評量 ID 與已存回報可對回；舊含序號鍵沿用。若真的換 ID，就驗遷移映射；忽略孤立掌握度只是容錯。 |
| B7 上課時段由 Ryan 決定 | K9、K10、K12 直接驗客戶端傳錯時段被官方 sessions/sessions_raw 取代、同課號分班與前導零序號，以及無目錄用分析資料。 | 攔 PWA 的 PUT 比對課程物件，證明 UI 沒在送出前自行覆寫；錯班目錄不得左右考試日期，存後以回傳課程重繪。 |
| a 起訖日 | U5、Q1、Q2、K10 驗學期鍵、週三開課、16 週、18 週預設、明訂學期末截斷及保留已填開始日。 | 兩個學期、週次非連號（用最後編號 N）、缺學期與人工起訖分開；比對 `start_date_meta/end_date_meta.evidence`。 |
| b 每週日期 | Q1 驗開課當週週一到週日與末週，即使週三開課；Q4 保留使用者填的日期範圍。 | 對每一個 w 比對「開課當週週一 + 7(w−1)」起至該週日；跨年、來源 `date_range_meta`、原本 confirmed 的授課內容仍 confirmed。 |
| c 同類配分 | Q1、Q3、Q5、K12 比對 [20,40,40]、混合類別、手改 65 後另一項得 35；Q4 驗受保護欄位。 | 已知總數超過類別值、類別不明、三等分的小數容差、保護的空值都不可產生負數或默認 0；顯示可修正的缺漏。 |
| d 由評分類別補考試 | Q3、K10、S6 驗新增缺少的期末／測驗、type=exam、配分、空 scope、重跑不新增。 | 中英類別（期中/midterm、期末/final、考試/exam/test/測驗/quiz），碰到既有同類時保留原 ID；同名或 ID 衝突需穩定且不覆寫。 |
| e 缺日期考試 | Q3、Q5、Q4、K10 驗 N=16、兩期中第 5/11 週，兩一般考第 8/16 週、期末第 16 週、已知週次優先、無課退週一、有課採最早上課日。 | 用反序列入的週五／週三驗最早日；同組已有日期者照計 k；週次、日期、estimated 和繁中依據四者一起比對。 |
| f 其他缺日期評量 | Q1 名稱含 project，輸入其實是三筆 homework；直接驗末週週四，不足以證明報告或專題分類。P27 測任務種類，未測 Python 推日期。 | 參數化 report/project/presentation，N=16 有課取末週最早上課日、無課取週一、已有日期不改。 |
| g 已知日期校正週次 | Q4、Q5、K10 驗保留 confirmed/user_supplied 的原日期與依據，只修錯週；S7 驗 Node 不修週次。 | 比對修正後 `date.week_meta` 的來源與繁中理由，正確週次重跑不改；跨年及課期外日期仍列缺漏。 |

### 時段（C1–C4 均 pending implementation）

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| C1 永久／限期取代 | U6 驗索引 0、雙日期、閉區間不重疊、閏日、網格與各上限；U8 以真 Python Handler 和極簡 DOM 跑覆核頁儲存後比對原有限期規則。S8 另驗超出可加開量的建議為 null，並真呼叫 Python `save_state`，讀回 2.0，逐值驗期間內取代 slots 與四個參數、期間外恢復；未加時的建議存後仍缺。P14、P23、P24、J12 驗容量和決定，但部分 fixture 可產生正式 API 不接受的規則。 | 同一草稿 → UI 從永久規則帶值讓人加開 → Python PUT → 原草稿 decision；驗首末日、規則移除一個原有格確實消失、過期規則仍在、拒絕重疊後原資料不變。 |
| C2 合理預設 | U1、U2 直接驗服務層七天白天窗及自選；U3 測的是另一個手工建帳流程。 | PWA 首次確認前不產生，確認自選值後重開，用 Node 的 blocks 驗不排凌晨。 |
| C3 全域參數 | U1 只驗帶入的 120 與整體重送，P4 驗 fixture 的 180；沒有一項直接驗四個服務預設再由 UI 讀回。 | 空 settings 初始化一次，比對單次 50、每日 180、考前 3、休息 10；再用不同的既有值測回填、編輯、未編輯欄保留、成功儲存後才可產生。 |
| C4 生活行程 | P5 驗指定日整天／部分可用、課表與 busy 衝突；P26 驗 legacy 全天事件排他終日。U7 驗單次日期唯一、空 slots 表整天忙、有 slots 合法性；U8 驗覆核儲存不丟單次例外。 | PWA 將固定活動從 weekly_slots 切掉、單次活動寫 date_overrides，經 Python 存回；比較同星期兩個日期的剩餘格和排程，重存同一活動不二次扣除。v1 不要求 ICS 匯入或新表。 |

### 完成回報與動態調整（E1–E9 均 pending implementation）

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| E1 重送時段 | J15 已經逐段重送（含任務仍有 planned 段）、比對 409 的繁中 body 與 saved_plans/learning_states 全列快照；整項重送也比對兩表。F3、J2、F9 分別涵蓋外來 block、第一段結果與整項 409。 | 同 block 序列、並行、最後一段重送都須 409「這段已回報過」，無須 report_id。比對 completions、兩種 speed.samples、mastery、auto_review、兩表內容及 updated_at；UI 對此種 409 重讀最新並顯示成功，其他 409 照原因處理。 |
| E2 真實整段或整項 | F2、F3、F9、J2 驗輸入、台北準時性、整項／逐段狀態。 | 用字串 block_id 及明確實際分鐘，未完成段不得誤報；百分比本身不能算完成，不提供撤銷。驗 UI 無任意勾選百分比、歷史版不可操作；測另一任務／帳號的段、缺欄位原樣保留。 |
| E3 首次章節掌握度 | F4 已直接驗既有章節 (4+1)/2→3、新章節 (3+2)/2→3、低分章節清單及新複習估時 85。S5 首筆讀 legacy 有值，不是新章節的案例。 | familiarity=4，首次理解 1 得 3（取整），再報 5 得 4；首次理解 2，即使平均後達 3 仍建複習。驗只建一個父連結、保留既有已學章節、估時與總需求跟隨新掌握度。 |
| E4 自動複習期限 | F10 已逐值驗父期限昨天／今天／明天的 +3、較晚父期限、考試／課末／計畫末分別截斷，以及上限已過時取今天。J15 另驗真回報路由存入的相關考試上限。 | 固定台北 11/20：父今天／明天／昨天，無近上限皆得 11/23；父 11/28 沿用，若考試 11/22 則 11/22。另各讓課末、計畫末單獨成為最早上限，測無關考試不截斷、無評量關聯及已過上限的邊界。端點存入的 review_task.deadline 也要比對。 |
| E5 速度快照與回退 | F11 直接驗舊回報缺快照時以課程當時的 1.5 計兩組觀察（結果 1.5/1.85）；F1、F7、J1、J2 直接驗第一筆仍 70/30、比值 0.4–2.5、係數上限、分母取段長、估時快照、分型樣本門檻。 | 舊 completion 缺 speed_factor 且 task 當前係數不同，回退當時的課程係數；驗上下限 0.3/3、四捨五入、預估與實際分母、每種速度的樣本數。Bmy-hi 對數式的複核另記錄簽認，測試通過不能代簽。 |
| E6 日期變動／單科重產 | J16 走 HTTP 比對日期、目標、增刪與單純 updated_at 的 reasons，adjust 後待重產理由仍在。J17/J18 驗剩餘範圍、prompt 唯一課、保留已回報、學習表未動及立即／缺口成案。F5 是純函式，J3、J4、F9 補重排不呼叫模型。 | 成案保存每課版本，GET latest 讀時偵測日期或內容／目標變更；日期只調整，模型零次。新增／刪除評量及調整目標分別只重產該課剩餘時段的任務；核對 fake 的每次 prompt、他課任務／回報／時段、被替代項目、舊版／新版本鏈，模型失敗或仍是草稿時原版有效。 |
| E7 停修／重新啟用 | J13 驗停修後 done 與部分回報保留、清未來含鎖段；J14 驗資料被移除時退休任務。J13 走 legacy Node PUT，重新啟用只測普通 adjust 後仍無新任務。J18 以記憶體改 active 驗 reactivated → 單科重產。K13 已在正式格式的新、舊列直接驗 active=false/true 的讀回與非布林值拒絕。 | 正式 Ryan API 寫 active=false → adjust；再啟用，latest 指明該課需重產，按單科重產後出現新任務，其餘課不重拆、回報不丟。 |
| E8 保留 missed | F6 對指定台北時間驗確切 missed ID；F9 走真端點但只查陣列非空、trigger、needed。J8 測 adjust 內獨立的漏做判定。 | 對 HTTP 比對只有結束後未完成段變 missed，保留 done，回傳本次新增 ID；第二次兩陣列空，不增版本、不排新時段、不叫模型。 |
| E9 舊分支退場 | 缺行為測試；現有 adjust／missed 案例未檢查舊路由，單元測試也看不到外部呼叫者。 | 查兩工作樹與部署客戶端的 `/api/plans/latest/reschedule` 字串／請求，舊路由 404、現行 adjust 仍可用。Bmy-hi 盤點外部使用方與流量後留下封存紀錄；本次不操作分支。 |

### PWA API 改接（D1–D10 均 pending implementation）與 F2

PWA 工作樹查無涵蓋這些互動的自動化瀏覽器案例。下列後端證據僅支持 API 那一側。PWA 的 `planner-api.js`、`planner-workflow.js`、`planner-settings.js`、`planner-views.js` 及 `sw.js` 是待測程式。

| 決議 | 現有測試及斷言 | 還需驗收 |
|---|---|---|
| D1 使用排程器產生 | P14 驗 POST、草稿及兩種決定，P30 驗固定模型生成與程式排段；無 UI 輪詢斷言。 | 一次點擊送正確 user_id/scope，一份成案、一份 needs_decision；延遲 fake 回應到進度出現，完成／失敗停止 polling，不得以示範計畫冒充成功。 |
| D2 任務與時段識別 | F3、J2、P29 驗後端多段與分段回報；未驗 DOM 或 fetch 的型別。 | 一項兩段加一項零段，清單依 task 計數、週曆逐段；使用非數字、帶前導零和連字號的字串 ID，比對 URL 解碼後的 task_id 與 JSON block_id。 |
| D3 載入最新與歷史 | S5 驗 latest 存有 done；J3 驗 history 與 supersedes。無瀏覽器重載測試。 | 清除／污染舊 localStorage 計畫後重載，以 GET latest 為準；切至歷史用 plan_id、唯讀，切回最新、換人時不串版本，儲存空間無正式 tasks/blocks/completions。 |
| D4 各課偏好 | K9、K13 驗初次存課 (3,5,90)、後續改值與保留學習資料。F9 有舊版 Node 修改，僅供相容。 | 初次 user-courses PUT 帶 study_preferences，後續 user-state 讀改寫並重新讀回，三欄為整數，邊界 1/5、0/100；拒絕字串、小數、布林、越界且原快照不變。 |
| D5 警告與缺口 | S4、P14、P19、P21、J8、J11、J12 驗完整資料警告、整體／短期、待排原因、skip／extend 與兩種決定。 | UI 從回應呈現課名與逐則補填原因、容量與缺口、pending_reason；逾期才顯示跳過／延期；驗 expired／superseded 草稿的 404/409 恢復。 |
| D6 只有按鈕觸發初排 | P14 驗快取／決定不再推論，F9 的重排 assert LLM=0。未測畫面的事件觸發次數。 | 初設、存課、存時間／偏好、重載共零次 POST plans；按一次產生為一次 POST（模型內部可有多批）；點「重排」只送 latest/adjust，連點不重複請求。 |
| D7 退選與本次不排 | J13 只測 legacy 停修，K13 直接測 Ryan 資料層可切換 active；S2 涵蓋範圍外課照占上課時間。無 UI 送出 scope 的測試。 | 退選走 Python active=false，失敗時格子留著；本次排 A 不排 B 送 `[A]`、B 仍 active；`[]` 表示全部可排，取消全部的介面不能誤送 `[]`。 |
| D8 日期及學期 | K4、K5 只驗指定學期目錄，不驗學期選項；缺 UI／HTTP 範圍邊界測試。 | 用 Ryan 提供的兩個學期測查詢與切換，勿硬編 1151。驗同日、逆序、無效日期、365/366 天。PWA 含首尾計日（+1）；介面文件與 Node 允許 to=from+365（含首尾 366 天）。將差 364／365／366 天分列回歸，依「最多 365 天」統一兩端的含首尾口徑並記錄差異。 |
| D9 個人補充 | 缺。P4 只測 planning-input 不外洩行事曆私欄，沒有上傳筆記／圖片案例。 | 輸入有唯一字串的筆記、圖片檔名／內容；有「僅供個人參考」標籤。檢查 Python／Node 請求及 fake prompt 都沒有補充內容，換帳號隔離。 |
| D10 今日理由 | J3、J8、P31 驗程式寫的 summary/issues，沒有 UI 對照。 | 設唯一 task.reason、notes 與 schedule.summary，比對頁面文字；畫面加上的餐休／彈性時段標成非任務，不列入數量、不提供回報。 |
| F2 SW 快取 | 缺自動案例。PWA sw.js 靜態可見 prefix、ASSETS 及 `/api/` 判斷，本次語法檢查通過。 | 真控制中的 SW 對兩套 API 都繞過，只快取清單內同源靜態資產；更新只清舊 PWA 快取，保留 viewer 與另一應用的快取。離線 API 不得回舊資料。 |

## 二、現有套件的品質與誤判風險

| 檔案 | 核對結果與具體修正 |
|---|---|
| `test/syllabus-source.test.ts` | S1/S7 已把舊「Node 補日期／配分、只排除單一評量」翻成整科拒排與原值不變；S5 明驗 Ryan 檔不變，切勿改回寫入 Ryan 的斷言。S6 是 Python 函式→SQLite→Node，S8 將建議交給真驗證器；都未走 user-courses/user-state 的 HTTP 全流程。S4 僅查一段的數量及 end_time，補該段的 task_id、course_key、起時及期限。 |
| `test/seed-script.test.ts` | Z1 驗了兩個被略過的鍵、新列無學習欄與另一人還原後相等，但對其餘七科及七筆時段多用長度。改比完整可排鍵集合和種子檔內的 weekday/start/end，並驗既有帳號未帶 --reset 的拒絕確實保留內容。種子的 7 天考前緩衝與個人指定的 24:00 都不是 R2 的新帳號預設。 |
| `test/planning.test.ts` | P14 的 capacityFixture 把有效期間寫在索引 0；查核初稿還將兩條同日限期規則 push 以測重試。這在 C1 正式來源不可存。測草稿再送時改為更新同一條規則，以 Python PUT 驗證。P30 的「deterministic」只產生一次，雖驗大量格線，也應再跑一次，排除新 UUID／時間戳後比逐段日期、時間、任務與待排原因。P27 只驗 assessment_id，補 task.type/phase/deadline 與可排狀態。 |
| `test/feedback.test.ts` | F3 的「done 不能再報」本身不足以驗同段重送，但新增 J15 已驗兩表無副作用。查核期間 F9 整項 400 已改 409；F4 已更新首次掌握度與估時、F10 已把舊 +7 換成 +3 和三個上限。尚缺同段並行回報與前端成功呈現。F9 的 legacy DB 可寫偏好是保留的舊模式，且斷言其 speed 樣本仍 0；正式來源以 S5 的 409 為準。 |
| `test/adjust.test.ts` | J17/J18 已驗單科 fake prompt 與兩種成案路徑，對另一科主要查 task_id 與 scheduled，應比對其原有內容、回報及固定時段。J4 驗剩餘比例、完成／鎖段與分鐘，適合保留。J13 結尾「復修後只剩他課時段」僅描述普通 adjust，不能拿來驗單科重產成功；J3、J11 負例有只看 HTTP 狀態的地方，應再驗最新任務、歷史數、兩表與錯誤原因，避免有副作用的拒絕也過關。 |
| `syllabus_extracting/test_personal_course.py` | K7 重試只驗 len==1，換成正確序號、班別、sessions 及抓取次數。K14 的第二個 assertRaises(Exception) 太寬，可針對資料庫完整性／契約例外並驗兩張表。K13 在本輪已把 active 從禁止修改速度／掌握度的負例移出，直接驗新、舊資料列的停修／復修、非布林值與拒寫後回讀。整合缺口剩正式 HTTP 與計畫版本的連動。K15 的 semester+serial 是「共用分析索引」，不是個人課程鍵格式。 |
| `syllabus_extracting/test_course_preparation.py` | Q1 的資料其實是 homework。Q6 部分檢查只有 field 是否存在，補完整 `field,message` 與資料未被改寫。Q1/Q3 的日期、配分、重入比較有鑑別力；再驗各 meta/evidence、強制未就緒與首末日。 |
| `syllabus_extracting/test_user_state.py` | U1 已改 R2 的完整時段值，但沒有驗四個預設參數。U4、U6、U7 多用函式拋錯；補 HTTP 的錯誤欄位及 SQLite 回讀未變。U8 真跑覆核頁 click handler 與 Python HTTP，但 DOM 是替身，不能驗 PWA 的布局／互動。 |
| `syllabus_extracting/test_weekly_schedule.py` | W5 對 token 數值很強，但缺模型選項／第二次 413。W8 只看首項 30，補整組 30/70 及來源。W10、W11 正例只呼叫 build 看不拋錯，可比輸出的相鄰週主題、順序、status；W14 名稱提 invented chapter，實際四個變形都是週資料，另以非空教材表加錯誤章節引用。W7 的「共用擷取不編日期」應保留，真正補日期發生在個人覆核階段。 |
| `syllabus_extracting/test_storage.py` | L1 的環境排列清楚；僅比較解析出的 Path，未建立連線或跨程序讀寫，應由 A4 的 HTTP 案補足。 |
| PWA 工作樹的 Python 舊副本 | `syllabus_extracting/test_personal_course.py::test_section_identity_distinguishes_serials_with_same_code` 仍要求同課號、不同序號產生不同鍵；`syllabus_extracting/test_user_state.py::test_planner_initialization_keeps_existing_settings` 仍斷言七天 00:00–24:00。同樹的 `syllabus_extracting/test_personal_course.py::test_save_reload_users_and_validation` 仍要求客戶端傳錯上課時間就拋錯；release 的 K9 改驗 Ryan 採官方時段。該樹舊課綱測試不能作發行門檻。整合只取 PWA 前端，使用 release 已決議的 Ryan 模組。 |

**連線與時間。** 讀到的指定測試沒有必須使用真 NCU、Groq 或 Gemini 的案例。K1/K3–K8、W4/W5/W6/W15 替換 fetch、SDK、來源或模型；P28、P32–P34 替換 global fetch，其餘生成案例注入模型或替換 generate；F9 與一般 adjust 用遇呼叫就失敗的 fake，J17/J18 則注入可回傳固定任務的模型。S5、F8、F9、J 組、P14、U8 會真的開 loopback HTTP，S6、S8、Z1、K11/U8 會啟動本機子程序。離線門檻應只禁止對外連線，保留 loopback；未預期的外部呼叫直接讓案例失敗。測試環境不繼承個人金鑰、正式 DB 或 .env，暫存目錄每案隔離。

- J 組的 yesterday/today/tomorrow 由固定的 2026-11-21T16:30:15Z 對應台北時間；F9 也有固定可推進的 clock。不能僅憑變數名稱認定會漂移。F8/S5 的 CLI 服務則採真時鐘，回報的日期、on_time、複習期限可能隨日曆改變，即使目前未必直接造成紅燈。
- P14/P15/P18/P29 等使用 `new Date()` 或未傳 now；現在多半只影響 created_at。固定測試時刻與時區，比對業務日期，另測台北 23:59／00:00。K3 使用實時目錄時間、K6 的逾時重試節流應注入同一時鐘；U5 等資料庫 timestamps 可驗 ISO，變動偵測要測同秒修改，避免 sleep(1)。
- P12 的資料用固定亂數種子，仍有 3 秒實牆時間門檻，繁忙 CI 可能偶發失敗。保留功能不變量，在固定規格的效能工作上量時間；P32 的 503 用假 fetch 但真的等待帶隨機抖動的退避，沿用 P33 的假 timer 核對等待量。test/local-server.ts 等啟動輔助應有逾時、stderr 與子程序清理。
- 缺 Python 時 S6/S8/Z1 會 skip，U8 缺 Node 也會 skip。發行驗收先驗 Node ≥24 與 Python ≥3.10，把這些案例「有執行且無 skip」列為門檻；保留本機開發可跳過的便利性。

## 三、同一帳號的離線端到端驗收

### 啟動與資料準備

實作輪新增 `test/release-flow.test.ts` 作為測試驅動。以下命令中的該檔是擬新增項目；其餘套件與所列服務入口已存在。實作輪從發行根目錄執行：

```powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
npm.cmd test
python -B -X utf8 -m unittest discover -s syllabus_extracting -p "test_*.py" -v
node --test test/release-flow.test.ts
```

1. 每案用 mkdtemp 建一個空目錄，放 `syllabus.sqlite3` 和 `plans.sqlite3`。子程序環境將 `SYLLABUS_DB_PATH` 指到前者的**絕對路徑**，移除繼承的 NCU_SYLLABUS_DB、PLANNING_DB_PATH、GROQ_API_KEY、GEMINI_API_KEY。不要用載入 .env 的 npm start。每次驗收採新資料庫，也避免命中上一次生成的 checkpoint。
2. 只預置**共用分析與學期目錄**。用 Python 的 `storage.put_analysis("1151", serial, analysis)` 與 `put_semester_catalog("1151", int(time.time()), rows)`，資料形狀可取 K10、W2 或 S6 的範例。提供 `115-1_CE3007-A`（52015）、`115-1_CE3007-B`（52016），兩者的 source URL 帶各自 serialNo，教材有 Ch1/Ch2、16 筆編號週、有主題、空 date_range；課程起訖為 null。A 的 grading 用 midterm 30、final 50、homework 20，assessments 僅兩筆同類作業，一項確認為 8、另一項空，皆缺日期；A 的官方時段為週三 10:00，分析則列週四。B 用已知合格的成績配置，作為他科對照。可再加 C，其中一個類別權重缺且無法推估，用它驗「可存、整科不排」。目錄要有 name/name_en/note、code、serial_no、semester、sessions、sessions_raw，避免過舊的目錄觸發抓取。使用者、個人課、回報與計畫都從空開始。
3. 以 release 的 Python 起真服務。手動重現的兩個必要設定是 `$env:NCU_PLANNER_PORT='8765'` 與 `$env:SYLLABUS_DB_PATH=<該測試 DB 絕對路徑>`，再執行 `python -B -X utf8 syllabus_extracting/web.py`。自動化可在子程序 import 同一 `web.Handler`，用 `ThreadingHTTPServer(('127.0.0.1',0),Handler)` 取得可用埠後通知驅動；等 GET user-state 回 JSON 才發測試請求。分析與目錄皆由前項命中本機快取，讓任何實際外連或呼叫 Groq 的嘗試立刻失敗。
4. 同一驅動用 Node 24 啟動真正的 HTTP 路由，使用既有 `createPlanningServer` 的 `llm` 與 `now` 注入點。以下為測試內的啟動方式，`runDir`、`fakeLlm`、`instant` 屬於該案例。固定台北時間，初始設 2026-09-07 07:00（即 09-06T23:00Z）；推進至完成／調整時直接改 instant。對 Python 的 checked_at 斷言 ISO 與時區，版本判斷另放同秒修改測例。
   
   ```ts
   const sourceDb = new DatabaseSync(join(runDir, 'syllabus.sqlite3'), { readOnly: true });
   const planDb = new DatabaseSync(join(runDir, 'plans.sqlite3'));
   const server = createPlanningServer(syllabusDbPlanningSource(sourceDb), planDb, {
     llm: fakeLlm,
     now: () => new Date(instant),
   });
   await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
   ```

   由 HTTP client 分別打實際被分配的 Python 與 Node 埠。每個請求設 timeout；finally 關閉 server、DB、Python 子程序，等待退出後清除這次的暫存。瀏覽器測試另設同源代理（第四節）。不要把 PWA 工作樹的舊 Python 服務當成發行後端。

5. `fakeLlm` 實作 `{model:'release-fixture',async generate(prompt,schema)}`，記錄呼叫階段、課程鍵與序列化輸入。依 prompt 的 JSON 資料決定輸出；不要直接回整份計畫，也不要模擬 Node 的排程器。依 `data.weeks` 回每週的 `{from,focus:[{course_key,topic}]}`；依 `data.batch_focus` 用實際 f.id/f.course_key 回 tasks，固定 title、reason、type=reading、phase=learn、合法章節、priority、deadline 與 `estimate:{base_minutes,difficulty_mult:1,familiarity_mult:1,speed_factor:1}`。每個 focus 至少對應一個任務。考試相關 deadline 不超過回傳的 latest_task_deadline。每種情境使用具名固定資料，未知 prompt、缺 focus、超出預期次數直接 fail。UUID 取自回應，跨次跑用 title/course_key 作對照。一個兩週 scope、一批有 focus，正常只有一次 outline 與一次 tasks；一次使用者操作與兩次模型呼叫要分開計數。進度測試用可釋放的 Promise 暫停第一個回應，收到 progress 後再釋放，免用 sleep。

### 驗收步驟與精確比對值

建帳至決定全部使用字串 `qa_115-A`。下表的 A、B、C 都是這位使用者的課；另用不存在的 ID 探測隔離，不另開一套主流程。每步都驗 HTTP body、再 GET 回讀；持久化關卡另以唯讀 SQL 或重啟驗證。

| 步驟 | 操作 | 通過條件 |
|---|---|---|
| 1 帳號與設定 | `GET /api/v1/user-state?user_id=qa_115-A`，再 `PUT /api/v1/planner-user-state` 送 `{"user_id":"qa_115-A","settings":{}}`。 | 先 exists=false、尚未建帳，後為 true。七天 08:00–23:00、50/180/3/10；第二次 initialize 不動原設定。Node source-info.label 為「課綱資料庫」，latest 回 200 null、模型 0 次。 |
| 2 學期日期 | 先取 A 的未補件草稿作對照。以 GET 取完整 state，加入 `user.semesters["115-1"]={start_date:"2026-09-07",end_date:null}`，再 `PUT /api/v1/user-state` 送 `{user_id,state}`。 | 原草稿缺學期起日；PUT 後 GET 精確回傳。試送 2026-02-29 或結束早於開始，回 400 後原學期保留。學期預設末日為 18 週的 2027-01-10，16 週課程末日為 2026-12-27。 |
| 3 選課與覆核 | 以 `courses/catalog?semester=1151`、`courses/by-slot` 選班；用 `GET /api/v1/user-courses/draft?user_id=qa_115-A&semester=1151&serial_no=52015`。以 `PUT /api/v1/user-courses` 送 `{user_id,semester:"1151",serial_no:"52015",course,study_preferences:{familiarity:4,difficulty:3,target_grade:85}}`。同法存 B、C。 | A 存成 115-1_CE3007-A；第 1 週 09-07～09-13，第 16 週 12-21～12-27。期中第 8 週週三 10-28、期末第 16 週週三 12-23，範圍空、各占 30／50，作業分別 8／12。存後 sessions 以目錄週三為準（草稿允許來自分析）；推估有 estimated 與繁中 evidence，原 8 保留 confirmed。編輯單欄後重存驗 user_supplied、考試 ID 不重建。 |
| 4 就緒與排除 | GET user-courses、user-state、Node planning-input；用唯讀查詢比對三表該帳號的 JSON。 | A/B readiness.plannable=true、missing=[]、checked_at 可解析；C=false 且逐項 field/message 可供補件。Node 的 skipped_courses 有 C 與課名加原訊息，無單項偷渡、未改寫 A。有效的 C 上課時間照扣，另以缺起訖的變體驗警告。 |
| 5 初排 | 經 Python 設定可用時段（供測試的 30 分鐘單次、0 分休息、每日 180、19:00–21:00，與預設測試分開）。按一次 `POST /api/plans` 傳 `{user_id,scope:{from:"2026-09-07",to:"2026-09-20",course_keys:[]}}`。fake 安排 A 一項 Ch1 閱讀 60 分、期限 09-07，迫使兩個 30 分段當晚完成；另有可承接的 A 任務，B 一項 30 分、期限較晚；提供空週 focus 時須仍回該週列。 | 產生中 GET planning-progress 有該人階段字串，完成後 null。正式回應有 schedule、tasks、schedule_blocks、notes、data_warnings；A 閱讀分段合計 60，每段 ≤30，B 任務存在，C 不進 prompt／tasks。所有鍵皆字串，期限、可用時段、無重疊、每日上限、休息皆成立；首次無 supersedes，course_versions 可供比對。GET latest 與歷史同版。 |
| 6 逐段回報與重送 | 將時鐘推至 A 的第一個段落結束。將回傳的字串 task_id 放 URL，`POST /api/tasks/{task_id}/completions` 送 `{user_id,block_id,actual_minutes:30,difficulty:3,understanding:2}`。先截取成功後的兩張計畫表，再原封不動重送。 | 首次 200，只有該段 done、任務尚未 done、分母 30、因速度比 1 而 factor=1、樣本 1；首次掌握度 (4+2)/2=3，need_review=true，僅一筆關聯 auto_review、有觸發理由。第二次 **409 且 error=「這段已回報過」**；兩表全列連 updated_at 都相等，其他段仍 planned，來源庫指紋不變。PWA 重讀後顯示已回報。再做並行雙送變體驗一個 200 加一個 409；正式流程可完成另一段以驗整項 done，同時另留未回報的 A 任務供重產。 |
| 7 回饋後重排 | 使用回報內的 trigger/trigger_ref 送 `POST /api/plans/latest/adjust`。 | Fake 呼叫數不變。新 plan_id、supersedes 指舊版；保留已完成段 ID／時間／completions，複習來源及父子關係可追，保留仍有效鎖段並驗未完成分鐘；不壓縮估時。GET 舊版只改 superseded 狀態。 |
| 8 課程變更的兩條路 | 先經 Python 改 A 的某項評量日期、存回，GET latest；用 adjust 取得日期更新版。再經 Python user-state 改 A 的 target_grade 85→90；另以覆核增／刪評量重跑此步。 | 第一次 reasons 指 A/dates_only，同 task_id、期限與排段更新、0 模型呼叫。第二次 reasons 指 A/content_changed，B 沒理由；普通 adjust 仍提示需要重產。相同值重存及同一秒真正改值各測一次，不以 timestamp 有變作唯一證據。 |
| 9 單科重產 | `POST /api/plans/latest/regenerate-course` 送 `{user_id,course_key:"115-1_CE3007-A"}`。預先用固定 fake 為 A 的剩餘範圍配置三個 30 分鐘 reading，due 為稍後要製造短缺的本地日期，其他到期需求置於之後。初次重產時給足容量。 | fake 只收到 A 的課綱、偏好、目標 90 與已完成清單，起日是今天，迄日沿用原 scope.to。成案保留 A 已完成與部分回報、已學結果不增樣本，舊未完成標 superseded，新任務鍵唯一；逐筆比對 B 任務語意、學習狀態、完成與固定段；比較跨版本資料時只正規化外層 plan_id 等版本欄。另在有足夠空檔且無互撞的資料下要求 B 所有時段不移動。 |
| 10 造出短期缺口 | 使用同一帳號，把現在推至三個 A 任務到期日的可讀時段開始前，三項皆尚未回報。經 Python 把該星期的永久格設 19:00–20:00（單次 30、休息 0、日上限 ≥90），其他日仍很寬裕。測試夾具讓另外的任務與保留段不占該日，也不留可提前排的日期，必要時以新的單科重產直接進入相同缺口分支。送 latest/adjust。 | 同一日需 90、可用 60、差 30；其後仍有容量，overall=null、short_term 只有該到期區間，列出 A 與相應 task_ids、可行的 add_time.availability_rule。200 needs_decision 有 draft_id；不得把草稿當正式版，latest 仍為原 active 版本，無縮時或自動改 Ryan 設定。 |
| 11 使用者選格、Python 驗證 | 草稿對話框從永久表帶入完整週時段，起訖取建議。先用測試 client 送 20:15 起點或重疊期間，核對失敗。再 GET 完整 state，在 availability[1:] 新增建議期間的**完整取代表**，保留 19:00–20:00、另開 20:30–21:00。用 `PUT /api/v1/user-state` 實際存入。 | 先 400 且舊 state 未變、未呼叫 decision；後 200，GET 回讀永久與其餘規則逐值不變。Node 在生效日讀到 90 分、隔日用原規則；期間起迄含當天。加開時不替人選格、不直接由 Node 改 SQLite。另以刪掉一格的測例分辨「取代」與「聯集」。 |
| 12 草稿決定與恢復 | 對原 draft_id 送 `POST /api/plans/drafts/{draft_id}/decision`、`{user_id,action:"reschedule"}`；重載 latest、歷史版及 PWA。 | 200 成案沿用 draft_id、正確 supersedes，三項各 30 分，至少一段在新增格，待排清空，無新模型呼叫；原完成記錄及 B 資料保留。成功後相同 decision 回 404，不多一版。另從相同起始 fixture 重跑：不加足時間仍回同草稿；accept_pending 留低優先任務與 pending_reason；別人的草稿 404，調整草稿基底已被取代為 409、前端重讀最新。 |

為了讓步驟 10 可重現，獨立記錄排程時鐘、有效時段與固定工作量。建議把步驟 6–9 完成在 09-07 的已完成段之後，將三項新任務的期限訂為 09-08，步驟 10 切到 09-08 早於 19:00。若初次重產已把其中一項排在前一日，留為未回報讓 adjust 處理 missed，再驗它仍是當日有效需求。臨時規則儲存前後以同一 draft 與同一時鐘比較。日上限、session、break、既有固定段需逐值檢查，避免意外測到全期不足。

另跑兩個獨立分支。其一透過 Ryan 將 A 停修、重排、重新啟用、單科重產，驗保留已完成／部分完成與釋出未來含鎖定的段落。其二讓 4 週以上或總需求不足，驗 overall 的數字、常態時段／降目標建議與接受待排。這兩支都要保留另一科 B 作為比對。

## 四、PWA 自動化與視覺驗收

**本次唯讀檢查結果。** 在 PWA 工作樹以 Node 24.21.0 對 `frontend/dist/` 下的八支 JS 執行 `node --check`，均以 0 結束。涵蓋 app、analysis-engine、syllabus-integration、planner-api、planner-settings、planner-views、planner-workflow、sw。找到本機 Edge 與 Chrome，這一輪沒有啟動瀏覽器或產生截圖，因此沒有執行期主控台／SW 通過證據。

```powershell
Set-Location C:/Users/fuala/ALL/CODE/course-scheduler-pwa
Get-ChildItem frontend/dist/*.js | ForEach-Object {
  node --check $_.FullName
  if ($LASTEXITCODE -ne 0) { throw $_.Name }
}
```

### 無頭瀏覽器要驗的行為

- **啟動同源入口。** 測試代理只監聽 127.0.0.1 隨機埠。`/planner/` 靜態檔讀 PWA 工作樹的 frontend/dist；`/api/v1/`（先匹配）與 Python 覆核頁轉 Python，其他 `/api/` 轉 Node。只接受本機測試頁來源，轉送時讓上游 Host 與 Origin 同為上游的 loopback origin，方法、query、內容型別、body、狀態碼及 Cache-Control 原樣傳遞。瀏覽器全程停在同一 origin。先以 source-info.label、Python exists、`window.NCUAnalysisEngine.provider === "api"` 驗連線。直接以 8765 看見 mock 首頁不能當雙服務通過。
- **啟動與蒐證。** 實作輪用 Playwright 驅動本機已安裝 Chromium（`channel: "msedge"` 或 `"chrome"`，`headless: true`）。可直接指定 `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe` 或 `C:/Program Files/Google/Chrome/Application/chrome.exe`。未安裝驅動時可用 Chrome DevTools Protocol 操作同一瀏覽器。測試用暫存 profile、全新 context、timezoneId=Asia/Taipei，瀏覽器日期與第三節固定時間一致。記錄 console.error、pageerror、未處理的 rejection、requestfailed、request/response 與 DOM；同時保留 proxy 收到的呼叫順序。正常主流程需零未預期錯誤、資產載入完整。故意的 400/409/離線失敗另外標記，核對對話框提示並排除未處理例外。只 dump DOM 或截首頁無法取代網路與 SW 斷言。
- **點選而非只呼叫函式。** 從設定、選課、覆核、計畫、今日、回報、歷史、決定一路操作；對 fake 稍作暫停驗進度正在更新。網路紀錄確認一個明確按鈕動作只送一次初排，存偏好只送 Python，按重排只送 adjust。兩段共用同一個 `task_id`；單元/UI 夾具可用 `t_0007-A`、`b_0003-A`、`115-1_CE3007-A`，全流程採實際回傳值。從 request URL 與 postDataJSON 精確比對、確認 typeof 是 string、欄位無 NaN/null；數字只用在 minutes／評分。未知帳號、舊版與草稿要有明確畫面。
- **回報重送。** 模擬後端已提交但第一次回應丟失，以另一個先前載入的頁籤或網路攔截重送同一 block，驗 UI 對特定 409 視同已成功、重讀最新、不多加樣本，不顯示可再重試的錯誤。一般 409（忙碌／草稿過期）仍走對應流程。查核時 workflow 的 taskMutation 使用 finally 重讀，重讀本身不能證明 409 已轉成成功。
- **資料與還原。** 檢查所有 localStorage keys 及其值，不含正式 plan、tasks、reports 或計畫快照；帳號、UI 偏好及明示私人補充可在本機。污染舊 v4 快照後重新載入，最新與歷史畫面逐值對 GET 的資料。切帳號時延遲舊帳號回應，檢查舊名字、任務及補充不會出現在新畫面。
- **SW 真正接管後再斷線。** 正常安裝、等待 navigator.serviceWorker.ready 並重載至 controller 非空。預建舊 PWA prefix 快取、viewer 快取、無關快取及各自哨兵資產，啟動新版後僅舊 PWA 消失。逐一請求 ASSETS（含實際版本 query）應可離線還原；請求同源未列檔案、其他版本 query、非 GET 都不進 Cache Storage。對 Python user-state 和 Node latest 各連續 GET 兩次，第二次切換後端回應哨兵，兩次都到達伺服器且看到新值；檢查所有 PWA cache keys 無 `pathname.startsWith("/api/")`。切 offline 後兩者必須失敗或顯示無法連線，不能讀出第一份個資；已列靜態首頁仍能開。可再以 Node VM 對 sw.js 派送合成 fetch event，驗兩種 API 從未呼叫 respondWith；真瀏覽器仍須驗更新及離線。
- **失敗可定位。** 個別覆蓋零計畫的 200 null、驗證 400、無法存規則、模型 503、過期草稿、無網路。API 模式的業務錯誤保留錯誤原因，不啟動假生成。整體只用離線資料與本機程序。

### 截圖清單

在 390×844 與 1440×900 各跑同一資料，於穩定畫面截圖，附 user_id、plan_id 或 draft_id 與對應 HTTP 結果。斷言文字、互動與 API 後再看截圖；壞掉或缺少操作的頁要記為未通過。

| 頁面與狀態 | 畫面必須能辨認 |
|---|---|
| 初次設定／切換帳號（含 viewer 對照） | 目前 ID、輸入既有 ID、七天 08:00–23:00 與確認動作；換人後讀到該人的既有數字，無帳號清單。 |
| 學期選課／班表 | 可選另一學期，官方班別、課名／英文名、備註與真實上課時段。退選與本次範圍排除各自有清楚結果。 |
| 學期日期與課綱覆核（含 Python 覆核頁） | 同學期起日／選填末日、推估的課期、週次、期中／期末日期與配分，來源、推估／課綱明載／人工值可區分。補件前顯示缺哪一欄、去哪補；補完後狀態更新。 |
| 各科設定、生活行程與私人補充 | 1–5／1–5／0–100 整數及讀回值；全域 50/180/3/10，固定活動留下兩側可讀時間、單次例外對應該日期。補充旁明示「僅供個人參考，不影響排程」。 |
| 規劃範圍／生成中／生成失敗 | from/to、納入科目與產生按鈕、超長範圍提示、伺服器的階段文字或錯誤原因。只有正式回應才進正式週曆。 |
| 今日／週曆／任務明細 | 同一任務兩段各有開始／結束與狀態，任務與段數分開；reason、notes、summary 與後端一致。餐／彈性行程標非任務。逐段回報表單有分鐘、難度、理解，完成後保留另一段，無百分比輸入或撤銷。 |
| 回顧／歷史／課程變更 | 回報結果與重排理由、「重排剩餘任務」、日期變動與需「重新產生此課」可區分，已完成及複習可追。歷史有舊版 ID／唯讀狀態，可回最新版。漏做時顯示跳過與延期。 |
| 警告與缺口決策 | 缺課綱整科略過及逐項原因；overall 與 short_term 各截一例，應有期間、需要／可用／缺少分鐘、受影響課程、選項。接受待排時顯示每項 pending_reason。 |
| 加開非常時期／儲存失敗／決定後 | 起訖、帶入原週表、使用者選出的新格及上限；非法重疊留在畫面，不消耗草稿。成功後的新版週曆能看到新格與原完成紀錄。 |

## 五、實作輪的測試變更順序

以下檔名與測試名稱為可認領的修改單位，未存在的名稱均為提案。先補尚未跨過的邊界，再補函式內已具備的邊界例；J15–J18、F10/F11、S8、U6–U8 已在本輪工作樹出現，優先擴充而不重建同一套測試。

| 順位 | 檔案與測試名稱 | 具體通過條件 |
|---|---|---|
| P0-1 | 新增 `test/release-flow.test.ts`，`one user reviews, reports, regenerates and resolves a shortfall through both services` | 完成第三節十二步。使用 release Python HTTP、唯讀 Node 來源、隔離計畫庫、注入 fake 與 clock；兩個後端資料所有權、每次產生的模型次數、複習、草稿未提前取代與原 ID 成案皆有持久化證據。 |
| P0-2 | `syllabus_extracting/test_personal_course.py` 的 K13（保留現有的真假值、型別及兩種資料列斷言）；在 `test/release-flow.test.ts` 新增 `withdrawing and reactivating through Ryan regenerates only the selected course`，銜接 J18 | active=false/true 可從正式介面存取，拒絕速度／掌握度與非布林 active；回讀後每個版本、課程與其他偏好正確。停修再啟用能從 UI 單科重產。 |
| P0-3 | `test/adjust.test.ts` 的 J15；新增 `concurrent duplicate block commits exactly one learning sample`；PWA 新增 `frontend/test/reports.spec.js` 的 `duplicate block refreshes as completed` | 兩筆並行恰一次 200、一次特定 409，原版與學習表只增加一份樣本／複習；重新載入保留 done，另一段可回報。一般 409 的呈現要與已回報區分。 |
| P0-4 | `test/planning.test.ts` 的 P14，`test/syllabus-source.test.ts` 的 S8；新增 `decision uses the temporary slots saved by the Python API` | 正式來源 fixture 的索引 0 永久且各限期互斥；先送非法 PUT 證明資料未變，再送完整取代表，驗缺 30 → 0 與首末日、區外回復。透過同一 draft_id 決定，整段零新增模型呼叫。 |
| P0-5 | `test/adjust.test.ts` 的 J16–J18；新增 `course regeneration leaves the control course intact and a failed draft retryable` | 日期／增刪評量／目標／重新啟用分列；只重產 A、全部 prompts 無 B，完成與部分回報逐項比對，B 的內容／固定段與學習樣本完整。失敗與 stale base 時原版保留，舊無指紋計畫能讀、首次調整後建基準。 |
| P0-6 | PWA 新增 `frontend/test/workflow.spec.js` 的 `one generate click, string ids and server-owned history`，與 `frontend/test/sw.spec.js` 的 `keeps foreign caches and bypasses both API namespaces` | 測 D1–D6 及 F2 的真點擊、兩段一項、latest/history、零主控台例外、無殘留輪詢；SW 接管後斷線，API 無快取命中，viewer 與無關快取仍在。 |
| P1-1 | `syllabus_extracting/test_course_preparation.py` 新增 `test_inference_evidence_and_non_exam_deadlines`、`test_stable_exam_ids_after_a_second_review`；`test/syllabus-source.test.ts` 新增 `prepared and contradictory courses keep independent readiness` | 補 f 的三種非考試、同名考試／舊 ID、a–g 的繁中 evidence、已保護值及四個容差界線。驗 Python 與 Node 用相同答案，錯課不上線而課堂仍扣除。 |
| P1-2 | `syllabus_extracting/test_user_state.py` 新增 `test_default_parameters_and_failed_rule_put_are_persistent`；PWA `frontend/test/settings.spec.js` 的 `loads existing settings and preserves one-off overrides` | 四個預設值、既有帳號回填、覆核儲存保留過期規則；一般週行程與單次日期讀回；非法範圍及 24:00 起時應失敗。拒絕時不再進入 decision。 |
| P1-3 | `test/feedback.test.ts` 延伸 F6/F9/F10/F11，`missed is a check and does not create a version` | missed 兩次的精確 ID、數量、版本與模型零呼叫；跨台北午夜，無關考試不截斷、舊估速回退、複習首次低分總需求。使用固定時間。 |
| P1-4 | PWA `frontend/test/settings.spec.js`，`scope exclusions, two semesters and the last permitted day`；`test/planning.test.ts` 新增 `range boundary agrees with the published maximum` | 證明退選已存、本次排除未動 active；切換兩個真目錄學期，日期差 364/365/366 三欄同時列 UI/API 結果，統一含首尾後鎖定邊界。 |
| P1-5 | 新增 `syllabus_extracting/test_web.py` 的 `test_local_json_and_planner_entry`；`test/syllabus-source.test.ts` 新增 `read only Python schema survives an old course key and version migration` | R9 的狀態、標頭、路由及錯誤後內容；A1/A5 查三表與版本，R1/B6 重新擷取舊鍵、章節與評量關聯仍可查。 |
| P1-6 | PWA `frontend/test/workflow.spec.js`，`switching users drops stale responses and local notes stay private`、`shows readiness, review evidence and real reasons` | A3、B5、B7、D9、D10 用辨識字串比對 UI/請求；逐評量的日期／配分來源均可見，後端拒寫仍保留可修正內容。 |
| P2 | `syllabus_extracting/test_weekly_schedule.py` 新增 `test_late_periods_and_groq_retry_limits`（分節次與 SDK 子案例）；`test_personal_course.py` 的 K7/K14；`test/seed-script.test.ts` 的 Z1；`test/planning.test.ts` 的 P12/P30/P32 | 補 E/F 的完整時刻、模型選項與不可重試錯誤；比序號／鍵／時段值並收窄例外；去除真等待，功能與效能分開，兩次固定輸入比對實際排程。 |

**發行判準。** 同一工作樹版本上重跑 Node 與 Python 兩套、確認所有跨語言案例實際執行；第三節每個版本與拒寫步驟有可重現的 DB／HTTP 證據；PWA 的真 API 流程、SW 隔離與視覺清單通過。案例尚缺、只在 mock 畫面成功、或只看到狀態碼者均列為待驗。E9 的外部呼叫者盤點與 E5 的公式複核另外由決議指定的負責人確認。


## 附錄　現有測試索引

每個代號在本文件只代表下列完整測試名稱；順序不代表行號。參數化案例的 `action` 為 `reschedule`、`accept_pending`，`k` 為 6、10、11、12。

### `test/syllabus-source.test.ts`

- S1　`2.0 loads prepared courses, forwards missing messages and directs legacy rows to recheck`
- S2　`skipped classes with valid meeting times still reserve availability outside the selected courses`
- S3　`unknown chapters in merged learning state are ignored and reported for the selected course`
- S4　`initial, decision and adjusted plans report incomplete data even when a saved task becomes unusable`
- S5　`local server prefers SYLLABUS_DB_PATH and leaves Ryan’s file unchanged when saving learning results`
- S6　`Python onboarding and reviewed course can be read directly by Node`
- S7　`structural validation skips each invalid plannable course without repairing it`
- S8　`Ryan saves a shortfall rule and the 2.0 source applies its slots and limits only within its dates`

### `test/planning.test.ts`

- P1　`reads JSONC comments without modifying URLs, Unicode, or null values`
- P2　`SQLite and fixture sources agree and isolate users`
- P3　`fixture courses can omit readiness and grading totals have a 0.01 percentage point tolerance`
- P4　`planning input view exposes timetable and learning settings without private input fields`
- P5　`availability applies overrides, class times and calendar conflicts`
- P6　`the eight timetable courses have complete teaching weeks and block every class`
- P7　`130-minute homework fills late evening slots before October 1`
- P8　`light demand uses the weekly daily target before using hard capacity`
- P9　`55 minutes fit in two legal sessions with a break on a single day`
- P10　`fragmented slots can require rearranging earlier EDF placements`
- P11　`repair respects fixed blocks and their daily minutes outside the failed task window`
- P12　`schedules a seeded semester with ${k} tasks per week within 3 seconds`
- P13　`a task that cannot finish across short slots releases all its minutes`
- P14　`overloaded generation and draft decision: ${action}`
- P15　`the first batch normalizes exam preparation types and sprint phases while preserving estimates`
- P16　`a retry with both a missing focus and excess demand still fails validation`
- P17　`single-task capacity reports short slots and empty eligible windows together`
- P18　`overlapping exam buffers share capacity across generated batches`
- P19　`a semester with too few weekly slots reports only an overall shortage`
- P20　`a recurring weekly deficit is reported once even with weekly deadlines`
- P21　`a 28-day overload and a nested sprint overload both survive when the semester total fits`
- P22　`shortfall reporting includes more than three disjoint overloaded intervals`
- P23　`extra daily minutes are rounded up across uneven free slots and the proposed cap admits the extra time`
- P24　`a cap-only proposal covers earlier deadlines inside the reported interval`
- P25　`an empty timetable still generates tasks and offers slots only on days that can be opened`
- P26　`all-day events block local dates up to the exclusive end`
- P27　`a project preparation title is valid for a homework task`
- P28　`request, internal and Gemini errors get distinct statuses and transient failures retry three times`
- P29　`checkpoint resume reuses weekly analysis and respects the later focus week`
- P30　`16 teaching weeks produce one outline, eight task batches and deterministic placement`
- P31　`two topics in one course-week need separate references and can both finish early`
- P32　`daily quota pauses immediately and 503 retries the same request`
- P33　`429 honors Retry-After and stops after three retries`
- P34　`Gemini adapter sends a structured prompt and reads the returned JSON`

### `test/feedback.test.ts`

- F1　`reading speed follows actual time with a moving average and stays in bounds`
- F2　`completion input is validated and records the estimate at report time`
- F3　`per-block reports finish the task only after every block is done`
- F4　`mastery averages old and new scores and low understanding triggers a review task`
- F5　`reschedule decisions only fire on meaningful changes`
- F6　`missed blocks use local time and scope keeps finished work and locked blocks`
- F7　`estimates are recomputed with the latest speed using the planner formula`
- F8　`fixture completion rolls back both writes on failure and accumulates samples after retry`
- F9　`HTTP flow: report → update speed and mastery → adjust keeps done work and locked blocks`
- F10　`auto-review gives three days unless limited by the assessment, course or plan`
- F11　`a legacy completion uses the pre-report course speed for both observations`

### `test/adjust.test.ts`

- J1　`block feedback snapshots duration and speed, and blends the same observation into both averages`
- J2　`the completion endpoint uses the reported block in its speed update and deviation decision`
- J3　`slow completion creates a review and lengthens only its course in the next saved version`
- J4　`partial work uses the undone fraction and credits locked time while preserving the local clock and breaks`
- J5　`a stored basis scales custom multipliers and a missing basis scales each recognizable multiplier`
- J6　`first adjustment infers table levels and preserves non-table multipliers`
- J7　`accepted pending minutes survive a second adjustment when only completed blocks were retained`
- J8　`adjust detects missed tasks before checking deadlines and counting rescheduled work`
- J9　`a finished planning horizon has no future capacity to offer`
- J10　`a failed version save rolls back supersession and leaves the adjustment draft retryable`
- J11　`fixture routes reschedule eligible missed work and let the user skip or extend overdue tasks`
- J12　`adjustment shortfall forecasts remaining work and supports ${action}`
- J13　`withdrawing and reactivating a course keeps its completion history and releases future blocks`
- J14　`an adjustment retires tasks when either the course or its personal settings are missing`
- J15　`duplicate block and whole-task reports return 409 and leave both database rows untouched`
- J16　`latest identifies per-course changes and adjustment applies dates while keeping outstanding regeneration visible`
- J17　`single-course regeneration preserves learning and schedules all remaining work immediately`
- J18　`single-course regeneration preserves learning and schedules all remaining work after a shortfall decision`

### `test/seed-script.test.ts`

- Z1　`seed script restores plannable fixtures and exposes the two intentional gaps`

### `syllabus_extracting/test_personal_course.py`

- K1　`test_search_keeps_section_serials_separate`
- K2　`test_course_key_is_semester_and_section_code`
- K3　`test_catalog_reloads_unsplit_course_titles`
- K4　`test_slot_catalog_loads_all_pages_and_reuses_them_for_other_slots`
- K5　`test_catalog_survives_restart_and_refreshes_after_expiry`
- K6　`test_timed_out_catalog_refresh_keeps_legacy_slot_results`
- K7　`test_failed_catalog_is_retried`
- K8　`test_existing_analysis_and_missing_generation`
- K9　`test_save_reload_users_and_validation`
- K10　`test_review_and_save_use_semester_settings_and_official_sessions`
- K11　`test_recheck_cli_backfills_only_selected_users_then_all`
- K12　`test_save_applies_edits_before_assigning_remaining_weight_and_official_date`
- K13　`test_course_preference_edits_preserve_new_and_legacy_row_shapes`
- K14　`test_bundle_rolls_back_when_learning_state_invalid`
- K15　`test_analysis_upsert_uses_semester_and_serial`
- K16　`test_analysis_update_keeps_personal_copy_until_review`

### `syllabus_extracting/test_user_state.py`

- U1　`test_planner_initialization_keeps_existing_settings`
- U2　`test_planner_initialization_accepts_chosen_slots`
- U3　`test_setup_edit_and_isolation`
- U4　`test_invalid_slots_and_parameters`
- U5　`test_semesters_validate_iso_dates_and_survive_older_clients`
- U6　`test_temporary_periods_and_rule_contents`
- U7　`test_date_overrides_validate_dates_and_slots`
- U8　`test_review_save_preserves_temporary_rules_and_date_overrides`

### `syllabus_extracting/test_weekly_schedule.py`

- W1　`test_exam_week_is_not_an_explicit_lesson_week`
- W2　`test_explicit_week_ranges_are_recognized_and_validated`
- W3　`test_assessment_scope_without_textbook_chapters_is_left_empty`
- W4　`test_groq_rate_limit_waits_and_retries`
- W5　`test_groq_request_too_large_retries_with_smaller_output_budget`
- W6　`test_zero_padded_serial_matches_syllabus_and_search_row`
- W7　`test_sixteen_estimated_weeks_without_dates_or_chapters`
- W8　`test_fullwidth_percent_in_grading`
- W9　`test_eleven_topics_spread_over_sixteen_weeks`
- W10　`test_more_topics_than_weeks_group_adjacent`
- W11　`test_numbered_topic_allows_space_before_part_label`
- W12　`test_partial_and_complete_explicit_schedule`
- W13　`test_missing_teaching_weeks_never_invents_total`
- W14　`test_bad_week_list_and_invented_chapter`
- W15　`test_four_invalid_generations_do_not_overwrite`

### `syllabus_extracting/test_course_preparation.py`

- Q1　`test_calendar_remaining_weights_and_project_week`
- Q2　`test_semester_default_explicit_end_and_clamp`
- Q3　`test_exam_categories_weights_spacing_and_monday_fallback`
- Q4　`test_preserve_protected_values_and_correct_week_even_if_date_protected`
- Q5　`test_exam_spacing_counts_dated_siblings_and_matches_combined_grading`
- Q6　`test_reports_all_gaps_and_out_of_range_dates`

### `syllabus_extracting/test_storage.py`

- L1　`test_db_path_precedence_from_module_working_directory`
