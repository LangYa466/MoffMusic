# MoffMusic

[下載桌面版](https://github.com/LangYa466/MoffMusic/releases/latest) · [版本記錄](https://github.com/LangYa466/MoffMusic/releases) · [回報問題](https://github.com/LangYa466/MoffMusic/issues)

支援 Linux 與 Windows x64 的桌面音樂播放器。可以播放本機音樂、載入 LRC 歌詞，也能連接 QQ 音樂。桌面版自帶執行環境、音樂服務與 OpenCC 字典，不必另外架設網站、安裝 Node.js 或設定 API 金鑰。

**非官方客戶端**，與 Apple、騰訊或 QQ 音樂沒有隸屬關係。線上內容、音質、會員及地區限制由 QQ 音樂決定。請遵守平台條款及著作權，僅限個人學習使用。

## 安裝

從 [Releases](https://github.com/LangYa466/MoffMusic/releases) 下載符合系統的單一安裝檔，以及同版 `SHA256SUMS`。目前只發行 x86-64，不提供 ARM、macOS 或 Chrome 擴充套件。

| 系統 | 檔案 | 安裝方式 |
| --- | --- | --- |
| Fedora | `*-linux-x86_64.rpm` | `sudo dnf install ./MoffMusic-*-linux-x86_64.rpm` |
| Debian、Ubuntu | `*-linux-amd64.deb` | `sudo apt install ./MoffMusic-*-linux-amd64.deb` |
| 其他 Linux 桌面 | `*-linux-x64.AppImage` | 加執行權限後直接開啟 |
| Windows x64 | `*-windows-x64-setup.exe` | 雙擊執行，選擇安裝目錄 |

以下命令假設下載目錄只放了一個版本。Linux 可執行 `sha256sum --check --ignore-missing SHA256SUMS`，確認下載的檔案顯示 `OK`。Windows 在 PowerShell 執行 `Get-FileHash .\MoffMusic-*-windows-x64-setup.exe -Algorithm SHA256`，與 `SHA256SUMS` 比對。安裝程式目前未做程式碼簽章；若無法確認下載來源，請勿執行。

### Linux

安裝 RPM 或 DEB 後從應用程式選單搜尋 MoffMusic，或使用一般帳號執行 `moffmusic`。請勿使用 root 或關閉 Chromium 沙箱來啟動播放器。建議使用仍受支援的 Linux 桌面版本，並安裝中文字型。

```sh
chmod +x ./MoffMusic-*-linux-x64.AppImage
./MoffMusic-*-linux-x64.AppImage
```

AppImage 需要 FUSE 2。若系統沒有 `libfuse.so.2`，Fedora 安裝 `fuse-libs`，Debian 或 Ubuntu 依版本安裝 `libfuse2` 或 `libfuse2t64`。也可使用 `--appimage-extract` 解開，從 `squashfs-root/AppRun` 啟動。若發行版限制未授權的使用者命名空間，優先使用原生套件。

更新前關閉程式，安裝新版套件或替換 AppImage。移除使用 `sudo dnf remove moffmusic`、`sudo apt remove moffmusic`，或刪除 AppImage。Windows 透過「設定 → 應用程式」解除安裝。移除程式不等同刪除個人設定。

## 第一次播放

1. 選擇 🇹🇼 繁體中文（臺灣）或 🇨🇳 简体中文。可從「設定 → 外觀 → 新手引導」重新開啟教學。
2. **本機**：選擇「本機音樂 → 開啟音樂檔」，可同時選取多個音檔與同名歌詞，例如 `海.wav` 和 `海.lrc`。實際格式支援取決於 Electron 解碼器。本機曲目只在本次開啟期間保留，清空列表不會刪除原檔。
3. **線上**：選擇「登入 QQ 音樂」，用所選通道的手機 App 掃碼確認。可使用 QQ 音樂、QQ 或微信。無須提供密碼或自行貼上 Cookie。
4. 點曲目封面或專輯曲序播放；點曲名看歌曲介紹。播放列的曲名可打開全螢幕歌詞或窄版「播放中」畫面。

## 功能

- 首頁：每日推薦、猜你喜歡、專屬雷達、今日歌單。部分內容須登入。
- 搜尋：歌曲、專輯、歌手、歌單。可進入歌手作品、專輯曲序和歌曲資料，並在長列表篩選曲目。
- 資料庫：個人及收藏歌單、我喜歡、本機音樂。星號會實際變更登入帳號的喜歡狀態。
- 佇列：下一首播放、加入列表、上下移動、移除與清空；隨機和重複播放可分開控制。
- 歌詞：AMLL 同步逐行顯示、翻譯、點行跳轉、右側欄與全螢幕。提供字體大小、對齊位置、時間差和背景設定。沒有時間戳時顯示純文字。
- 音效：八段等化器、原音及七種調音預設、自訂曲線、前級增益和左右平衡。支援調速、保持音高、睡眠計時及線上音質選擇。
- 外觀：系統、淺色、深色；緊湊列表、減少動態效果。使用本機 OpenCC `s2twp`／`tw2sp` 字典轉換介面與內容，保留原始搜尋輸入與音檔。

不提供官方「一起聽」房間、會員解鎖、受保護音檔下載或離線快取線上歌曲。

## 快捷鍵

| 按鍵 | 功能 |
| --- | --- |
| `Ctrl + K` | 搜尋 |
| `Ctrl + ,` | 設定 |
| 空白鍵 | 播放或暫停 |
| `←` / `→` | 倒轉或快轉 5 秒 |
| `Ctrl + ←` / `Ctrl + →` | 上一首或下一首 |
| `Esc` | 關閉面板或對話框 |

輸入欄位和對話框會優先處理鍵盤操作。可在「設定 → 播放」停用播放快捷鍵。

## 資料與隱私

- 桌面版在 `127.0.0.1` 啟動內嵌服務，首次使用系統分配的埠，之後重用相同埠以保留瀏覽器儲存空間。服務與視窗一同結束，不對區域網路開放。桌面視窗使用隔離的 Chromium 環境，未開放 Node.js 給網頁。
- 設定、加密登入所需的本機金鑰及瀏覽器資料存於 Electron 使用者資料目錄，預設為 Linux `~/.config/MoffMusic/`、Windows `%APPDATA%\MoffMusic\`。請勿分享或上傳這些檔案。開發用伺服器另用 `.auth-state/`。
- 登入由平台授權並可能到期，程式在使用中嘗試續期。登出會清除本機登入狀態。無法保證永久登入。若使用共用電腦，離開前請登出。
- 本機音樂不會上傳；首頁、搜尋、封面與線上播放會連線至 QQ 音樂及其媒體服務。完全離線時仍能開啟本機音樂、歌詞與等化器，但線上區塊無法載入。
- 回報問題請附系統、版本、操作與錯誤文字，不要提供 QR Code、Cookie、簽名播放網址、帳號識別碼或私密歌單內容。

## 從原始碼執行

使用 Node.js 24 LTS、npm、Git。桌面開發需有圖形環境；Linux 另需 GTK 3、NSS、ALSA、GBM、X11 等 Electron 執行依賴。

```sh
git clone https://github.com/LangYa466/MoffMusic.git
cd MoffMusic
npm ci
npx --no-install install-electron
npm run desktop
```

`npm run dev` 啟動前端熱更新及開發用 API。`npm run build && npm start` 以正式靜態檔與 API 在 `http://127.0.0.1:5173` 提供本機服務，可用 `PORT` 改埠。桌面版不依賴這個開發伺服器。單獨複製 `dist/` 無法提供完整功能。

### 測試

```sh
npm run build
npm test
npm run test:desktop
```

`test:desktop` 使用隔離的臨時設定檔與離屏視窗，不開啟可見視窗。瀏覽器測試需要 Google Chrome，先在另一個終端啟動 `npm start`：

```sh
npm run test:browser
MOFF_LIVE=1 npm run test:browser
```

第一項測試本機播放、佇列、離線狀態、歌詞、音訊處理、主題、語言與引導。第二項另呼叫線上公開 API，可能受地區或上游流量管制影響。一般測試不讀取個人 Chrome 設定檔，不執行實帳收藏寫入。`tests/account.mjs` 是獨立的手動授權測試，僅限使用自己的測試帳號，不在 CI 執行。

### 打包與發布

- Linux x64：`npm run dist:linux`。建置主機需有 `rpm`、`dpkg`、`tar` 等工具。若內建 FPM 回報缺少 `libcrypt.so.1`，Fedora 安裝 `libxcrypt-compat`，Ubuntu 安裝 `libcrypt1`。
- Windows x64：`npm run dist:win`。建議使用 Windows 原生建置環境。第一次建置需下載 Electron 及打包工具。
- 輸出位於 `release/`。`npm run source` 在 Bash 內使用目前 Git HEAD 和固定的 AMLL 上游版本建立對應原始碼封存檔。
- GitHub Actions 的 **Desktop release** 可手動建置測試成品。版本標籤 `vX.Y.Z` 必須符合 `package.json` 版本；推送標籤後，Linux 和 Windows 工作均成功才會發布 GitHub Release 與 SHA-256 校驗檔。

## 疑難排解

| 現象 | 處理方式 |
| --- | --- |
| `401` 或沒有個人歌單 | 確認目前登入狀態與手機上選擇的帳號 |
| `502` 或搜尋遭拒 | 檢查連線，稍後重試；不代表沒有結果 |
| 有曲目但無播放網址 | 改回最佳可用音質，確認帳號、地區及歌曲權限 |
| 本機沒有同步歌詞 | 音檔和 LRC 必須同名且同時選取，並包含時間戳 |
| 啟動顯示 `EADDRINUSE` | 關閉占用該埠的程式，勿讓兩個執行個體共用同一份資料 |

## 授權

MoffMusic 自有程式碼採 [MIT](LICENSE)。包含 [AMLL](https://github.com/amll-dev/applemusic-like-lyrics) 的整合程式遵守 [AGPL-3.0-only](licenses/AGPL-3.0.txt)，並附對應原始碼。另使用 [QQ Music API](https://github.com/yakult-green-tea/qq-music-api)、[OpenCC](https://github.com/BYVoid/OpenCC)、Electron、React 及 Lucide。請參閱 [第三方授權與使用限制](THIRD_PARTY_NOTICES.md)。
