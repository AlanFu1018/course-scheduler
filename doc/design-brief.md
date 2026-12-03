# Sqedule｜讀書規劃器視覺改版交接

中央大學學生把課綱、固定行程與可讀書時間轉成一份能執行的讀書計畫，再用每次回報調整接下來的安排。使用者以手機為主，也會在桌機輸入課表、覆核多欄資料及查看整週。

本案要交付兩套尺寸的視覺與互動規格。請以 **390 × 844 CSS px 手機版**和 **1440 × 900 CSS px 網頁版**逐頁驗收。產品是可安裝的繁體中文 PWA，入口為 `/planner/`，前端以純 HTML、CSS、JavaScript 直接供檔，無框架或前端編譯步驟。首次開啟以 900px 決定預設版型，使用者可在任何寬度手動切換，裝置會記住選擇。

**先看圖。** 上傳包內開啟 `index.html`，從 repo 閱讀請開啟 `.local/design-brief/index.html`。點縮圖可看原始視窗大小。兩張並排是一個操作情境，同一頁可能另有捲到欄位、展開明細或送出中的近況。截圖是設計前的 v133 工作樹。範例學生「小宇」、林老師、課程、模型輸出、回報與日期都來自本機合成資料，模擬學期為 115 學年度第 1 學期。拍攝時逐張檢查可見文字及輸入值，確認未顯示帳號代碼、內部識別碼或金鑰。

## 1. 使用流程與設計範圍

- **第一次開啟** → 基本資料與學期 → 建課表（點一格選班 → 覆核 → 儲存。另可加入固定行程）→ 共用條件 → 每週可讀時段 → 各科狀況 → 確認日期與要排的課 → 主動產生。已設定的帳號可回到上次的步驟／子頁。
- **排得下** → 今日 → 下一個時段 → 回報一段 → 更新當日進度。**排不下** → 顯示差幾分鐘 → 改平常條件、設定限期替代週表或接受部分待排 → 取得計畫。
- **已有計畫** → 今日／計畫／課程／進度。週表可看歷史版本、讀排程依據與重排。課程可直接修課綱或日期。進度可看整項任務及獎牌。歷史版僅供查閱，寫入前回目前版本。服務中斷時保存輸入並提供重試。
- **規劃資料的四種單位**　學期日期決定課程與推估日期。規劃日期只界定本次要排的範圍。共用條件與逐科偏好控制可排容量與難度。任務可拆成多個讀書時段。例如，「閱讀封包交換與傳輸延遲」共 60 分鐘，週一 19:00–19:30 和 19:30–20:00 各是一段。回報表要讓學生知道這次完成的範圍。

## 2. 現行設計語言（可全面重新設計）

以下數值用來辨識現況、規劃替換與核對語意。新版的色彩、字體、按鈕造型、插畫、陰影及版面層次均由設計者決定。

| 現行語意 | 現值與位置 |
|---|---|
| 基底及文字 | `--bg #ffffff`、`--surface #f7f8fa`、`--surface-strong #eef1f5`、`--text #172033`、`--muted #667085`、`--border #dfe4eb`。白卡、細框、奶油底 `.shell #fbf7ee`。 |
| 互動色 | `--primary #1769d2`、`--primary-button #245c94`、`--primary-button-hover #1d4d7d`、`--primary-soft #eaf3ff`。停用鍵現用強表面底與 `#525c6b` 字。鍵盤焦點常用 3px 輪廓與 2px 外距。 |
| 狀態色 | `--success #15785b / --success-soft #eaf7f2`、`--warning #9a5b00 / --warning-soft #fff5df`、`--danger #b42336 / --danger-soft #fff0f2`。日期摘要另有有效與無效樣式。週表以藍、淡紫、綠區分課程、讀書、行程，搭配圖例與文字。 |
| 字體與字級 | Inter、ui-sans-serif、system-ui，再回退至裝置無襯線字體。內文通常 16px。標籤 `.eyebrow` 12px、`.small` 13px、品牌 15px、區標 17px、數字 22px、頁標手機 26px／桌機 30px，基本資料主標 32／38px。現行重點字重 700–750。 |
| 留白、圓角、陰影 | 手機 `.content` 常用左右 20px。`.row` 10px、`.row-between` 12px、`.stack` 14px、`.stack-lg` 22px。`.card` 內距及 `--radius` 均 16px。按鈕／欄位 12px、下一段卡 18px、視窗 22px、膠囊 999px。一般卡以框線分層，下一段卡陰影 `0 14px 36px rgba(23,105,210,.08)`。手機抽屜 `0 -18px 60px rgba(23,32,51,.16)`，桌機視窗 `0 24px 80px rgba(23,32,51,.24)`。 |
| 插畫與動態 | `pine-mist-background.jpg` 置於底部松霧漸層，`red-bellied-squirrel.png` 及 `taiwan-blue-magpie-flight.png` 是頁首松鼠／藍鵲精靈圖，28 秒一輪。可暫停，減少動態偏好會隱藏動物與開關。`squirrel-pinecone.png`、`taiwan-blue-magpie.png` 也在素材目錄。本版預快取前三項。另有內嵌 Sqedule 字標與生成視窗的讀書松鼠 SVG。 |
| 裝置外框 | 手機單欄、置頂頁首、內容底部預留安全區。設定中顯示四步進度，完成後固定四個底部分頁。桌機側欄以深藍（把手底色 `#133b67`）呈現，左側 22px 把手，滑入或鍵盤聚焦展開 228px 面板，顯示設定步驟或五項主功能。建課表右欄可直接填行程，課程／進度可並列。手機獎牌從進度進入。兩種版型均有設定、動畫、網頁版／手機版切換。 |

## 3. 畫面、決策與截圖

每列以學生此刻的一個主要意圖為準。多筆同類資料可各有一個列動作。純載入、空白與唯讀畫面有時只需等待、返回或繼續瀏覽。下列「等待」皆需保留輸入、朗讀目前進度、鎖住互斥動作。除非已有寫入，失敗時可原位修正後再送。成功時應回到來源頁、更新資料或提示下一步。

清單涵蓋 **37 個畫面、子頁、視窗與回饋情境**。下列代表圖均列出手機及桌機檔名，目錄為上傳包的 `screens/`。各列「其他圖」列檔名前段，分別接 `-390.png`、`-1440.png`。索引依中文標題列出所有檔案。圖中某些首要動作需捲動才看得到，可與同列的操作區截圖對照。

### 啟動與基本資料

**開啟規劃器**　等待帳號、計畫與續填位置。

