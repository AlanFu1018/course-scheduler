# NCU AI 智慧讀書規劃器

中央大學學生使用的課表、考試與讀書任務規劃 PWA 原型。

目前原型包含：

- 基本資料與中央大學課程資料串接流程
- 08:00–24:00 互動式課表
- 課程搜尋、整門課自動填入與衝堂處理
- 自訂行程占用空閒時段
- 各科熟悉度、難度、目標成績與讀書節奏設定
- 網頁版／手機版切換
- PWA manifest 與 Service Worker

## 專案結構

- `frontend/`：目前可執行的 PWA 與 Sites 部署設定
- `doc/`：課綱、課程、使用者狀態、排程與任務資料設計
- `design/`：介面背景概念圖

## 本機預覽

在專案根目錄啟動整合版：

```bash
python3 syllabus_extracting/web.py
```

- [PWA 課表與課綱覆核](http://127.0.0.1:8765/planner/)
- [分支原有的課程覆核頁](http://127.0.0.1:8765/)

若 8765 已被其他本機服務使用，可用 `NCU_PLANNER_PORT=8768 python3 syllabus_extracting/web.py`，再開啟 [8768 的 PWA](http://127.0.0.1:8768/planner/)。

查詢中央大學公開課程可直接使用。首次擷取未快取的課綱需要安裝 `groq`（`python3 -m pip install groq`），並在啟動後端的終端設定 `GROQ_API_KEY`。SQLite 預設位於 `syllabus_extracting/data/course_scheduler.sqlite3`，測試可用 `NCU_SYLLABUS_DB` 指定另一個路徑。

只預覽示範前端時，可執行：

```bash
python3 -m http.server 4173 --directory frontend/dist
```

瀏覽器開啟 <http://localhost:4173>。

## 線上原型

<https://ncu-ai-study-planner-prototype.jiluen-jang.chatgpt.site>
