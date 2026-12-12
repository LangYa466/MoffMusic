# MoffMusic

## 交給 AI Agent 安裝

複製下面這段給你的 Agent：

```text
請幫我安裝 https://github.com/LangYa466/MoffMusic 的最新正式版。
偵測我的作業系統與架構，從 GitHub Releases 下載適用的 x64 安裝檔，
用同版 SHA256SUMS 核對後再安裝。需要管理員權限時先詢問我。
若平台不支援或校驗失敗，請停止。完成後告訴我版本與啟動方式。
```

[手動下載最新版](https://github.com/LangYa466/MoffMusic/releases/latest) · [回報問題](https://github.com/LangYa466/MoffMusic/issues)

## 功能

MoffMusic 是支援本機音樂與 QQ 音樂的非官方桌面播放器。

![MoffMusic 深色首頁：每日推薦、猜你喜歡、專屬雷達與今日歌單](media/home.webp)

- 搜尋歌曲、專輯與歌手，瀏覽個人歌單和每日推薦。
- 同步歌詞、翻譯、點行跳轉與全螢幕播放。
- 八段等化器、變速播放、睡眠計時。
- 🇹🇼 臺灣繁中與 🇨🇳 簡中即時切換，支援深淺色主題。

## 功能演示

![播放本機音樂，展開同步歌詞，點選歌詞跳轉，再切換到清晰人聲音效](media/demo.gif)

## 支援平台

| 平台（x64） | 安裝檔 |
| --- | --- |
| Windows | `.exe` |
| Fedora | `.rpm` |
| Debian / Ubuntu | `.deb` |
| 其他 Linux | `.AppImage` |

線上功能受 QQ 音樂帳號、地區與內容授權限制。安裝檔未簽章，請從本專案的 Releases 下載。

**更新**：從 v0.1.1 起，AppImage 和 Windows 安裝版會在啟動後及每六小時檢查正式版，下載並核對 SHA-512，正常退出後套用。可在「設定 → 外觀」關閉自動下載或手動檢查。AppImage 請放在可寫入的目錄並命名為 `MoffMusic.AppImage`，避免更新後捷徑失效。RPM／DEB 請用系統套件管理員安裝新版。

## 開發

使用 Node.js 24，依序執行 `npm ci`、`npx --no-install install-electron`、`npm run desktop`。

## 授權

自有程式碼採 [MIT](LICENSE)。含 AMLL 的整合版本採 [AGPL-3.0-only](licenses/AGPL-3.0.txt)。詳見[第三方授權](THIRD_PARTY_NOTICES.md)。