- **主動作**　等待自動載入。
- **內容與狀態**　進入時只有「正在載入帳號與計畫…」。成功後依帳號進設定、續填或今日。載入失敗進服務中斷頁。
- **截圖**　`00-loading-390.png`、`00-loading-1440.png`。

**服務中斷**　恢復帳號與排程連線。

- **主動作**　重新載入。
- **內容與狀態**　全頁警示「暫時無法載入規劃器」。等待時鎖鍵並標「載入中…」。失敗仍可再試，成功復原原資料。
- **截圖**　`00-service-down-390.png`、`00-service-down-1440.png`。

**基本資料（第 1／4 步）**　確定稱呼、學校、年級及查課所用的學期。

- **主動作**　下一步，填寫課表。　**次動作**　開選單、切學期、開設定。
- **內容與狀態**　小宇／國立中央大學／大一。選其他學校仍查中央目錄。開始日必填，結束日可留白推 18 週。必填欄未填、輸入法組字中或結束早於開始會阻止送出。有效、儲存中、失敗保留、成功進課表。
- **截圖**　`01-profile-390.png`、`01-profile-1440.png`。其他圖含初次未填 `01-profile-empty`、年級選單 `01-grade-menu`、學期起訖欄 `01-dates`。

**其他學期視窗**　查找清單以外的學期。

- **主動作**　選擇學期。　**次動作**　取消。
- **內容與狀態**　三位數學年度及第 1／2 學期，如 115、第 1 學期。檢查缺值／超界。成功將該學期加進選單並聚焦原欄。
- **截圖**　`01-other-term-390.png`、`01-other-term-1440.png`。

**學期日期修正視窗**　從缺件課程直接補學期，更新受影響課程。

- **主動作**　儲存學期日期。　**次動作**　取消回覆核或原頁。
- **內容與狀態**　115 學年度第 1 學期，2026-09-07 開始。可填截止日或採 18 週推估。缺起日、迄日過早、儲存中、重讀失敗、完成後回原頁。保留先前正在編輯的覆核值。
- **截圖**　`01-semester-repair-390.png`、`01-semester-repair-1440.png`。


### 課表、選課與覆核

**建立課表（第 2／4 步）**　整理每週上課及已占用時間。

- **主動作**　下一步（確認課表並前往讀書條件）。　**次動作**　點格選課、加入／編輯固定行程、改學期、返回基本資料。
- **內容與狀態**　08:00–24:00，週一至週日，格內顯示節次、課名師資或「圖書館打工」、已占格數。空表可繼續。課程與固定行程可共存，成功儲存後重開仍在。
- **截圖**　`02-timetable-390.png`、`02-timetable-1440.png`。其他圖含初次空表 `02-empty`、設定導覽 `02-navigation`。

**選課抽屜／視窗**　從指定星期與節次找班別。

- **主動作**　選一個班別進覆核。　**次動作**　搜尋課名、課號、序號或老師。取消。已選課可退選。
- **內容與狀態**　例如週三 10:00、網路概論（A 班）、林老師，另列英文名、備註和校方時段。載入、該格無課、關鍵字無結果、失敗重新載入、已加入。手機靠下，桌機置中。
- **截圖**　`02-picker-390.png`、`02-picker-1440.png`。其他圖含查詢中 `02-picker-loading`、查詢失敗 `02-picker-error`、搜尋無結果 `02-picker-empty`、已加入班別 `02-picker-enrolled`、該時段無開課 `02-picker-no-class`。

**固定行程編輯器**　讓排程避開每週固定活動。

- **主動作**　儲存行程。　**次動作**　選星期／起訖。編輯時可取消、移除。
- **內容與狀態**　例「圖書館打工」週一 08:00–09:00。桌機在右欄，手機開原生視窗，共用同一份表單。新增、編輯、無空格、空名或衝突、儲存中、失敗留值、成功回課表。起點整點，終點以 5 分鐘為單位至 24:00。
- **截圖**　`02-activity-390.png`、`02-activity-1440.png`。其他圖含編輯與移除 `02-activity-edit`、按鈕顯示儲存中 `02-activity-pending`、可修正及重試 `02-activity-error`。

**覆核課綱視窗**　把校方資料與推估值核成可用的個人課綱。

- **主動作**　儲存課程。　**次動作**　取消、跳缺件欄、展開評量／評分／逐週、打開來源、重新覆核最新分析。
- **內容與狀態**　先列中英文名、班別、老師、校方時段與缺件。可改起訖、作業日期／配分／章節／備註、評分類別與比例、週次主題／教材／日期。首次另填學習條件。區別課綱明載、依開學日／比例／主題推估、手動已確認。缺件可先存。不合法數值或後端拒絕時留稿。首次擷取可取消，失敗可重試。載入新版會更換草稿。成功回原課表或單科。
- **截圖**　`02-review-390.png`、`02-review-1440.png`。其他圖含日期推估標記 `02-review-estimated`、評量資料 `02-review-assessments`、逐週主題與章節 `02-review-week`、備註文字 `02-review-note`、跳至待補欄位 `02-review-missing`、補齊待存 `02-review-confirmed`、擷取失敗 `02-review-error`、重試等待 `02-review-pending`、儲存失敗留稿 `02-review-save-error`、有新版分析 `02-review-outdated`、已載入新草稿 `02-review-latest`。

**時段衝突確認**　解釋加入整個班別會占用哪些既有行程。

- **主動作**　取代並加入。　**次動作**　取消回覆核。
- **內容與狀態**　逐列顯示週幾、時間與具名行程。會移除整段行程，確認後才寫入。碰到已存正式課時提示先退選，不能直接覆蓋。確認中鎖鍵，失敗保留修正入口。
- **截圖**　`02-conflict-390.png`、`02-conflict-1440.png`。

**已寫入、重新整理失敗視窗**　區分已成功儲存與目前畫面尚未更新。

- **主動作**　重新載入課程。
- **內容與狀態**　標題按來源顯示「課程已儲存」或「學期日期已儲存」。重試只讀資料，完成回原畫面，可顯示成功提示。
- **截圖**　`02-review-refresh-390.png`、`02-review-refresh-1440.png`。其他圖含日期已存但重讀失敗 `01-semester-refresh`。


### 條件、範圍與生成

**共用讀書設定（3-1）**　決定全部課程共用的讀書規則。

