# MoffMusic 發布規則

每次發布新版本或更新 GitHub Release 時，必須依照實際變更親自撰寫繁體中文（臺灣用語）更新日誌。不得只留下 GitHub 自動產生的內容、提交清單或安裝說明。

1. 比對上一個正式版與本次發布的標籤，先說明使用者最有感的改變，再分組列出新功能、使用體驗改善、錯誤修正與相容性變更。略過沒有內容的類別，不宣稱未驗證的效果。
2. 按平台及架構列出實際安裝檔的直接下載連結，保留必要的簽署、公證、校驗及授權說明，附上原始碼與兩版之間的完整變更紀錄連結。
3. 若 GitHub Actions 自動建立 Release，等發布成功後，用 `gh release edit <tag> --notes-file -` 寫入手寫日誌。只推送標籤不算完成發布。
4. 用 `gh release view <tag> --json body,assets,isDraft,isPrerelease` 確認日誌已上線、發布狀態正確，且所有下載連結都對應本版附件，再向使用者回報。

格式參考：[v0.1.5](https://github.com/LangYa466/MoffMusic/releases/tag/v0.1.5)。

Android 須隨桌面版一起發布。使用 `android-release` 環境簽署，禁止發布本機測試版、除錯版或未簽章 APK。不要重新產生或在儲存庫保存簽章金鑰。核對正式 APK 的版本、簽署憑證、安裝啟動與 `SHA256SUMS`，在更新日誌列出 APK 直接下載連結。

## 每版重新擷取 README 畫面

1. 每次發布前，從該版最後的程式碼重新建置 Electron 與 Android APK。使用乾淨測試設定檔及專用 Android 模擬器，執行 `ANDROID_SERIAL=emulator-5554 npm run screenshots`（請換成實際序號）。不得沿用舊圖、用桌面縮圖代替手機，或以靜態稿冒充執行畫面。
2. 逐張檢查 `media/` 中的電腦與手機畫面：引導、首頁、搜尋、收藏、播放與歌詞、播放列表、音效和一起聽。新增或改版的主要介面也要拍。只放靜態 WebP／PNG，不用 GIF。測試曲目和模擬房間須在 README 標註，不得包含私人帳戶、登入 QR Code 或有效邀請。
3. 以 README 實際顯示尺寸檢查雙端排版、清晰度、裁切及圖檔連結。若發現問題，修正後重拍受影響畫面。截圖與 README 一起提交後才可打版本標籤；任一端未完成須明確回報，不能把舊圖當成本版新圖。
