# Windnotes 第二階段：Android 品牌、設定、離線功能與在地化

基準：Android MVP 本機提交 `9cbd25b`；架構與既有驗收條件見 [MVP.md](MVP.md)。本階段交付重點限定為 **Android mobile 與 Windows desktop**，沿用原有編輯器、排版與互動。不再發布或維護獨立 Web 版；但目前 Windows/Electron renderer 仍依賴 `apps/web` 的共享前端程式與 desktop build pipeline，因此在 Windows renderer 完成拆分前，不直接刪除 `apps/web` 原始碼。Web 專用入口、腳本與產品需求逐步退出交付範圍。此階段不重寫同步格式，也不把舊 MVP 尚未完成的跨裝置驗證算成已通過。

## 1. 圖示與名稱

- 顯示名稱統一為 **Windnotes**（不使用 `WindNotes`）。檢查 Android launcher、最近使用的應用程式、分享選單、通知、Widget、啟動畫面、Welcome、各頁標題、設定、更新提示及其他可見文案。優先共用 `app_name` 或在地化字串，避免各處自行寫死。
- Android launcher 圖示使用純白背景（`#FFFFFF`）、純黑前景（`#000000`）。從 `D:\Code\WindPlayer\icons\SVGs\bold\notepad-bold.svg` 複製原始素材及 `icons\LICENSE`，保留 Phosphor Icons 的 MIT 授權聲明；派生資產只在 Windnotes 倉庫產生，不改 WindPlayer。
- 沿用 `apps/mobile/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` 的 adaptive icon 結構及原本 launcher 遮罩，不把新版圓角繪進 adaptive layer。前景置中於安全區、保留 SVG 原始圓角線端與筆記本形狀；舊版 Android 的靜態圖示沿用既有圓角比例，補齊 API 24–25 fallback。Android 主題化圖示則沿用系統著色規則。同步檢查開機畫面亮／暗主題、各密度及發佈宣傳圖是否仍出現舊商標。
- 不全域取代 `Notesnook`：保留上游署名、GPL／第三方授權、來源連結、兼容性識別及格式。Android `applicationId`／namespace `com.streetwriters.notesnook`、已安裝資料、金鑰儲存名稱、同步格式及 JS 註冊名不因顯示名稱改動；套件遷移若有需要另立工作項。更新必須能保留現有筆記和遠端設定。

## 2. 遠端儲存入口與介面

- 所有「Set up encrypted remote sync」及等義入口（Welcome、筆記首頁卡片、使用者面板、Settings → Backup & Restore → Encrypted remote sync）使用同一套遠端儲存畫面 `RemoteVaultSettings`。未連線直接進入「新增遠端伺服器」，已連線進入同一畫面的管理狀態。不得停在 Settings 首頁、打開空白 sheet 或導向 Notesnook 帳號。
- 目前已知偏差：`services/message.tsx` 只開啟 Settings，`components/sheets/user/index.tsx` 另開一個 sheet；`SettingsGroup` 是 Settings 的巢狀路由。建立有型別的單一導航入口，讓 Settings 的既有項目與其他入口直達對應畫面。Welcome 沿用同一設定元件，但保留返回 Welcome、略過並離線開始，以及成功後進入首頁的語義。
- 沿用原版 Settings 的 header、列分組、分隔線、邊距、字級與主／次按鈕，以及 `useThemeColors`、`DefaultAppStyles`、共用 Input／Button／Heading／Paragraph。將新頁面現有的手寫尺寸與顏色收斂為共用樣式；長網址、指紋、小螢幕、大字級、鍵盤和深／淺色模式均應正常。這是對齊既有介面，不重新設計編輯器。
- 保留離線入口、建立／加入分流、FTP 明文警告、SFTP 指紋、二次密碼驗證、QR 配對、手動同步及鎖定狀態。文案明確區分儲存伺服器帳密和 vault 密碼；返回或取消不得清除本機筆記。同步未開啟是正常狀態，不以「未登入」或「尚未加密」描述。

## 3. Settings、支援與更新

專案連結以 `https://github.com/ECeternalcat/Windnotes` 為唯一基址，集中在一處維護；UI 不再拼接舊倉庫路徑。