- **主動作**　確認，下一步（前往可讀時段）。　**次動作**　返回課表。
- **內容與狀態**　單次長度／單日上限／休息／考前預留，例如 30 分／180 分／0 分／3 天。前兩項 1–1440 分鐘、休息 0–1440、預留 0–365 天。支援預設、已存、無效值、儲存中、錯誤重試、續填。
- **截圖**　`03-1-shared-390.png`、`03-1-shared-1440.png`。

**每週可讀時段（3-2）**　選自己每週真正能讀書的半小時。

- **主動作**　下一步（前往各科學習狀況）。　**次動作**　單格／整段選取或取消、管理全天忙碌日期、返回共用設定。
- **內容與狀態**　七天 × 48 格，00:00–24:00。＋與勾選、課名／行程灰格、鍵盤焦點、同日首尾／拖曳中、跨忙碌格、取消連選。至少要選一個可讀格。可展開 9/12 與 9/18 兩筆日期、刪一筆或查有效期。往返會存本頁，失敗可重試。移除行程後應能恢復其下原先的可讀意願。
- **截圖**　`03-2-timetable-390.png`、`03-2-timetable-1440.png`。其他圖含手機選起點／桌機拖曳中 `03-2-selection`、鍵盤焦點與占用 `03-2-focus`、兩個全天忙碌日 `03-2-busy`、儲存失敗 `03-2-save-error`、檢視已儲存的非常時期 `03-2-exception-saved`。

**各科學習狀況（3-3）**　提供任務分配所需的個人條件。

- **主動作**　儲存設定，繼續。　**次動作**　調整各科熟悉度／難度／目標，返回可讀時段。
- **內容與狀態**　例如「計算機網路 Computer Networks（B 班）」、熟悉度 4、難度 3、目標 85 分。1–5 級，分數 0–100。顯示已排入課表。無課仍可繼續。有課、無效、儲存中、成功及失敗留值。私人補充目前隱藏。
- **截圖**　`03-3-courses-390.png`、`03-3-courses-1440.png`。其他圖含尚無課程 `03-3-empty`。

**確認規劃範圍（第 4／4 步）**　說清楚這次哪些課會被安排，再取得學生同意。

- **主動作**　產生計畫。　**次動作**　調日期、勾選、逐科補資料、返回條件／目前計畫。
- **內容與狀態**　例 9/7–9/20「共 14 天，將安排 2 門」。區分缺資料、與日期未重疊、自行未勾選、零課、起訖無效及超過 365 天。至少一門可排才可送出。生成失敗留設定與「再試產生計畫」。
- **截圖**　`04-scope-390.png`、`04-scope-1440.png`。其他圖含可排及略過課程 `04-included`、未選任何課 `04-none`、超出日期上限 `04-invalid`、與課程日期無交集 `04-no-overlap`、生成失敗與重試 `04-generate-error`、部分勾選 `04-partial`。

**生成進度視窗**　讓學生知道計畫仍在建立。

- **主動作**　等待完成，自動前往結果。
- **內容與狀態**　松鼠與可朗讀的「分析每週需求」→「產生計劃中」。不提供虛構百分比。等待期間阻擋重複送出與 Escape。成功到今日或短缺草稿，失敗回範圍。
- **截圖**　`04-generating-390.png`、`04-generating-1440.png`。其他圖含正在產生任務 `04-generating-tasks`。


### 今日與計畫

**今日**　回到當天最值得處理的一段讀書。

- **主動作**　查看這段安排。　**次動作**　點其他行程中的讀書段、切主分頁。
- **內容與狀態**　手機先顯示本日日期，桌機為「今日安排」。完成幾段／總段數、下一段時間／課名／任務、依時間排序的讀書／上課／固定行程。區分今天無安排、今天全部已回報、歷史唯讀、需要載入最新計畫。
- **截圖**　`05-today-390.png`、`05-today-1440.png`。其他圖含今日無安排 `05-empty`、今日已全部回報 `05-all-reported`、主導覽 `05-navigation`、暫停頁首動畫 `05-mascot`、課程、打工與讀書行程 `05-agenda`。

**計畫・每週計畫**　對照當週讀書、課程與固定行程及本次期間。

- **主動作**　調整規劃範圍。　**次動作**　點讀書色塊查看單段、切週、看排程依據、開計畫管理。
- **內容與狀態**　例「第 1 週／共 2 週」9/7–9/13。上一週／下一週在邊界停用。今日欄、空時段、短於一小時或跨小時的色塊、已回報可辨識。手機左右滑動保留時間欄。
- **截圖**　`06-week-390.png`、`06-week-1440.png`。其他圖含捲到讀書時段 `06-week-blocks`、第二週與分頁 `06-week-next`、週表內的課程與行程 `06-week-activities`。

**計畫管理與重排建議**　檢查漏做、了解何時更新剩餘任務。

- **主動作**　重排剩餘任務。　**次動作**　展開管理、查歷史、檢查漏做。
- **內容與狀態**　無建議時動作收合。有具體理由時顯示一張建議卡，如「已更新課程資料」。檢查中、無漏做、已更新漏做、重排中、失敗重試、產生新版本或需決策的草稿。
- **截圖**　`06-tools-390.png`、`06-tools-1440.png`。其他圖含有原因的重排建議 `06-adjust`。

**排程依據視窗**　讀懂安排背後的取捨。

- **主動作**　讀完後關閉。　**次動作**　展開逐科資料提醒。
- **內容與狀態**　期間摘要、任務安排說明、略過課程／評量或調整過的欄位。按資料有無顯示內容。長說明可捲動，保留自然課名與章節名。
- **截圖**　`06-reasons-390.png`、`06-reasons-1440.png`。

**計畫歷史視窗**　依規劃區間與建立時間找版本。

- **主動作**　選擇要查看的版本。　**次動作**　關閉。
- **內容與狀態**　每列含日期區間、台灣建立時間。首列標「目前版本」，其餘可進歷史週表。單一版本、多版、載入清單／版本中、服務錯誤可重試。
- **截圖**　`06-history-390.png`、`06-history-1440.png`。

**歷史週計畫**　查閱先前版本的安排。

- **主動作**　載入最新計畫。　**次動作**　翻週、看時段內容與依據。
- **內容與狀態**　醒目顯示「歷史版本」，日期、色塊和任務皆可查閱。回報／重排受限，載入最新後才恢復。
- **截圖**　`06-historical-390.png`、`06-historical-1440.png`。

**短缺草稿與決策**　選擇怎麼處理排不下的時間。

