# MoffMusic 授權與原始碼

MoffMusic 自行撰寫的原始碼與文件依 [MIT](LICENSE) 授權，© 2026 LangYa466。這並不會改變相依套件的授權。

發行的整合程式包含 AMLL，整體依 [GNU Affero General Public License v3.0 only](licenses/AGPL-3.0.txt) 提供。收件人可依該授權修改及再散布整合程式。本軟體不提供任何擔保。若修改後透過網路提供互動服務，請遵守 AGPL §13 的原始碼提供條件。

每個正式版本的 [GitHub Release](https://github.com/LangYa466/MoffMusic/releases) 附有對應原始碼封存檔，含應用程式、建置腳本、鎖定檔和相同版本的 AMLL 上游原始碼。可依 README 的建置步驟重建。GitHub 自動產生的 Source code ZIP 僅含本專案，不等同完整的 `source` 附件。

| 元件 | 版本或來源 | 授權 |
| --- | --- | --- |
| AMLL Core、React、Lyric、TTML | [Core / React 0.7.2、Lyric 1.1.0、TTML 1.0.1 原始碼](https://github.com/amll-dev/applemusic-like-lyrics/tree/ccca63ceb057cb02afa13adb9fdb7b5b673080d8) | AGPL-3.0-only |
| QQ Music API | [yakult-green-tea/qq-music-api](https://github.com/yakult-green-tea/qq-music-api) | MIT；作者另於 README 註明僅供學習、不可商用，使用前請確認適用條件 |
| OpenCC WASM 與字典 | [OpenCC](https://github.com/BYVoid/OpenCC)、[opencc-wasm](https://www.npmjs.com/package/opencc-wasm) | Apache-2.0 |
| Electron | [electron/electron](https://github.com/electron/electron) | MIT，Chromium 另有第三方聲明 |
| Android 內嵌 Node.js | [digidem/nodejs-mobile 24.24.0-0](https://github.com/digidem/nodejs-mobile/releases/tag/v24.24.0-0) | MIT，APK 內的 `assets/licenses/node-LICENSE` 含相依元件聲明 |
| AndroidX Activity | [AndroidX](https://developer.android.com/jetpack/androidx/releases/activity) | Apache-2.0 |
| MPRIS | [@jellybrick/mpris-service](https://www.npmjs.com/package/@jellybrick/mpris-service) | MIT |
| Lucide | [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | ISC，部分圖示採 MIT |
| QR Code Generator | [qrcode-generator](https://www.npmjs.com/package/qrcode-generator) | MIT |

[AMLL TTML 歌詞庫](https://github.com/amll-dev/amll-ttml-db) 的投稿者原創部分採 CC0 1.0，外來內容依原提供者授權。程式透過官方 API、AMLL Hub 或原始檔查詢，安裝包不附歌詞庫。

其他相依套件的確切版本與來源見 `package-lock.json`。桌面安裝包的 `resources/licenses` 另附相依套件授權文字。歌曲、封面、歌詞與第三方商標屬其各自權利人，不在本專案授權範圍內。本專案與 Apple、騰訊、QQ 音樂及網易雲音樂無隸屬或合作關係。
