# MoffMusic 發布規則

每次發布新版本或更新 GitHub Release 時，必須依照實際變更親自撰寫繁體中文（臺灣用語）更新日誌。不得只留下 GitHub 自動產生的內容、提交清單或安裝說明。

1. 比對上一個正式版與本次發布的標籤，先說明使用者最有感的改變，再分組列出新功能、使用體驗改善、錯誤修正與相容性變更。略過沒有內容的類別，不宣稱未驗證的效果。
2. 按平台及架構列出實際安裝檔的直接下載連結，保留必要的簽署、公證、校驗及授權說明，附上原始碼與兩版之間的完整變更紀錄連結。
3. 若 GitHub Actions 自動建立 Release，等發布成功後，用 `gh release edit <tag> --notes-file -` 寫入手寫日誌。只推送標籤不算完成發布。
4. 用 `gh release view <tag> --json body,assets,isDraft,isPrerelease` 確認日誌已上線、發布狀態正確，且所有下載連結都對應本版附件，再向使用者回報。

格式參考：[v0.1.5](https://github.com/LangYa466/MoffMusic/releases/tag/v0.1.5)。