- **主動作**　依目前設定重排草稿。　**次動作**　改平常時段與偏好、短期可設定非常時期、接受待排任務。
- **內容與狀態**　例 9/7 須 60 分、可用 30 分、「還差 30 分鐘」。列出受影響課程與區間，區分整體與短期短缺。接受待排後仍可看未排任務。重排可再產生草稿或正式計畫。草稿過期／版本衝突需讀最新。
- **截圖**　`06-draft-390.png`、`06-draft-1440.png`。其他圖含整體時間不足 `06-draft-overall`、草稿選項 `06-draft-actions`、接受後的待排任務 `06-accepted`。

**非常時期視窗**　限期取代平常的一整份週時段。

- **主動作**　儲存並重排。　**次動作**　修改日期／每日上限、逐日新增或移除一段、預覽、關閉／取消。
- **內容與狀態**　顯示含首尾的有效日期、每日分鐘上限與兩份週表逐日比較。例如週一平常 19:00–19:30，期間改至 21:00。空日、同日多段、24:00、起訖倒置／時段或有效期重疊要說明。先存規則再重排。重排失敗只提供「再試重排」，到期恢復平常。
- **截圖**　`06-exception-390.png`、`06-exception-1440.png`。其他圖含逐日編輯 `06-exception-edit`、完整週表比較 `06-exception-preview`、無效起迄 `06-exception-invalid`、時段已存、重排失敗 `06-exception-retry`。


### 課程、進度與回報

**課程清單**　掌握本學期選課及每科準備狀況。

- **主動作**　調整課表。　**次動作**　查看某門課的詳情。
- **內容與狀態**　課別、課名、課號／老師、最近評量、熟悉度、待完成任務數、已可排程／待補資料。空時顯示「目前尚未加入課程」。長中英混排名稱可換行。
- **截圖**　`07-courses-390.png`、`07-courses-1440.png`。其他圖含無已選課程 `07-courses-empty`。

**單科詳情**　在課程所在位置核實或補齊課綱。

- **主動作**　查看與修改課綱（缺資料時直達首個待補欄位）。　**次動作**　返回所有課程、修改條件、點任務、按條件單科重產、退選。
- **內容與狀態**　顯示班別、師資與上課時段，最近評量含日期／配分／章節和來源。下方列出個人條件、共用單次長度及該科任務。已可排程／待補資料互斥，可能無評量、無任務或只有摘要。評量／目標變動、重新啟用才顯示單科重產，結果可能是短缺草稿。
- **截圖**　`07-detail-390.png`、`07-detail-1440.png`。其他圖含已儲存評量與來源 `07-detail-assessments`、缺件與修正入口 `07-detail-missing`、本科任務 `07-detail-tasks`、已可重新產生單科任務 `07-regenerate`、補齊後已可排程 `07-repaired`。

**退選確認視窗**　確認移除的是哪門課與受影響的資料。

- **主動作**　確認退選。　**次動作**　保留課程／返回。
- **內容與狀態**　列出實際課名。會從課表移除，下次排程略過，目前計畫的時段保留到重排。等待時「退選中…」，失敗可重試，成功回到更新後的課表或清單。
- **截圖**　`07-withdraw-390.png`、`07-withdraw-1440.png`。

**進度**　依回報了解學習量，找待處理任務。

- **主動作**　開啟一項任務。　**次動作**　查看獎牌。
- **內容與狀態**　分開列已完成項數、時段數、實際分鐘。任務列含時間、課名、標題、預估長度、已完成幾段與狀態。零筆、零進度、部分回報、全部完成、待排、逾期、已跳過。
- **截圖**　`08-progress-390.png`、`08-progress-1440.png`。其他圖含尚無任務 `08-progress-empty`、部分已回報 `08-progress-reported`、全部完成 `08-all-done`。

**獎牌**　查看累積學習與連續報到成果。

- **主動作**　展開一枚獎牌。　**次動作**　收合或返回進度。
- **內容與狀態**　今日事今日畢、課間有成、三科兼顧、四週有序、考前從容、日日報到。顯示目標／門檻、達標次數或連續天數、規則與每日明細。未解鎖、進行中、銅銀金、連續報到的進階等級及達最高階。
- **截圖**　`08-medals-390.png`、`08-medals-1440.png`。其他圖含展開規則與每日紀錄 `08-medal-detail`、已獲獎牌 `08-medals-earned`。

**任務詳情**　先看整項進度，決定這次要回報哪一段。

- **主動作**　選一段回報。　**次動作**　完成整項任務、關閉。逾期可跳過或延後期限。
- **內容與狀態**　課名、任務標題、章節「封包」、總長 60 分、已完成 0／2 段、截止日與理由。逐段列日期與狀態。尚未排段、部分完成、唯讀、逾期與可延後的日期範圍。
- **截圖**　`09-task-390.png`、`09-task-1440.png`。其他圖含已逾期的處理方式 `09-overdue`、已完成的任務 `09-readonly`。

**回報這個時段**　記錄一次實際讀書。

- **主動作**　確認已完成這一段。　**次動作**　關閉。
- **內容與狀態**　顯示該段日期、起迄及整項總長。實際分鐘預填該段（例 30），難度與理解程度各 1–5。實際分鐘 1–1440。已回報或取消段只能查看。送出中、重複回報同步、其他錯誤保留或重讀、結果不確定先載最新。
- **截圖**　`09-block-390.png`、`09-block-1440.png`。其他圖含單段送出 `09-block-submit`、已回報唯讀 `09-reported`、送出時任務狀態改變 `09-report-error`、寫入結果需重新確認 `09-needs-refresh`。

**回報整項任務**　一次完成剩餘的整項工作。

- **主動作**　確認已完成整項任務。　**次動作**　關閉、從詳情改選單段。
- **內容與狀態**　預填任務估計減去已完成段長的剩餘分鐘，最少 1 分。明列會一起標為完成的時段。可無時段。驗證、等待、錯誤重讀與單段共用，成功後反映於任務及各段。
- **截圖**　`09-whole-390.png`、`09-whole-1440.png`。其他圖含整項送出 `09-whole-submit`、整項已完成 `09-whole-success`。


### 設定與回饋

**設定視窗**　回到要修改的規劃資料。

- **主動作**　選一個項目修改。　**次動作**　展開帳號、關閉。
- **內容與狀態**　基本資料／課表與生活行程／學習偏好，依已解鎖階段顯示。初次僅基本資料，已生成顯示三項。帳號預設收合。
- **截圖**　`10-settings-390.png`、`10-settings-1440.png`。其他圖含帳號區展開 `10-settings-account`、初次設定只開放基本資料 `10-settings-initial`。

**修改前確認視窗**　讓學生先知道變更的影響。

