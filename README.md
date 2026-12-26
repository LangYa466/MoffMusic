# MoffMusic

## 交給 AI Agent 安裝

複製下面這段給你的 Agent：

```text
請幫我安裝 https://github.com/LangYa466/MoffMusic 的最新正式版。
偵測我的作業系統與處理器架構，從 GitHub Releases 下載對應的安裝檔，
用同版 SHA256SUMS 核對後再安裝。需要管理員權限時先詢問我。
若平台不支援或校驗失敗，請停止。完成後告訴我版本與啟動方式。
```

[手動下載最新版](https://github.com/LangYa466/MoffMusic/releases/latest) · [回報問題](https://github.com/LangYa466/MoffMusic/issues)

## 功能

MoffMusic 是支援本機音樂、QQ 音樂和網易雲音樂的非官方桌面播放器。

![MoffMusic 深色首頁、浮動播放列與右側同步歌詞](media/home.webp)

- 搜尋歌曲、專輯、歌手和歌單。搜尋與電台預設合併兩個平台，也能只選其中一個。最近搜尋保存在本機，可逐筆移除或清空。
- 網易雲音樂未提供當天的每日歌曲時，會標明改用的個人推薦歌單。按「更新推薦」可重新查詢，點歌單名稱可看完整曲目。
- 點歌曲旁的紅心，選「資料庫（我喜歡）」可保存在這台裝置。選平台則可加入該帳號的紅心歌單或自建歌單。跨平台時請先搜尋並確認對應版本。
- 一起聽需要登入 QQ 音樂。建房時，播放列表中的網易雲歌曲會自動配對 QQ 音樂版本，略過本機歌曲和無法確認版本的歌曲。房間最多容納 1,000 首。
- 在房間內按「全部播放」或「隨機播放」，確認後才會取代房間歌單。單點歌曲只會點播該首，不會取代整份歌單。
- 側欄與全螢幕支援逐字歌詞、翻譯、音譯、對唱、和聲與點行跳轉。繁簡轉換保留原用詞。
- 八段等化器、變速播放、睡眠計時。
- 系統媒體控制：Windows SMTC、Linux MPRIS、macOS「播放中」。
- 🇹🇼 臺灣繁中與 🇨🇳 簡中即時切換，支援深淺色主題。

### 歌詞來源

QQ 音樂與網易雲音樂的原詞一到就能顯示，不必等 [AMLL TTML 歌詞庫](https://github.com/amll-dev/amll-ttml-db) 查完。自動選詞會按來源比對 QQ 歌曲 MID 或網易雲歌曲 ID。找不到時，再用 ISRC 或歌名與歌手搜尋，核對原詞時間軸。找到相符的逐字版本才切換，否則保留原詞。

按上方的放大鏡可改選版本或切回原詞。手選版本在本次使用期間保留，登出或關閉程式後重設。只有逐行時間的歌詞會逐行顯示。

在「設定 → 歌詞」開啟「僅使用原平臺歌詞」，即可停用第三方歌詞查詢。本機音檔可一起選取同名的 TTML、QRC、YRC、LYS、ESLRC、SPL 或 LRC 文字檔，優先使用 TTML，再回到內嵌歌詞。音檔和歌詞檔不會上傳；本機歌曲只有在手動搜尋時才會送出輸入的關鍵字。

## 功能演示

![切換繁簡中文、播放本機音樂、展開歌詞、點行跳轉並調整等化器](media/demo.gif)

## 支援平台

| 平台 | 安裝檔 |
| --- | --- |
| macOS（Apple Silicon / Intel） | `*-mac-arm64.dmg` / `*-mac-x64.dmg` |
| Windows x64 | `.exe` |
| Fedora x64 | `.rpm` |
| Debian / Ubuntu x64 | `.deb` |
| 其他 Linux x64 | `.AppImage` |

請從本專案 Releases 下載並核對 `SHA256SUMS`。macOS 版使用臨時簽章，未經 Apple 公證；打開 DMG 後拖到「應用程式」。關閉視窗會保留播放，按 `⌘Q` 才會結束。Windows 安裝檔未簽章。

桌面版使用作業系統的安全儲存機制，分開加密保存兩個平台的登入資料。點側欄的帳號即可更新資料或單獨登出。QQ 音樂會在授權即將到期時嘗試續期，過期或失效後可能需要重新掃碼。網頁開發版的網易雲登入只保留到本機伺服器停止。

Linux 需有可用且已解鎖的 KWallet 或 Secret Service（如 GNOME Keyring）。無法安全儲存時會顯示提示，新登入只在本次執行有效。可解鎖金鑰圈後按「再試一次」。線上功能受帳號、地區與內容授權限制。

**更新**：啟動時及每六小時檢查正式版，有新版才提醒。AppImage 和 Windows 安裝版可自動下載，正常退出後套用。RPM、DEB 和 macOS 會提供下載連結。可到「設定 → 外觀」手動檢查。AppImage 建議命名為 `MoffMusic.AppImage`，避免更新後捷徑失效。

## 開發

使用 Node.js 24，依序執行 `npm ci`、`npx --no-install install-electron`、`npm run desktop`。

## 授權

自有程式碼採 [MIT](LICENSE)。含 AMLL 的整合版本採 [AGPL-3.0-only](licenses/AGPL-3.0.txt)。詳見[第三方授權](THIRD_PARTY_NOTICES.md)。

## 致謝 · Thanks

特別感謝 [amtoaer/Lyrune](https://github.com/amtoaer/lyrune) 分享 QQ 音樂客戶端的實作，讓我們能參考[登入保存與續期](https://github.com/amtoaer/lyrune/blob/3de187db3af3381783b1eeb5b80eb002909b5fcc/crates/lyrune-api/src/account.rs)，並對照[分類搜尋](https://github.com/amtoaer/lyrune/blob/3de187db3af3381783b1eeb5b80eb002909b5fcc/crates/lyrune-api/src/client/search.rs)、收藏、歌單分頁、歌手與專輯的請求格式。

網易雲音樂的推薦、歌單與歌詞參考 [SPlayer-Next](https://github.com/SPlayer-Dev/SPlayer-Next/tree/4f6dab8e760eed52d4f449e492d5aea8b85c2995/electron/main/apis/netease/modules)，QQ 音樂的個人主頁與會員資料亦對照 [QQMusicApi](https://github.com/L-1124/QQMusicApi/blob/06692aa1e68e0b5c3fadab75b04fab2b42a84314/qqmusic_api/modules/user.py)。

- [QQ Music API](https://github.com/yakult-green-tea/qq-music-api) — QQ 音樂登入、曲庫與播放服務。
- [AMLL](https://github.com/amll-dev/applemusic-like-lyrics) — 歌詞解析、逐字渲染與動態封面背景。
- [AMLL TTML API](https://github.com/amll-dev/amll-ttml-api)、[AMLL Hub](https://github.com/amll-dev/amll-hub) 與 [TTML Tool](https://github.com/amll-dev/amll-ttml-tool) — 歌詞查詢、鏡像與製作工具。
- [OpenCC](https://github.com/BYVoid/OpenCC) 與 [opencc-wasm](https://github.com/frankslin/OpenCC/tree/opencc-wasm-develop/wasm-lib) — 本機繁簡轉換。
- [Electron](https://github.com/electron/electron)、[electron-builder](https://github.com/electron-userland/electron-builder) 與 [mpris-service](https://github.com/JellyBrick/mpris-service) — 桌面整合、發行與 Linux 媒體控制。