| 區域 | 變更 |
| --- | --- |
| Community | 整組移除，不保留 Telegram、Mastodon、X 或 Discord 入口。 |
| About | 移除 Roadmap。原「Download on desktop」改為「Windnotes Releases」，連到專案 `/releases`，不暗示本階段已發布桌面版。版本／專案資訊連到倉庫首頁，About 文案標明 Windnotes 衍生自原版 Notesnook。 |
| Help and Support | 「Report an issue」開啟 `/issues`；將舊的 Streetwriters 電郵支援換成 Windnotes 專案支援連結。保留本機 Debug logs；開 issue 時不預填或上傳筆記、伺服器位址、帳密或日誌。 |
| Documentation | 保留 `https://notesnook.com/help/`，描述明確標註「原版 Notesnook 文件，部分功能與 Windnotes 不同」。Windnotes 專用說明由專案首頁或倉庫文件提供。 |
| Legal | 保留授權與上游署名。若現有上游條款或隱私政策仍被呈現成 Windnotes 政策，不得用未撰寫的政策取代；移除誤導入口或明確標註為上游資料。 |

### GitHub Release 檢查

- 手動「Check for updates」和背景提示共用 `apps/mobile/app/utils/github-version.ts` 的 Windnotes 版本來源：`https://api.github.com/repos/ECeternalcat/Windnotes/releases`。盤點 `hooks/use-app-events.tsx`、更新 sheet 及舊 `react-native-check-version` 流程，避免 GitHub／非 GitHub build 給出不一致結果。
- 為 Android 定義正式 tag 格式 `vX.Y.Z-android`，忽略 draft、prerelease、其他平台及無法解析的 tag。以數值版號比較，只提示比已安裝 `versionName` 更新的版本，不只比較字串是否不同。發佈時同步遞增 Android `versionCode`，用同一個正式金鑰簽署。
- 使用 GitHub 回傳的 Release 頁面和實際資產資料，而非猜測上游 APK 檔名。確認 URL 屬於指定 GitHub 倉庫；如有相容 ABI 的 APK 可顯示下載入口，否則只顯示 Release 頁。不加入自動安裝。首批正式包以 `arm64-v8a` 為目標。
- 區分「有更新」「已是最新」「沒有已發布的正式 Android 版本」「無法檢查／GitHub 限流」。離線或錯誤可重試，背景檢查不阻擋首頁，也不送出本機資料。

## 4. Pro 購買提示與本機功能限制

**盤點結論：有實際限制，不只是購買提示。** `apps/mobile/app/services/premium.ts` 讀取原版帳號方案；公開的 `packages/common/src/utils/is-feature-available.ts` 內含集中式限制，沒有帳號時會走 `FREE`。例如免費方案的筆記本和標籤上限各為 50、啟用中的提醒上限為 10。另有 App Lock、編輯器工具、預設筆記本、自訂工具列與附件流程等多處呼叫。`hooks/use-feature-manager.ts` 和 `stores/use-user-store.ts` 還有重設設定／停用功能的路徑。只刪除 Paywall 會留下仍然不能使用的功能。

- **純本機且已有實作：** 為 Windnotes Android 與 Windows desktop 定義明確的本機功能政策，讓筆記本、標籤、本機提醒、自訂工具列等不受原版商業方案限制；沿用可用實作並逐項核對。App Lock 保留裝置驗證邏輯，不能靠移除授權檢查來略過認證。集中覆蓋單項及批量 feature check，同時檢查散落的方案判斷與啟動時的重設。這只是解除開源客戶端既有本機功能的商業限制，不偽造、繞過或替代 Notesnook 雲端／訂閱服務權限。
- **相依服務或技術上限：** 不偽造 Pro 資格、不更改原版服務權限。原版雲端配額、發布、帳號 2FA、交易及只在服務端實作的功能，不當作本機功能解鎖；不適用的入口移除或標示，不補作同等雲端服務。附件保留記憶體、磁碟、協議與遠端伺服器限制，錯誤顯示原因，而非提示購買 Pro。
- **購買 UI：** 移除 Windnotes Android 的 Upgrade plan／Pro 標籤、導購按鈕和本機功能觸發的購買頁；一併審核側欄、使用者面板、設定項、編輯器和後台商店初始化。遇到尚未實作的功能，用正常提示或隱藏它，不給購買選項。
- **難度：** 移除購買 UI 為低至中；集中開放已有本機功能為中，主要成本在逐項核對直接判斷、設定重設和附件路徑；服務端才有的功能為高，排除於本階段。建議先驗證筆記本、標籤、提醒、App Lock 和編輯器自訂，再檢查附件、大檔與其他設定。