- **主動作**　確定修改。　**次動作**　取消回設定。
- **內容與狀態**　課表改動會影響可用時段。學習偏好會影響任務分配。儲存後可選擇重排，沿用目前計畫任務。載入中、失敗、成功到第 2 步或 3-1。
- **截圖**　`10-confirm-timetable-390.png`、`10-confirm-timetable-1440.png`。其他圖含修改學習偏好 `10-confirm-learning`。

**帳號管理**　在裝置間找回同一份課表與進度。

- **主動作**　切換到指定帳號。　**次動作**　複製我的帳號代碼、建立新帳號、關閉。
- **內容與狀態**　密碼型輸入框留白或遮蔽，提供空值／格式不符／找不到帳號、切換中、建立中、複製完成與剪貼簿遭拒的原位提示。桌機個人資料入口另開專窗，手機通常在設定展開同一表單。
- **截圖**　`10-account-390.png`、`10-account-1440.png`。其他圖含無效代碼提示 `10-account-error`、剪貼簿遭拒 `10-copy-denied`、複製成功提示 `10-copy-success`。

**重新開始確認視窗**　辨識清除本裝置偏好與另開帳號的後果。

- **主動作**　確認清除並從頭開始。　**次動作**　保留目前資料。
- **內容與狀態**　清除這台裝置此帳號的顯示偏好與私人補充，舊計畫與回報仍在伺服器。說明可先複製代碼。從桌機側欄進入，截圖只到確認畫面。
- **截圖**　`10-reset-390.png`、`10-reset-1440.png`。

**操作後短提示（toast）**　立即確認寫入或同步結果。

- **主動作**　閱讀提示，繼續目前工作。
- **內容與狀態**　課程加入「共 1 個時段」、課程資料已更新、學期日期已儲存、已有回報並更新計畫。長課名要容得下。短提示約 2.6 秒，當段「這段已回報」仍留在畫面。失敗及必須處理的下一步應留在原位。
- **截圖**　`02-course-toast-390.png`、`02-course-toast-1440.png`。其他圖含長課名成功提示 `02-long-toast`、課程資料已更新 `02-refresh-toast`、學期日期已儲存 `01-semester-toast`、跨頁重複回報後同步 `09-duplicate`、就地修課成功 `07-repair-toast`。

**取景說明**　使用同一套 release 測試服務、暫存資料庫、固定測試時鐘與假模型。透過本機延遲、失敗回應、空任務回應、模擬剪貼簿結果及合成獎牌紀錄重現分支。390px 的獨立「帳號管理」及「重新開始」視窗直接開啟既有視窗模板供設計對照，手機的一般帳號入口在設定內。私人補充旗標關閉。獎牌圖示各階與按鈕變體的交付狀態見下表。靜態 PNG 記錄操作瞬間，動畫節奏由文字補充。

## 4. 元件清單與狀態矩陣

以下 24 組元件按用途列出實作名稱。同一控制項在不同頁面應保有一致的動作語意。按鈕狀態樣本為 `11-hover`、`11-active`、`11-focus`、`11-disabled`，兩種寬度均有截圖。

