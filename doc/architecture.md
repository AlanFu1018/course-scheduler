# 系統架構：模組互動與資料庫

最後更新：2026-12-02。依據 `release/v1`（`2fe9818`）與 PWA 分支 `origin/feature/ncu-study-planner-prototype`（`65cdea8`）的實際程式碼繪製，每個箭頭都標出執行該動作的檔案、函式或 HTTP 路由。標有「PWA 分支新增」的部分尚未併入發行版，見[串接討論清單](diff.md#pwa-split)。

> **注意：本文的圖繪於 2026-12-02 改動之前，以下部分已過時，待重畫。**
> - 排程器不再以 `ATTACH` 寫 Ryan 的 `user_course_states`；速度與章節掌握度改存 `.planning-checkpoints.sqlite` 的 `learning_states`（A2）。圖 C、資料庫讀寫圖中的粗箭頭已不存在。
> - 課綱模組存課時執行 `course_preparation.prepare_course`，推算缺漏並寫入 `readiness`；排程器不再推算（B）。
> - Node 是唯一入口，`src/syllabus-proxy.ts` 把 `/api/v1/`、`/review` 轉送給 Python；Node 直接提供 `/planner/` 靜態檔案（F1 暫定）。
> - PWA 改呼叫排程器 API，服務無法連線時在原畫面重試（D）；`courses/catalog`、`courses/by-slot`、`planner-user-state` 已併入發行版。
> - 新增路由 `POST /api/plans/latest/regenerate-course`（E6/E7）；`PUT /api/users/{user_id}/courses/{course_key}` 在正式來源回 409。

- [一、模組互動](#一模組互動)：總覽、A 課程查詢與覆核、B 產生初次計畫、C 完成回報與重排、D PWA 現況
- [二、資料庫](#二資料庫)：課綱庫、排程器庫、舊版輸入庫、各表的讀寫路徑

## 一、模組互動

圖 A–C 依據 `release/v1`（`2fe9818`），圖 D 依據 `origin/feature/ncu-study-planner-prototype`（`65cdea8`）。Node 以設定 `SYLLABUS_DB_PATH` 指向 Ryan 資料庫的啟動方式為例。圖中的 `{…}` 代表路由參數。

總覽｜箭頭由呼叫端指向函式或資料庫。排程 viewer 連到 Node，課綱覆核頁與 PWA 的課綱功能連到 Python。

```mermaid
flowchart TB
    subgraph Release["排程服務 · release/v1"]
        V["viewer/index.html · app.js"]
        VI["viewer/planning-input.js"]
        VC["viewer/weekly-calendar.js"]
        S["src/server.ts"]
        SV["planning-input-view.ts"]
        Src["syllabus-source.ts"]
        Data["data.ts"]
        Pl["planner.ts"]
        Llm["llm.ts"]
        Av["availability.ts"]
        Est["estimate.ts"]
        Sh["shortfall.ts"]
        Sch["scheduler.ts"]
        FbR["feedback-routes.ts"]
        Fb["feedback.ts"]
        Adj["adjust.ts"]
        Ck["checkpoints.ts"]
        Hist["plan-history.ts"]
    end
    subgraph Ryan["Ryan 課綱服務 · syllabus_extracting/"]
        R["review.html"]
        W["web.py"]
        P["personal_course.py"]
        X["extract.py"]
        U["user_state.py"]
        St["storage.py"]
    end
    subgraph Front["PWA 分支 · frontend/dist/"]
        App["app.js"]
        Int["syllabus-integration.js"]
        Mock["analysis-engine.js"]
        Local["瀏覽器 localStorage"]
    end
    Y[("syllabus_extracting/data/course_scheduler.sqlite3")]
    H[(".planning-checkpoints.sqlite")]
    N["NCU · cis.ncu.edu.tw"]
    G["Groq"]
    M["Gemini / Groq"]

    R -->|"GET /api/v1/analyses · PUT /api/v1/user-courses"| W
    W -->|"search_courses · analysis_for · save_course"| P
    W -->|"read_state · save_state"| U
    P -->|"build_course_state"| U
    P -->|"fetch · parse_page · extract"| X
    X -->|"fetch"| N
    X -->|"call_groq"| G
    X -->|"put_analysis"| St
    P -->|"get_analysis · get_course · put_course_bundle"| St
    U -->|"get_user_state · put_user_state"| St
    St -->|"get_analysis、get_course、get_user_state 讀取 / put_analysis、put_course_bundle、put_user_state 寫入"| Y

    V -->|"POST /api/plans · POST /api/plans/latest/adjust"| S
    V -->|"loadInput"| VI
    VI -->|"GET /api/planning-input"| S
    VI -->|"setCalendarCourses"| VC
    V -->|"setCalendarPlan"| VC
    S -->|"planningInputView"| SV
    S -->|"syllabusDbPlanningSource · source.load"| Src
    Src -->|"load 讀取 users、courses、user_course_states"| Y
    Src -->|"validateUser · validateCourses"| Data
    S -->|"generateInitialPlan · planFromDraft"| Pl
    Pl -->|"LlmService.generate"| Llm
    Llm -->|"generateContent / chat completions"| M
    Pl -->|"estimateBasis · estimatedMinutes"| Est
    Pl -->|"availableDays"| Av
    Pl -->|"assessShortfall"| Sh
    Sh -->|"dayCapacity · overloadedIntervals"| Sch
    Pl -->|"scheduleTasks"| Sch
    S -->|"checkpointRun · loadDraft"| Ck
    Pl -->|"run.step · run.saveDraft"| Ck
    Ck -->|"step · loadDraft 讀取 / step · saveDraft · finish 寫入或清除"| H
    S -->|"planHistory · history.read · history.save"| Hist
    Hist -->|"read · stages 讀取 / save · update 寫入"| H
    S -->|"feedbackRoutes 建立處理器 · extraRoutes 分派"| FbR
    FbR -->|"applyCompletion · updateUserCourse · markMissed"| Fb
    FbR -->|"latestPlan 讀取 / savePlan 更新 saved_plans"| H
    FbR -->|"store.read · store.save 透過 learning 讀寫 user_course_states"| Y
    S -->|"generateAdjustedPlan"| Adj
    Adj -->|"markMissed"| Fb
    Adj -->|"estimateBasis · speedFor · estimatedMinutes"| Est
    Adj -->|"planFromDraft"| Pl

    App -->|"Syllabus.bySlot · Syllabus.load · Syllabus.saveCourse"| Int
    Int -->|"GET /api/v1/courses/by-slot（PWA 分支新增） · PUT /api/v1/user-courses"| W
    App -->|"runMockAnalysis 呼叫 NCUAnalysisEngine.analyzePlan"| Mock
    App -->|"save 寫入課表與任務"| Local
    Int -->|"userId 讀取或建立使用者識別"| Local
```

### A. 課程查詢、擷取與覆核

首次使用先儲存可讀書時段。選課時才擷取缺少的共享分析，覆核後一次寫入個人課程與該課的初始偏好。

```mermaid
sequenceDiagram
    participant B as 瀏覽器 · review.html
    participant W as web.py · Handler
    participant U as user_state.py
    participant P as personal_course.py
    participant X as extract.py
    participant N as cis.ncu.edu.tw
    participant G as Groq
    participant D as storage.py · Ryan SQLite

    B->>W: GET /api/v1/user-state
    W->>U: read_state（依 user_id）
    U->>D: get_user_state
    opt 首次使用
        W->>U: new_state（預設值）
        B->>W: PUT /api/v1/user-state（slotsFromSelection 與讀書參數）
        W->>U: save_state
        U->>U: validate_state
        U->>D: put_user_state
    end
    B->>W: GET /api/v1/courses/search（學期與關鍵字）
    W->>P: search_courses
    P->>X: fetch、parse_page
    X->>N: fetch（課程查詢頁）
    P->>D: get_analysis（逐筆標示 analysis_exists）
    B->>W: openCourse 呼叫 GET /api/v1/analyses
    W->>P: analysis_for
    P->>D: get_analysis（學期與序號）
    opt 資料庫尚無共享分析
        P->>X: extract
        X->>X: source_data
        X->>N: fetch（課綱頁、依序號查詢的結果頁）
        X->>G: call_groq 呼叫 client.chat.completions.create
        X->>X: build_result 呼叫 validate
        X->>D: put_analysis（syllabus_analyses）
    end
    B->>W: openCourse 呼叫 GET /api/v1/user-courses
    W->>U: read_state（須已完成設定）
    W->>P: analysis_for、read_course
    P->>D: get_course（依使用者與課程）
    opt 尚無個人課程
        W->>P: draft_course（複製分析供編輯）
    end
    B->>W: openCourse 呼叫 GET /api/v1/user-courses/status
    W->>P: analysis_for、read_course、analysis_outdated
    opt 來源已更新且使用者選擇重新覆核
        B->>W: GET /api/v1/user-courses/draft
        W->>P: analysis_for、draft_course
    end
    B->>B: render（編輯課程、評量與每週進度）
    B->>W: PUT /api/v1/user-courses（course、study_preferences、re_review）
    W->>P: analysis_for、save_course
    P->>U: read_state、validate_course_preferences
    P->>P: validate_course（儲存時標記覆核修改）
    opt 尚無這門課的學習狀態
        P->>U: build_course_state（熟悉度、難度、目標成績）
    end
    P->>D: put_course_bundle（同一交易寫 courses，首次併寫 user_course_states）
    W->>P: read_course（回傳已存課程）
    B->>W: GET /api/v1/user-state（重讀偏好）
    opt 日後在設定頁修改時段或各課偏好
        B->>W: PUT /api/v1/user-state
        W->>U: save_state
        U->>D: put_user_state（更新 users 與既有 user_course_states）
    end
```

### B. 產生初次計畫

模型產生逐週重點與任務，Node 計算可用時間、檢查缺口並安排時段。時間不足時，草稿保留任務供使用者決定。

```mermaid
sequenceDiagram
    participant V as viewer/app.js
    participant S as server.ts
    participant I as syllabus-source.ts
    participant Y as Ryan SQLite
    participant C as checkpoints.ts
    participant P as planner.ts
    participant L as llm.ts
    participant G as Gemini / Groq
    participant T as 排程函式
    participant H as plan-history.ts

    V->>S: generatePlan 呼叫 POST /api/plans（user_id、scope）
    S->>I: source.load
    I->>Y: load（單次 LEFT JOIN 讀 users、courses、user_course_states）
    I->>I: data.ts 的 validateUser，逐課以 readyCourse 整理後呼叫 validateCourses
    I-->>S: load 回傳課程、學習狀態、空的 calendar_events 與 data_warnings
    S->>C: checkpointRun（依模型、範圍與輸入識別本次執行）
    S->>P: generateInitialPlan（篩選啟用且與規劃期間重疊的課程）
    P->>C: run.step（identity，建立或沿用 plan_id 與 created_at）
    loop 先做 outline，再按兩週一批做有重點的 tasks-i
        P->>C: run.step（讀 planning_steps）
        opt 該步驟尚未保存
            C->>P: compute 回呼執行 generateValidated
            P->>L: LlmService.generate（提示與 JSON schema）
            L->>G: 依 PLANNER_LLM 呼叫 generateContent 或 chat completions
            P->>P: generateValidated（驗證失敗可要求修正一次）
            C->>C: step（保存通過驗證的結果）
        end
        opt 本步驟是任務批次
            P->>T: estimate.ts 的 estimateBasis、estimatedMinutes（各任務估時）
        end
    end
    P->>P: planFromDraft（reschedule）
    P->>T: availability.ts 的 availableDays（扣除上課等占用時段）
    P->>T: shortfall.ts 的 assessShortfall（比對任務期限、需求與容量）
    opt 有整體或局部缺口
        P->>C: run.saveDraft（plan_drafts）
        S-->>V: json 回傳 needs_decision、draft_id、overall、short_term
        V->>V: showPlan、renderDecision（顯示缺口與可採取的調整）
        loop 每次送出草稿決定，直到產生計畫
            V->>S: adjustPlan 呼叫 POST /api/plans/drafts/{draft_id}/decision
            S->>C: loadDraft（依 user_id 與 draft_id）
            S->>I: source.load（重讀目前設定）
            S->>P: planFromDraft（沿用任務，採用本次 action）
            P->>T: availableDays（重算可用時段）
            alt reschedule
                P->>T: assessShortfall（仍有缺口時再次回傳 needs_decision）
            else accept_pending
                Note over P,T: 直接進入排程，無法完整放入的任務保留 pending。
            end
        end
    end
    Note over S,H: 初次檢查通過，或草稿決定可定案時，走以下共同路徑。
    P->>T: finalizePlan 呼叫 scheduler.ts 的 scheduleTasks
    P->>P: validatePlacement（核對時段、衝突與分鐘數）
    S->>S: transaction 內執行 saveFinal
    S->>C: run.completedSteps（取出 outline 與各批任務）
    S->>H: history.save（寫 saved_plans 與 saved_plan_steps）
    S->>C: run.finish（清除本次暫存步驟與草稿）
    S-->>V: json 回傳 schedule、tasks、schedule_blocks 與 notes
```

### C. 完成回報、錯過檢查與重排

完成回報在同一筆交易內更新計畫與學習狀態，錯過檢查只更新計畫。兩條路徑都把重排建議交給 viewer，由使用者決定是否執行。

```mermaid
sequenceDiagram
    participant V as viewer/app.js
    participant S as server.ts
    participant R as feedback-routes.ts
    participant F as feedback.ts
    participant H as .planning-checkpoints.sqlite
    participant Y as Ryan SQLite
    participant A as adjust.ts
    participant P as planner.ts

    S->>H: checkpoints.prepare(...).run(dbPath) 執行 ATTACH DATABASE ? AS learning
    S->>R: learningStateStore、feedbackRoutes（共用 checkpoints 連線）
    alt 使用者送出完成回報
        V->>S: completionForm 經 submitFeedback 呼叫 POST /api/tasks/{task_id}/completions
        S->>R: extraRoutes 分派至 transaction 內的 complete
        R->>H: latestPlan（讀取該使用者最新 saved_plans）
        R->>F: parseCompletion（指定時段或整項任務）
        R->>Y: userCourse 經 store.read 讀 learning.user_course_states
        R->>F: applyCompletion（附加紀錄、更新任務與時段）
        R->>F: updateUserCourse（nextSpeed 更新速度，按理解度更新章節掌握度）
        opt 有需複習的章節且原任務尚無 auto_review
            R->>F: reviewDeadline、reviewTask（新增 pending 複習任務）
        end
        R->>H: savePlan（更新目前計畫）
        R->>Y: store.save（更新 learning.user_course_states）
        R->>F: afterCompletion（估時偏差、需複習或逾期）
        R->>R: withScope（需要時附 endpoint 與重排範圍）
        R->>H: transaction 提交計畫與學習狀態
        R-->>V: send 回傳 task、review_task、user_course、reschedule
    else 使用者檢查錯過的時段
        V->>S: checkMissed 經 submitFeedback 呼叫 POST /api/plans/latest/missed
        S->>R: extraRoutes 分派至 missed
        R->>H: latestPlan
        R->>F: markMissed（已結束的 planned 時段，以及無剩餘 planned 時段的相關任務）
        opt 本次找到錯過的時段
            R->>H: savePlan（寫回 missed 狀態）
        end
        R->>F: afterMissed（依本次錯過的時段判斷）
        R-->>V: send 回傳 missed_blocks、missed_tasks 與 withScope 的決定
    end
    opt reschedule.needed 且使用者點選重排
        V->>S: adjustPlan 呼叫 POST /api/plans/latest/adjust（trigger、trigger_ref）
        S->>Y: syllabus-source.ts 的 source.load 透過唯讀連線重讀設定
        S->>H: plan-history.ts 的 history.read（讀最新計畫）
        S->>A: generateAdjustedPlan
        A->>F: markMissed（依使用者時區再檢查）
        A->>A: generateAdjustedPlan 使用 estimate.ts 的 estimateBasis、speedFor、estimatedMinutes 重估剩餘工作
        A->>P: planFromDraft（從今天起，保留已完成與仍有效的鎖定時段）
        P->>A: getDays 回呼使用 availableDays、reserveStudyTime 扣除已保留時間
        P->>P: planFromDraft 呼叫 assessShortfall，通過後由 finalizePlan 呼叫 scheduleTasks
        alt 重排仍有缺口
            S->>H: checkpoints.ts 的 run.saveDraft（保存 previous_plan_id、trigger、trigger_ref 等）
            S-->>V: json 回傳 needs_decision 與 draft_id
            Note over V,A: 同圖 B 的 decision 路由。重排草稿會核對 previous_plan_id，原計畫已被取代則回 409，否則再執行 generateAdjustedPlan。
        else 產生新計畫
            S->>H: saveFinal 經 history.save 保存新版本，將舊版標記 superseded
            S-->>V: json 回傳新計畫
        end
    end
```

與圖 B、C 相連的 Node 路由如下。

| 用途 | HTTP 路由 | 處理位置 |
| --- | --- | --- |
| 顯示資料來源、輸入與產生進度 | `GET /api/source-info`、`GET /api/planning-input`、`GET /api/planning-progress` | `server.ts` 的 `createPlanningServer` 分別回傳來源標籤、`planningInputView(await source.load(userId))`、目前進度。 |
| 檢視歷史與產生階段 | `GET /api/plans`、`GET /api/plans/latest`、`GET /api/plans/{plan_id}`、`GET /api/plans/{plan_id}/stages` | `plan-history.ts` 的 `list`、`read`、`stages`。viewer 完成回報後以 `loadLatestPlan` 重讀最新版。 |
| 略過任務或延長期限 | `POST /api/tasks/{task_id}/skip`、`POST /api/tasks/{task_id}/extend` | `server.ts` 透過 `history.update` 更新目前版本。延長期限適用於已逾期的 missed 任務。 |
| 手動修改課程學習設定 | `PUT /api/users/{user_id}/courses/{course_key}` | `feedback-routes.ts` 的 `adjust` 透過 `store.save` 更新狀態，再以 `feedback.ts` 的 `afterUserAdjust` 判斷是否建議重排。 |

### D. PWA 的本機課綱整合與模擬排程

PWA 在本機 `/planner/` 選擇中央大學時可讀寫 Ryan 的課綱資料。讀書計畫由瀏覽器內的 `NCUAnalysisEngine` 產生，結果存入 `localStorage`。

```mermaid
sequenceDiagram
    participant A as frontend/dist/app.js
    participant I as syllabus-integration.js
    participant W as PWA 分支 web.py
    participant R as personal_course.py / user_state.py
    participant E as analysis-engine.js
    participant L as localStorage

    opt realCoursePicker 啟用本機中央大學選課
        alt 產生示範課表
            A->>I: generateDemoTimetable 呼叫 Syllabus.catalog
            I->>W: GET /api/v1/courses/catalog（PWA 分支新增）
            W->>R: semester_catalog（依學期取得目錄）
            A->>A: randomCatalogSections（從目錄挑班別）
        else 點選課表格子
            A->>I: loadSlotCourses 呼叫 Syllabus.bySlot
            I->>W: GET /api/v1/courses/by-slot（PWA 分支新增）
            W->>R: courses_by_slot（以星期與節次篩選 semester_catalog）
            A->>I: Syllabus.toSection（轉為前端班別）
            A->>I: openSyllabusReview 呼叫 Syllabus.load
            I->>L: userId（讀取或建立 planner- 開頭的使用者 ID）
            I->>W: GET /api/v1/analyses
            W->>R: analysis_for（沿用共享分析或擷取，見圖 A）
            I->>W: GET /api/v1/user-courses/status
            W->>R: analysis_for、read_course、analysis_outdated
            alt 已有個人課程
                I->>W: GET /api/v1/user-courses
                W->>R: read_course（已存課程）
            else 首次加入
                I->>W: GET /api/v1/user-courses/draft
                W->>R: draft_course（共享分析的個人副本）
            end
            opt 使用者要求重新覆核
                A->>I: refreshSyllabusReview 呼叫 Syllabus.latest
                I->>W: GET /api/v1/user-courses/draft
            end
            A->>I: saveSyllabusReview 呼叫 Syllabus.saveCourse
            I->>W: GET /api/v1/user-state
            W->>R: read_state
            opt 使用者狀態尚未建立
                I->>W: PUT /api/v1/planner-user-state（PWA 分支新增）
                W->>R: initialize_planner_state（每日上限、每段長度、考前天數，七天皆可讀書）
            end
            I->>W: PUT /api/v1/user-courses（帶入班別時段與 re_review）
            W->>R: save_course（首次建課採用後端預設的各課偏好）
            A->>L: save（applySection 後保存課表與 importedSections 的課綱）
        end
    end
    A->>A: saveStudySettings、finishSetup 各自呼叫 runMockAnalysis
    A->>E: NCUAnalysisEngine.analyzePlan 接收 analysisInput 的課程、偏好與課表等資料
    E->>E: courseScore（依難度、熟悉度、目標成績排序）
    E->>E: planningSlots（避開已占用格子，套用每段長度與每日上限）
    E-->>A: analyzePlan 輪流分配課程與 TASK_TEMPLATES，回傳 tasks、summary、courseInsights
    A->>A: normalizeTask（寫入 state.tasks）
    A->>L: save（保存 state.analysis 與任務）
    Note over A,E: 個別科目的偏好由 app.js 傳給 mock。完成回報與單項重排也在瀏覽器內處理。
    opt 使用者預覽並確認單項重排
        A->>A: replanPreviewModal（預覽調整）
        A->>A: dateForOffset（confirm-replan 將任務移到次日 10:00–11:00 並記錄版本）
    end
```

## 二、資料庫

| 資料位置 | 用途與選擇方式 |
| --- | --- |
| `syllabus_extracting/data/course_scheduler.sqlite3` | Ryan 的 Python 課綱模組在此保存共用分析、個人課程與學習狀態。排程器以 `SYLLABUS_DB_PATH` 指向此檔案。 |
| `.planning-checkpoints.sqlite` | 排程器在啟動程序的工作目錄開啟此檔案，保存規劃進度、草稿與歷次完成的計畫。 |
| `PLANNING_DB_PATH` | 外部提供的舊版規劃輸入庫。兩個環境變數同時設定時，`src/server.ts` 優先使用 `SYLLABUS_DB_PATH`。兩者皆未設定時，由 `filePlanningSource` 讀取 `test/data` 的課程與使用者 JSON，計畫仍存入排程器自己的 SQLite。 |

### 課綱資料庫

同一實體內標成 `PK` 的欄位共同組成一把主鍵。圖中的實線對應 SQLite 宣告的外鍵。`semester_catalogs` 為 **PWA 分支新增**，取自 `origin/feature/ncu-study-planner-prototype` 的 `syllabus_extracting/storage.py`。該分支也可用 `NCU_SYLLABUS_DB` 覆寫 Python 端的資料庫路徑。

```mermaid
erDiagram
    users ||--o{ courses : "擁有個人課程"
    courses ||--o| user_course_states : "擁有一份學習狀態"
    syllabus_analyses {
        TEXT semester PK
        TEXT serial_no PK
        TEXT course_key
        TEXT analysis_id
        TEXT schema_version
        TEXT updated_at
        TEXT data_json
    }
    users {
        TEXT user_id PK
        TEXT created_at
        TEXT updated_at
        TEXT data_json
    }
    courses {
        TEXT user_id PK, FK
        TEXT course_key PK
        TEXT analysis_id
        TEXT schema_version
        TEXT created_at
        TEXT updated_at
        TEXT data_json
    }
    user_course_states {
        TEXT user_id PK, FK
        TEXT course_key PK, FK
        TEXT updated_at
        TEXT data_json
    }
    semester_catalogs {
        TEXT semester PK "PWA 分支新增"
        INTEGER fetched_at
        TEXT data_json
    }
```

### 每列的 `data_json` 裝什麼

| 資料表 | JSON 內容 |
| --- | --- |
| `syllabus_analyses` | 每個 `(semester, serial_no)` 保留最新的共用分析。2.0 文件含 `schema_version`、`analysis_id`、`course_key`、`model`、`created_at`、`start_date`、`end_date`。每筆 `sources[]` 保存 `type`、`role`、`url`、`fetched_at`、`raw_text_hash`。`course` 含課號、名稱、教師、學分、`sessions`、原始節次 `sessions_raw` 與 `textbook.chapters[]`。`grading[]` 記分類配分，`assessments[]` 記個別評量的占比、日期與章節範圍，`weekly_schedule[]` 記週次、日期範圍、主題與章節。推估欄位保留 `status` 與 `evidence`，擷取遇到缺漏時可附 `warnings[]`。SQL 的 `updated_at` 取自文件的 `created_at`。 |
| `courses` | 每人每課一份覆核文件。`draft_course` 複製分析的 `start_date`、`end_date`、`course`、`grading`、`assessments`、`weekly_schedule`，加入 `schema_version`、`user_id`、`course_key`、`created_at`、`updated_at`。來源快照存為 `source.analysis_id` 與 `source.sources[]`，前者也寫入 SQL 的 `analysis_id`。個人修訂可以標為 `user_supplied`。 |
| `users` | 只存一個 `user` 物件。含 `schema_version`、`user_id`、`timezone`、`created_at`、`updated_at`。`availability[]` 有生效日期、`weekly_slots[]`、每日分鐘上限、單次學習與休息長度、考前緩衝天數。`date_overrides[]` 覆寫單日可用時段，`calendar_sources[]` 保存行事曆來源設定。此庫的排程讀取器回傳空的 `calendar_events` 清單。 |
| `user_course_states` | 每列是一個 `user_courses[]` 元素，含 `schema_version`、`user_id`、`course_key`、`active`、`familiarity`、`difficulty`、`target_grade`、`created_at`、`updated_at`。`speed.default` 與 `speed.by_task_type` 記錄速度係數 `factor` 與樣本數 `samples`。`chapter_mastery` 以章節 ID 為鍵，回報後保存 `level`、`need_review`、`updated_at`。新課程的分項速度與掌握度皆從空物件開始。 |
| `semester_catalogs`（PWA 分支新增） | 每學期一列，`data_json` 是課程清單陣列。每筆含 `semester`、`serial_no`、`code`、`name`、`name_en`、`note`、`instructor`、`credits`、`sessions_raw`、`sessions`。SQL 的 `fetched_at` 為 Unix 秒數；相同學期只接受時間相同或較新的快取。 |

**共用課綱與個人課程。** `courses.course_key` ↔ `syllabus_analyses.course_key` 是應用層對應。分析依學期與選課序號更新，SQL 對分析的 `course_key` 與 `analysis_id` 皆未宣告唯一或外鍵約束。`personal_course.analysis_outdated` 比對個人快照的分析 ID 與來源雜湊，因而能辨認仍引用舊版分析的課程。

**使用者與課程狀態。** `courses.user_id` 參照 `users.user_id`。`user_course_states.(user_id, course_key)` 以一組複合外鍵參照 `courses.(user_id, course_key)`。排程器從使用者開始做兩次 `LEFT JOIN`，第二次同時比對這兩欄。首次儲存個人課程時，`put_course_bundle` 在同一交易插入初始狀態。`get_user_state` 讀取時才把兩張表的 JSON 組合成 `{user, user_courses}`。

資料形狀可對照 [2.0 課綱分析](../doc_template/1_syllabus_analysis_v2.jsonc)、[個人課程](../doc_template/2_course.jsonc)、[使用者狀態](../doc_template/3_user_state.jsonc)，以及建立文件的 [personal_course.py](../syllabus_extracting/personal_course.py) 與 [user_state.py](../syllabus_extracting/user_state.py)。[1.5 課綱範本](../doc_template/1_syllabus_analysis.jsonc) 使用單一 `source`，本分支的 `analysis_for` 驗證 2.0 的 `sources[]`。

### 排程器資料庫

前四張表由排程器建立。`latest_plans` 是舊檔中可能存在的匯入來源，圖中只列目前匯入 SQL 讀取的兩欄。`unknown` 表示本分支沒有該表的建表宣告。索引 `saved_plans_by_user` 建在 `saved_plans(user_id)`。

```mermaid
erDiagram
    saved_plans ||--o{ saved_plan_steps : "保存各步驟結果"
    planning_steps {
        TEXT run PK
        TEXT step PK
        TEXT data
    }
    plan_drafts {
        TEXT draft_id PK
        TEXT user_id
        TEXT run
        TEXT created_at
        TEXT data
    }
    saved_plans {
        TEXT plan_id PK
        TEXT user_id
        TEXT created_at
        TEXT data
    }
    saved_plan_steps {
        TEXT plan_id PK, FK
        TEXT step PK
        TEXT data
    }
    latest_plans {
        unknown user_id "舊表匯入讀取欄位"
        unknown data
    }
```

- **續跑與草稿。** `checkpointRun` 將輸入序列化後取 SHA-256 作為 `run`。`planning_steps.data` 保存每個步驟的 JSON 結果，例如 `identity`、`outline`、`tasks-0`。同一 `(run, step)` 可直接重用。`plan_drafts.run` 以相同值找回這次運算，兩表以程式關聯。`draft_id` 取自草稿的 `plan_id`。初始草稿的 `data` 保存範圍、模型、任務、重點、成績目標與分批資料；重排草稿保存識別與時間、`previous_plan_id`、`trigger`、`trigger_ref`，供決定時重算。
- **定案。** `src/server.ts` 的 `saveFinal` 在交易中把完整 `FinalPlan` 寫入 `saved_plans.data`，把這次運算除 `identity` 外的步驟複製到 `saved_plan_steps`，再依 `run` 刪除草稿與檢查點。啟動時若偵測到 `latest_plans`，`planHistory` 以 `INSERT OR IGNORE` 匯入，從舊 `data.schedule` 取出 `plan_id` 與 `created_at`。查詢使用者最新計畫依 `saved_plans.rowid DESC` 取第一列。
- **計畫 → 任務 → 時段。** `saved_plans.data` 頂層包含 `schedule`、`tasks[]`、`schedule_blocks[]`、`notes[]`，新版另含 `data_warnings`。`schedule.plan_id` 對應列的 `plan_id` 與任務的 `plan_id`，產生計畫時 `schedule.task_ids[]` 列出任務 ID。同一份 JSON 以 `schedule_blocks[].task_id = tasks[].task_id` 對應，故一項任務可有零至多個時段。時段有自己的 `block_id`、日期、起訖時間與狀態。完成回報存於 `tasks[].completions[]`，自動複習任務用 `parent_task_id` 指回原任務。任務的 `(user_id, course_key)` 也讓完成回報能更新對應課程的速度與章節掌握度。
- **版本鏈。** 初始 `schedule.supersedes` 為 `null`。重排時，新版的 `schedule.supersedes` 指向同一使用者的前一個 `plan_id`。`planHistory.save` 先把該舊列的 `data.schedule.status` 更新為 `superseded`，再新增狀態為 `active` 的計畫。這條鏈存在 JSON 內。

計畫的實際組裝與版本更新可見 [planner.ts](../src/planner.ts)、[adjust.ts](../src/adjust.ts) 與 [plan-history.ts](../src/plan-history.ts)。[排程範本](../doc_template/4_schedule.jsonc) 與[任務和時段範本](../doc_template/5_tasks.jsonc) 提供欄位範例。

### 舊版規劃輸入庫

`src/data.ts` 的 `sqlitePlanningSource.load` 依 `user_id` 讀取以下四表。伺服器接收既有檔案，欄位型別與主鍵標示依據儲存庫內的測試 DDL。虛線表示讀取端以欄位值配對；測試 DDL 沒有宣告外鍵。[讀取程式](../src/data.ts) · [建表範例](../test/planning.test.ts)

```mermaid
erDiagram
    users ||..o{ courses : "依 user_id 取課程"
    users ||..o{ user_courses : "依 user_id 取狀態"
    users ||..o{ calendar_events : "依 user_id 取事件"
    users {
        TEXT user_id PK
        TEXT data
    }
    courses {
        TEXT user_id
        TEXT course_key
        TEXT data
    }
    user_courses {
        TEXT user_id
        TEXT course_key
        TEXT data
    }
    calendar_events {
        TEXT event_id
        TEXT user_id
        TEXT source_id
        TEXT start_at
        TEXT end_at
        INTEGER all_day
        TEXT uid
        TEXT synced_at
    }
```

`users.data`、`courses.data`、`user_courses.data` 分別是一份使用者、個人課程、學習狀態 JSON。後兩者在同一使用者下以 `course_key` 配對。`calendar_events` 直接保存事件欄位，讀取時依 `event_id` 排序並將 `all_day` 轉為布林值。伺服器在此庫的唯一寫入是回饋流程對 `user_courses.data` 的更新。

### 各表的讀寫路徑

圖中的箭頭依資料流向繪製：讀取由表指向函式，寫入由函式指向表。每個函式節點列出執行 SQL 的檔案。`storage.py` 位於 `syllabus_extracting/`，圖中的 TypeScript 檔案均位於 `src/`。粗箭頭標示排程器跨模組寫回輸入庫。

```mermaid
flowchart LR
    subgraph Ryan["課綱庫"]
        A["syllabus_analyses"]
        U["users"]
        C["courses"]
        S["user_course_states"]
        K["semester_catalogs（PWA 分支新增）"]
    end
    A -->|"讀"| ga["storage.py · get_analysis"]
    pa["storage.py · put_analysis"] -->|"寫"| A
    U -->|"讀"| gu["storage.py · get_user_state"]
    S -->|"讀"| gu
    pu["storage.py · put_user_state"] -->|"新增或更新"| U
    pu -->|"更新既有列"| S
    iu["storage.py · insert_user_if_missing（PWA）"] -->|"缺少時新增"| U
    C -->|"讀"| gc["storage.py · get_course"]
    C -->|"查是否已存在"| cb["storage.py · put_course_bundle"]
    cb -->|"新增或更新"| C
    cb -->|"有初始狀態時新增"| S
    K -->|"讀"| gk["storage.py · get_semester_catalog（PWA）"]
    pk["storage.py · put_semester_catalog（PWA）"] -->|"寫"| K
    U -->|"讀"| ss["syllabus-source.ts · syllabusDbPlanningSource.load"]
    C -->|"讀"| ss
    S -->|"讀"| ss
    S -->|"讀"| lr["feedback-routes.ts · learningStateStore.read"]
    lw["feedback-routes.ts · learningStateStore.save"] ==>|"跨庫 UPDATE · learning.user_course_states"| S

    subgraph History["排程器庫"]
        T["planning_steps"]
        D["plan_drafts"]
        P["saved_plans"]
        H["saved_plan_steps"]
        O["latest_plans（舊檔）"]
    end
    T -->|"讀"| st["checkpoints.ts · keyedRun.step"]
    st -->|"未命中時新增"| T
    T -->|"讀"| ct["checkpoints.ts · keyedRun.completedSteps"]
    D -->|"讀"| ld["checkpoints.ts · loadDraft"]
    sd["checkpoints.ts · keyedRun.saveDraft"] -->|"寫"| D
    fin["checkpoints.ts · keyedRun.finish"] -->|"刪除"| T
    fin -->|"刪除"| D
    O -->|"讀"| mig["plan-history.ts · planHistory 初始化"]
    mig -->|"匯入"| P
    P -->|"讀"| hr["plan-history.ts · planHistory.read / list（stages 呼叫 read）"]
    H -->|"讀"| hs["plan-history.ts · planHistory.stages"]
    save["plan-history.ts · planHistory.save"] -->|"新增計畫及更新前版狀態"| P
    save -->|"新增步驟"| H
    upd["plan-history.ts · planHistory.update"] -->|"更新"| P
    P -->|"讀"| fp["feedback-routes.ts · feedbackRoutes.latestPlan"]
    fw["feedback-routes.ts · feedbackRoutes.savePlan"] -->|"更新"| P

    subgraph Legacy["舊版規劃輸入庫"]
        LU["users"]
        LC["courses"]
        LS["user_courses"]
        LE["calendar_events"]
    end
    LU -->|"讀"| ds["data.ts · sqlitePlanningSource.load"]
    LC -->|"讀"| ds
    LS -->|"讀"| ds
    LE -->|"讀"| ds
    LS -->|"讀"| lr
    lw ==>|"跨庫 UPDATE · learning.user_courses"| LS
```

**交易邊界。** `src/server.ts` 啟動時為規劃輸入開啟唯讀連線，另在可寫的排程器連線執行 `ATTACH DATABASE ? AS learning`。`feedbackRoutes.complete` 在同一交易內呼叫 `savePlan` 更新主庫的任務與時段，並呼叫 `learningStateStore.save` 寫回課綱庫的 `updated_at, data_json` 或舊版庫的 `data`。`adjust` 更新個人課程狀態，`missed` 只在偵測到錯過的時段時寫回計畫。[server.ts](../src/server.ts) · [feedback-routes.ts](../src/feedback-routes.ts)

**Python 呼叫端。** `extract.extract` 呼叫 `put_analysis`。`personal_course.save_course` 呼叫 `put_course_bundle`，`user_state.save_state` 呼叫 `put_user_state`。測試資料匯入工具 `scripts/seed_syllabus_db.py` 的 `seed` 也走相同的使用者與課程儲存函式。PWA 的 `personal_course.semester_catalog` 讀取學期快取，`_update_semester_catalog` 寫入整份清單。[storage.py](../syllabus_extracting/storage.py) · [seed_syllabus_db.py](../scripts/seed_syllabus_db.py)

**瀏覽器端。** `viewer/planning-input.js` 的 `loadInput` 從 `localStorage` 讀取 `course-scheduler.excluded.<user_id>`，課程選項的 `change` 處理函式將排除的課程鍵寫成 JSON 陣列。`viewer/sw.js` 的 `install` 處理函式將固定介面檔案存入 Cache Storage，`fetch` 在網路失敗時讀取，`activate` 刪除舊版介面快取。[planning-input.js](../viewer/planning-input.js) · [sw.js](../viewer/sw.js)