## 5. 繁體中文、簡體中文、日語

- 在既有 `@notesnook/intl`／Lingui 加入 `zh-Hant`（繁體中文）、`zh-Hans`（简体中文）、`ja`（日本語）。更新 `packages/intl/src/languages.ts`、`lingui.config.js`、`locale/*.po` 與 Settings 的語言選擇。使用 `packages/intl` 的既有 `build` 流程抽取、編譯和產生 loaders，不手改生成檔；三種語言隨 APK 提供，不需下載。
- 系統自動選擇按「明確文字系統 → 地區 → 預設」配對：`zh-Hant`、`zh-TW`／`zh-HK`／`zh-MO` → 繁體；`zh-Hans`、`zh-CN`／`zh-SG`／無地區的 `zh` → 簡體；`ja`、`ja-JP` → 日語。明確的 script 優先於地區，例如 `zh-Hant-SG` 仍是繁體；手動選擇優先且重啟後持久化，其他未支援語言沿用英語 fallback。
- 首先把 Windnotes 新增的硬編碼文案納入 `packages/intl/src/strings.ts`：Welcome、遠端儲存表單、驗證／警告、QR、同步、更新、支援和專案名稱。可預期的 native／sync 錯誤用穩定的識別碼映射成翻譯，不把含敏感資料的原始錯誤直接顯示。
- 三套語系都需覆蓋常用 Android 流程及上游共用介面：筆記列表、筆記本、搜尋、編輯器工具列、歷史、設定、通知、Widget、分享及錯誤。必要時補 Android 字串資源與 editor webview 的 locale 傳遞；不翻譯使用者筆記、協議名、URL、檔名與密碼。保留插值、ICU 參數和數字／日期格式；繁體、簡體與日語獨立審查，不把繁簡轉換當翻譯。只有非主要流程的遺漏可先回退英文，且須列出缺漏。

## 6. 順序與驗收

1. **品牌與設定：** 完成圖示素材及授權、顯示名稱、設定導航統一、Community／Roadmap 移除、支援與更新來源改接。
2. **本機功能：** 分類並解除現有本機商業限制、移除購買提示；保留技術及安全限制。
3. **在地化：** 收斂字串、製作三套 catalogs；逐一實機確認語系、原版版型和離線啟動。
4. **正式包回歸：** 跑既有 intl build、Mobile TypeScript、Windows desktop build／適用測試與 `git diff --check`；正式簽名 `arm64-v8a` release APK，在 Redmi 9 以保留資料的方式更新安裝，並建立 Windows x64/arm64 desktop 測試包。需要乾淨資料時使用測試裝置／環境，不清除現有手機資料。

交付前確認：

- 白底黑色圖示不被遮罩裁切；啟動和分享選單顯示 Windnotes；原版授權與文件來源仍可找到。
- 每個遠端入口一次點擊就到表單或管理頁，返回正確；離線模式可啟動、可新增和編輯筆記。回歸既有 vault 的連線、同步與鎖定流程；多協議、跨裝置 QR 實測若未完成，仍需明確列出。
- Settings 的專案、Release、issue、原版文件連結皆正確；更新檢查驗證新版、同版、較舊、空清單、無網路／限流等情況。
- 不登入即可建立超過舊上限的本機筆記本／標籤並使用已開放的功能；重啟後不被重設、不出現購買頁，裝置驗證與檔案安全限制照常有效。
- 繁中、簡中、日文可由系統辨識並手動切換；斷網重啟保留選擇。深／淺色、大字級和小螢幕下，重要字串不裁切，設定列與原版風格一致。