| 元件 | 現行 class／selector | 使用位置 | 必須設計的狀態 |
|---|---|---|---|
| 文字按鈕 | `.btn.primary`、`.btn.secondary`、`.btn.ghost`、`.btn.danger`，尺寸 `.small-btn`、`.block`、`.button-grid` | 跨步、送出、次動作、取消／關閉、退選與移除 | 各變體交付 default／hover／active／focus-visible／disabled／pending-with-label。停用移除可按回饋，等待同時換「儲存中…」等字。兩行長標籤仍完整。參照 11 與 02-activity-pending。 |
| 圖示按鈕 | `.mascot-toggle`、格內 `.cell-add` 由外層 `button.schedule-cell` 接受點擊 | 頁首暫停／繼續，空格加入 | 標準六態依適用性、圖示要有可讀名稱。播放切換同步 `aria-pressed`。減少動態時隱藏。純本機切換立即完成，沒有網路等待。 |
| 文字輸入及搜尋 | `.field`、`#nickname`、`#course-search`、`[data-custom-activity-input]`、`#switch-id` | 基本資料、搜尋、行程、帳號 | 空值、placeholder、輸入／中文組字、清除、有值、focus-visible、必填／格式錯誤、送出中唯讀互動。密碼欄遮蔽，搜尋結果原位更新。 |
| 原生選單 | `.field select`、`#school-semester`、`[data-clock]`、`select[name=understanding]`、`select[name=difficulty]` | 學期、非常時期、回報 | 預選、展開、切換、鍵盤焦點、無可用時段、失效、等待鎖定。保留平台原生選擇能力。 |
| 自訂選單 | `[data-custom-select]`、`.custom-select-trigger`、`.custom-select-menu`、`.custom-select-option.selected` | 學校、年級、行程時間、逐科條件 | 空／已有選項、收合／展開、目前值、選項 hover／focus、鍵盤上下、選取、Escape。送出中鎖定。隱藏欄與可見標籤同步。 |
| 日期欄 | `.field input[type=date]`、`.plan-range-fields`、`[data-busy-date]` | 學期、課綱、忙碌日、範圍、非常時期、延期 | 空必填／可選、已填、推估／已確認、min／max 或迄日過早、focus、鎖定。年月日與選日圖示要同時可見。 |
| 數字及單位 | `input[type=number]`、`.input-unit`、`.shared-study-settings-grid` | 目標分、時長、日上限、配分、實際分鐘 | 預填、空、0 合法或不合法依欄位、超界、focus、等待鎖定。標籤附近寫清分鐘、分、%、天。目標分保留「分」。 |
| 多行文字 | `.syllabus-fields textarea[data-review-path]`、條件式 `#supplement-note` | 評量備註、逐週主題。私人補充目前隱藏 | 空白、已填、換行、長內容、鍵盤焦點、可捲動／調整高度、等待鎖定。週主題保留一行一項。 |
| 勾選列 | `#scope-options .row input[type=checkbox]`、`[data-chapter-path]` | 要排的課、教材範圍 | 勾／未勾、鍵盤焦點、點整個 label、等待鎖定。最後一科取消即更新 0 門及產生鍵。章節顯示人讀名稱。 |
| 建課表格 | `.schedule-wrap > .schedule-row`、`.schedule-head`、`.schedule-corner`、`.period-label`、`.schedule-cell.filled`、`.schedule-cell.custom` | 點節次選班、編輯固定行程 | 空堂＋、已選課、固定行程、開格載入中／鎖定、防重按、鍵盤焦點。開格及返回要能定位。課名、老師與時間各自換行。 |
| 可讀時段格 | `.schedule-wrap.availability-grid`、`.schedule-cell[data-slot]`、`.filled`、`.range-start`、`.range-preview` | 3-2 半小時週表 | 可選未選、已選 ✓、課程占用、固定行程占用（後兩種 disabled 且顯示名稱）、鍵盤焦點、觸控起點、滑鼠拖曳預覽、整段選取／取消、無任何可讀格的驗證。 |
| 每週計畫表 | `.week-table-scroll`、`.week-table`、`.week-hour`、`.week-block.course`、`.week-block.study`、`.week-block.custom`、`.week-pagination`、`.week-page-number.active` | 生成結果週視圖 | 本日、普通日、空白、課程／讀書／行程、部分小時／跨時、已回報、唯讀歷史。目前週／首末週 disabled，手機提示與固定時間欄。 |
| 一般卡與摘要 | `.card`、`.card.soft`、`.card.primary-soft`、`.card.warning`、`.card.success`、`.plan-range-card`、`.plan-range-summary.valid`、`.plan-range-summary.invalid` | 缺件、短缺、範圍、設定 | 普通／提示／警告／成功。折疊／展開、無資料、數字變動、相關操作等待／原位錯誤。狀態由文字及背景共同表示。 |
| 下一個時段卡 | `.next-task-card`、`.task-time`、`.task-course` | 今日首要安排 | 有可回報時段、長課名、完成後遞補。無排程／全完成／需重讀時替換為相應訊息。主按鈕第一屏可達。 |
| 課程與偏好卡 | `.course-option.selected`、`.course-overview-card`、`.course-overview-meta`、`.course-detail-hero`、`.preference-card` | 選班、課程清單、單科、3-3 | 未加入／已加入、已可排程／待補資料、學習選項已選、無評量／任務、長中英課名、有條件的重產入口。 |
| 狀態標記 | `.status`、`.status.confirmed`、`.status.warning`、`[data-field-status]`、`.task-state`。錯誤現用 `.card.warning[role=alert]`／`.profile-error` | 覆核、課程、時段與回報 | 已確認／課綱明載、依開學日推估（可修改）、依課綱比例／授課主題推估、警告、錯誤、已加入／已排入課表、待補資料／已可排程、這段已回報。錯誤徽章若新增，須對應現行警示容器。 |
| 步驟與進度 | `.stepper > .step.done`、`.setup-step.active`、`.setup-step.complete`、`.study-substep strong[aria-current=step]`、`.mini-progress > span`、`.review-metrics .metric-card` | 設定四步、3-1／3-2／3-3、學習進度 | 第 n／4 步，當前／已完成可回／未解鎖。子頁位置、0／部分／完成、有數字的累計進度。生成期另用階段文字。 |
| 生成等待 | `dialog.planning-loader`、`.planning-squirrel`、`[data-planning-progress][role=status]` | 第 4 步送出後 | 分析每週需求／產生計劃中、完成關窗、錯誤回原表單。禁止再送及 Escape，減少動態時仍讀得到階段。 |
| 回饋與空狀態 | `.toast[role=status]`、`[data-operation-line]`、`[role=alert]`、`.empty-results`、`.empty`、`.card.soft` | 成功提示、等待、失敗、清單／今天／服務中斷 | 短暫成功、持續的已回報、動詞等待、原位錯誤加重試、已存但重讀失敗。分辨初次沒有課、過濾無結果、今天無時段、已全部完成。 |
| 視窗與手機抽屜 | `dialog.modal-backdrop > .modal`、`.course-picker`、`.course-picker-backdrop`、`.picker-handle`、`.settings-modal`、`#mobile-activity-dialog` | 選課、覆核、修正、設定、非常時期、回報 | 桌機置中／手機靠下、短文／長表內捲、開關與換窗焦點、可取消／等待鎖定、錯誤不丟輸入。操作區能捲至安全區之上。 |
| 導覽與頁首 | `.sidebar-drawer`、`.sidebar-rail`、`.setup-sidebar`、`.dashboard-sidebar`、`.dashboard-nav-item`、`.nav .nav-btn`、`.topbar-actions`、`.topbar-settings`、`.view-switcher .view-mode-btn` | 各主頁、設定期間 | 桌機側欄收起／hover／鍵盤展開，當頁 active。手機四分頁、獎牌入口。設定、網頁版／手機版切換、動畫開關。切換保留狀態、互斥操作等待時不能重送。 |
| 行程與任務列 | `.daily-agenda .agenda-row`、`.agenda-time`、`.agenda-copy`、`.agenda-status`、`.task.compact .task-main`、`.task-time`、`.task-labels .task-state` | 今日、進度、單科 | 時間／標題與課名／狀態三個容器。手機狀態可到次行。有分段、待排、待完成、已安排、已完成、逾期、跳過、取消、取代、唯讀。讀書列可點，固定行程用文字。 |
| 版本與設定列 | `.settings-links > button` 內含 `strong`、`small`、狀態或箭頭。`.account-card` | 歷史版本、設定入口、帳號展開區 | 單／多列、目前／舊版、時間區間與建立時間、單列等待／錯誤重試。設定項目按解鎖進度出現，帳號收合／展開。 |
| 展開面板與成就 | `details > summary`、`[data-plan-tools]`、`.medal-grid`、`.medal-card`、`.medal-icon.locked`、`.medal-earned-*`、`.medal-tier-*`、`.medal-days` | 忙碌日期、課綱、管理工具、獎牌明細 | 展開、收合、鍵盤焦點、有／無紀錄、未達標／達門檻／最高階。圖案旁用文字說明門檻、進度與達成條件。 |

## 5. 改版時必須保留的限制

### 動作、欄位與 DOM 契約

畫面由普通 script 產生 HTML 字串，根節點為 `main#app[aria-live=polite]`。重繪會替換子樹、重新綁定事件。覆核等動態視窗插到 `body`。設計稿請標出以下互動節點，可替換顏色、排版與表面樣式。

