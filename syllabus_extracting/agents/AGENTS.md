# 專案 agent 須知

先讀 `syllabus_extracting/agents/README.md`、`syllabus_extracting/README.md`，及 `doc_template/1_syllabus_analysis_v2.jsonc`。目前資料均為 schema 2.0，以 `syllabus_extracting/storage.py` 存取 SQLite。舊 JSON 不讀取、不匯入、不刪除，也不做 1.5 相容或雙寫。

CLI 使用 `syllabus_extracting/extract.py`；個人課程覆核網頁使用 `web.py`、`review.html`。重新擷取只更新共用分析，須由使用者確認重新覆核後才更新自己的課程。新增課程與該課學習狀態須一起成功儲存。

課程識別、來源 hash、節次時間由程式處理；Groq 整理教材、評分、評量及逐週主題。明寫的週次為 `confirmed`，推估的週次為 `estimated`。不要編造日期、教材章節、評分比例或評量。

週次的明載判斷只看授課內容與進度欄，評量欄提到考試週不能讓該週變成 `confirmed`。無教材章節清單時清空模型推測的章節引用。Groq HTTP 429 會按建議等待後重試；HTTP 413 表示單次請求太大，不能靠等待解決。

修改後執行 `python -m unittest discover -s syllabus_extracting -p 'test_*.py' -v`。測試是離線模擬，不能取代 NCU 與 Groq 的實際驗證。不要把 API key 寫入程式或提交；提交前檢查舊 JSON、`__pycache__` 等產物。