| 位置 | 必須可繼續定位的節點及行為 |
|---|---|
| 導覽與共用控制 | `html[data-view-mode]` 及按鈕上的 `data-view-mode="desktop/mobile"`、`[data-nav]` 的 `today/calendar/courses/progress/medals`、`[data-action]`。事件從 `closest()` 找觸發元素。側欄保留 `.sidebar-drawer` 內的 `.sidebar-rail` 及 `aside`，讓 hover、focus-visible 開欄。Header 用 `.mascot-toggle` 切 `.topbar.is-paused`。 |
| 設定、帳號、學期 | `#profile-form`、`#nickname[name=nickname]`、`[data-profile-select]`、`name=school/grade`、`#school-support`、`.profile-error`、`#school-semester`、同一 form 內的 `#semester-start/#semester-end` 及 `#semester-end-hint`。`#fix-semester-form[data-term]`、其他學期的 `name=year/half`、`#account-form`、`#switch-id` 與 `[data-copy-status]`。保留中文組字事件、min／max、required、日期欄 label／id 的配對。 |
| 步驟與自訂選單 | `[data-setup-target][data-stage]`、`[data-settings-target]`。顯示第 1–4 步，內部 setupStep 是 0、1、4、5，另存第 3 步子頁 1–3。每個 `[data-custom-select]` 容器內保留 hidden input、`.custom-select-trigger`、`[data-select-label]`、`.custom-select-menu[role=listbox]`、`[data-select-value][role=option]`。選取後更新 input、標籤、selected 與 `aria-selected/expanded`，方向鍵可移動選項。 |
| 選格、選課及行程 | `[data-cell]` 指班表格，`[data-course-id]` 指班別，`[data-section-id]` 指個人課卡，不能互換。保留 `[data-slot-picker]` 內的 `#course-search`、`#course-results`、`[data-slot-courses-status]`。同一個 `#timetable-activities` 會在桌機 `.desktop-activity-panel` 與 `#mobile-activity-dialog .mobile-activity-body` 之間搬移。`#custom-activity-form[data-edit-cell]`、`[data-custom-activity-input]`、`[data-activity-select]`、`[data-activity-error]` 與 `name=title/day/startCell/endMinutes` 供 FormData、IME、驗證與焦點使用。 |
| 課綱與修正 | `.syllabus-dialog` → `form#syllabus-review-form.modal` → `fieldset.syllabus-editor`，另有 `[data-syllabus-review-status]` 及 `.button-grid`。`[data-review-path]` 對應起訖／陣列欄位，例如 `assessments.0.date.value`。`[data-chapter-path]` 同一 `details` 內的勾選框組成章節清單。`[data-field-status]` 留在該欄 label 內。`[data-review-missing]` 包住標題及 `[data-missing][data-field]`。跳欄要展開祖先 details 再 focus。`[data-syllabus-conflict]` 辨識取代確認。 |
| 學習條件與有效期 | `#study-settings-form`、`[data-global-preference]`、`[data-preference][data-section-id]`。可讀格保留 `.schedule-row`、第一列星期表頭、`button[data-slot]` 的首個子元素、`aria-pressed`、可移動的 tabindex、disabled 與 `[data-range-status]`。每個 `[data-busy-date]` 與移除鍵同在 `.row`，容器 `[data-busy-dates]` 在有 summary 的 details 內。非常時期 `#exception-form` 使用 `#exception-from/#exception-to/#exception-cap`、`details[data-weekly][data-slot-day]`、`[data-times]`、`[data-slot-row] [data-clock]`、`[data-period-preview]`。新增列的按鈕位置與返回焦點都有用途。 |
| 範圍、草稿及生成 | `#plan-scope-form`、`#plan-start-date/#plan-end-date[data-plan-range]`、`[data-plan-range-summary]`、`#scope-options [data-include]`、`[data-scope-skipped]`、`[data-scope-hint]`。checkbox 更新會重畫選項與摘要。保留逐科修正 `data-target/data-id/data-index`、`[data-planning-progress]` 與 `dialog.planning-loader`。日期含首尾，最多 365 天。全選送空的課程鍵陣列、有部分勾選才列個別鍵。 |
| 任務、週表及歷史 | 任務用 `data-id`。選單一時段另有 `data-block`。整項回報不送 block。保留 `form#api-completion` 的 `name=actual_minutes/difficulty/understanding`、`#extend-date`、`[data-plan-tools] > summary`、`data-week-page` 與 `.week-table-scroll > table` 的欄／列表頭。週表 CSS 變數 `--day-columns/--week-hour-height/--block-offset/--block-length` 代表時間與幾何，改色票時保留其計算意義。 |
| 共用提交與等待 | `type=submit` 與 Enter 要走同一個表單 handler。局部移除／取消用 `type=button`。JS 用 `button.form`、`closest("dialog, form, .card, …")`、按鈕內的 `strong`、`.row/.button-grid/.completion-actions/.settings-form-actions/.activity-edit-actions` 定位鎖定群組及 `[data-operation-line]`。保留 `[data-action-bound]/[data-submit-bound]/[data-course-bound]/[data-activity-bound]/[data-nickname-bound]` 等程式自行附加的記號。同一節點只綁一次。 |
| 暫藏的私人補充 | `#supplement-note`、`#supplement-images`、`[data-supplement-course-id]`、`[data-supplement-note]`、`[data-image-index]` 對應裝置資料。現行功能旗標關閉，此次設計以可見的覆核備註作為 textarea 樣本。 |

供開發對照的 `data-action` 值依入口列於下表。畫面中的標籤可改成清楚的中文，但動作值、資料屬性及表單關係要沿用。

| 入口 | 動作值 |
|---|---|
| 外框、帳號、修改前確認 | `retry-startup`、`open-settings`、`open-account`、`copy-account`、`switch-account`、`create-account`、`settings-profile`、`settings-timetable`、`settings-learning`、`cancel-settings-edit`、`confirm-settings-edit`、`open-reset-planner`、`confirm-reset-planner`、`close-modal` |
| 四步設定 | `goto-setup-step`、`profile-next`、`choose-semester`、`back-profile`、`timetable-next`、`study-back`、`save-study-settings`、`add-busy-date`、`remove-busy-date`、`back-availability`、`finish-setup`、`scope-target`、`plan-scope` |
| 建課表、覆核與修正 | `open-cell`、`retry-slot-courses`、`open-custom-activity`、`close-custom-activity`、`cancel-custom-activity`、`remove-custom-activity`、`fix-course`、`jump-review`、`back-syllabus-picker`、`retry-syllabus-review`、`latest-syllabus-review`、`save-syllabus-review`、`cancel-syllabus-conflict`、`save-conflicting-syllabus`、`refresh-saved-course`、`save-fix-semester`、`cancel-fix-semester`、`refresh-fix-semester`。新增行程由表單 submit 處理，班別由 `data-course-id` 處理。 |
| 計畫、歷史、短缺 | `previous-plan-week`、`next-plan-week`、`go-plan-week`、`show-analysis-reasons`、`api-history`、`api-version`、`api-latest`、`api-missed`、`api-adjust`、`draft-reschedule`、`draft-accept`、`exception-rule`、`add-slot`、`remove-slot`、`save-exception` |
| 課程、任務、回報 | `add-another`、`open-course-detail`、`close-course-detail`、`edit-learning-settings`、`regenerate-course`、`withdraw-section`、`remove-course`、`cancel-withdraw`、`confirm-withdraw`、`next-block`、`api-detail`、`whole-report`、`api-report`、`api-skip`、`api-extend`。保留隱藏功能的 `save-course-supplement`、`remove-supplement-image`。 |

### 在兩個驗收尺寸實際操作

- **視窗與鍵盤**　動態視窗維持原生 `dialog.showModal()`、可讀的 `aria-labelledby` 標題與初始焦點。一般開窗聚焦 `h2[tabindex="-1"]`，就地補日期會聚焦開始日。Tab／Shift+Tab 留在窗內，關閉返回原格／鍵／任務。換窗後移至新標題或缺件欄。Escape 依狀態返回或取消。提交與生成中防止意外關窗，仍在擷取課綱時可取消讀取。3-1／3-2／3-3 換頁後回頂端並聚焦標題。
- **提交與結果**　每頁只有一個主要動作，送出立即明顯停用。換成「儲存中…」「正在回報…」「正在重排草稿…」等進行式，設定 `aria-busy`，互斥鍵一起鎖。保持原本不能用的鍵停用，避免滑鼠、Enter 或重繪重複寫入。欄位錯誤靠近欄位，保留內容與重試入口。PUT 已成功只重試讀取。非常時期已成功儲存只重試重排。回報結果不明時先載最新。成功提示用 `role=status`，需修正的錯誤用 `role=alert` 或現有可宣告的欄位訊息。
- **閱讀與可及性**　文案用學生聽得懂的繁體中文，例如「還差 30 分鐘」「已儲存，請重新載入課程」。一般頁面、toast、截圖及錯誤提示避免顯示帳號代碼、UUID、任務／課程內部鍵、章節代號、模型設定或金鑰。課號、時段與學年度可顯示。支援中文輸入法、可見鍵盤焦點、減少動態與文字放大。每個可操作目標至少 **44 × 44 CSS px**，包含 icon、小按鈕、選項、分頁與勾選列。WCAG AA 對比以一般文字至少 **4.5:1**、大字 **3:1**、必要的控制項邊界及狀態辨識 **3:1** 驗收。狀態另有文字或符號。
- **格線與長文字**　390px 用「計算機網路 Computer Networks（B 班）」、雙行任務名、英文單字、缺件說明及兩個日期列驗收。課卡／列可增高換行，狀態與主鍵不能被擠掉。不得依賴滑鼠移入才能辨識課名。僅時間表容器可橫向捲動，保留黏住的時間欄、表頭、滑動提示與鍵盤導航。卡片、抽屜及全頁不可因此橫向溢位。長窗滾到底可點儲存／取消，底部要留 safe-area。
- **資產更新**　此工作樹是 **v133**。日後 CSS 或素材變動，要同步提升 `index.html` 載入 CSS／各 script 的 `?v=`、`app.js` 註冊 `sw.js?v=`、`sw.js` 的 `CACHE` 與 `ASSETS` URL。新增資產須同步核對靜態供檔白名單及離線清單。用舊版已安裝的 PWA 更新驗收，確認新樣式、圖檔與 JS 同版，API 維持網路讀寫。

## 6. 請設計工具交付

1. **CSS design tokens**。給可直接實作的 CSS custom properties，每一項標明用途、值、適用背景及舊變數對應。至少涵蓋色彩／對比、字型階層、間距、圓角、陰影、外框、焦點、觸控尺寸與動態。例如，將新主動作底色對回 `--primary-button` 及 `.btn.primary`。保留文字互動色 `--primary` 的獨立用途。配色由設計者提出。
2. **元件規格**。依第 4 節矩陣附兩種尺寸的規格、全部互動／資料狀態、鍵盤與觸控操作、長文換行、等待與重試文案。用一筆真實長度的合成資料展示。
3. **完整雙尺寸畫面**。依第 3 節逐頁出 390 × 844、1440 × 900 版本，包括收合／展開、失敗／恢復、可被卡住的決策與抽屜底部操作。標出每頁首要動作、閱讀順序、可捲區、固定欄與安全區。
4. **遷移對照表**。逐列交代「新 token／元件 → 現有變數或 class → 套用頁／狀態 → 必須保留的 DOM 鉤子」。註明原有硬編碼色與版型覆寫（尤其 `html[data-view-mode]`）的替換位置。實作者應能主要修改 `styles.css` 完成換裝。涉及焦點、可讀狀態或文案的變更另列。

## 7. 已知 UI 待處理問題

以下七項來自現有交接 §8，與本次截圖中的現況一併交給設計者。

1. **3-2 忙碌日期**。日期欄偏窄，「移除」與欄位未對齊。用兩筆日期確認年月日與圖示可見、按鈕對齊、刪除後焦點合理，重新載入只剩另一日。
2. **評分合計與單欄缺值**。所有欄都有值但合計 90% 時，應告知還差 10 個百分點。只有具體空欄才需要跳欄。合計問題可帶到整個評分區。驗收填到 100% 的即時結果及存後狀態，沿用 0.01 容差。
3. **非常時期的逐日選單**。「移除」應與起訖欄對齊。若改用 3-2 格線，限期規則要有獨立草稿。保留平常／期間完整比較、24:00、重疊驗證、取消及已存後單獨重排。
4. **私人補充的啟用條件尚待產品決定**。文字與圖片目前留在裝置，旗標關閉。待規劃服務確定會如何使用、介面能說明用途且已驗證端到端資料流，再開放。
5. **開發 viewer 去留尚待決定**。`/` 是開發檢視頁，`/planner/` 是學生入口。需盤點依賴後決定保留或退役，並同步處理路徑、啟動提示、文件與測試。獨立課綱工具 `/review` 也在主導覽之外。
6. **手機導覽的目前頁語意**。目前底部只切換 `.active`。補上與桌機一致的 `aria-current="page"`，切換四個分頁時，選中色與朗讀結果一致。
7. **剪貼簿失敗的帳號取回方式**。目前僅提示允許剪貼簿。設計需補使用者主動展開的手動複製入口與可選取唯讀欄位。預設收合，關閉後頁面與 toast 都不留下代碼。
