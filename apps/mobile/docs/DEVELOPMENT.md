# 開發規範

## 環境與日常流程

Node.js 版本固定於 repository 根目錄 `.node-version`，pnpm 版本由根目錄 `package.json.packageManager` 決定。從 `travel-budget` 根目錄安裝所有 workspace 的依賴，提交唯一的 `pnpm-lock.yaml`；CI 使用 `pnpm install --frozen-lockfile`。

```bash
pnpm install
pnpm dev:mobile
pnpm --filter travel-budget-mobile check
pnpm --filter travel-budget-mobile test
pnpm --filter travel-budget-mobile export:check
pnpm contracts:check
```

根目錄 `pnpm mobile:ios`、`mobile:android`、`mobile:web` 啟動各平台預覽；`pnpm dev` 或 `pnpm dev:web` 啟動 Next.js Web 與後端。這些流程需各自的終端機。

進入 `apps/mobile` 後，原有 `pnpm dev`、`ios`、`android`、`web`、`check`、`test`、`export:check` 仍可使用。App 內的 `pnpm format` 格式化程式與文件；`pnpm check` 執行 TypeScript、ESLint 與格式檢查。`export:check` 產出 App 的 `dist/`，只驗證各平台 JS／資源打包，不是 IPA／APK。

Mobile 文件也受 App 的 Prettier 規則檢查。根目錄 `.prettierignore` 排除 `apps/`，因此從根目錄直接指定 App 文件不代表已檢查；請使用 `pnpm --filter travel-budget-mobile exec prettier --write docs/ROADMAP.md`，再執行 `pnpm --filter travel-budget-mobile format:check`。

新增 Native／Expo 套件時，從 `apps/mobile` 使用 `pnpm exec expo install <package>`，再執行 `pnpm exec expo install --check`。CI 的相容性檢查若列出同 SDK 的 patch 差異，使用 Expo CLI 對齊列出的套件並更新根 lockfile，再核對 root frozen install、check／測試與三平台匯出；不略過相容性檢查或跨 SDK 升級。`expo-sqlite` 的 config plugin 只設定 FTS／SQLCipher 等選填建置屬性，預設用法不必加入 `app.config.ts`；它的 Web 版需要額外的 wasm 打包設定，所以資料庫入口以 `.web.ts` 檔案在 Web 預覽中換成不引入它的版本。一般純 JS 套件從根目錄用 `pnpm --filter travel-budget-mobile add <package>`；不要為了跟網站相同而強改 React 版本。

Expo 的建議版本清單會隨同 SDK patch 更新，交付時須重新執行相容性檢查，不能沿用先前通過紀錄。pnpm 若為這批新發布版本產生 `minimumReleaseAgeExclude`，核對並保留根 workspace 內的確切套件／版本例外，讓 frozen install 可重現；同套件多個版本合併成單筆精確 `版本 || 版本`，避免 pnpm 只採用第一筆同名規則；不擴成套件通配或全域停用發布等待期。

### SDK 58 的間接相依修補

上游的版本範圍尚未涵蓋以下安全修補。根目錄 `pnpm-workspace.yaml` 只針對指定版本的父套件覆寫，不改 Expo SDK、React Native 或其他消費者的相依版本。

- `@expo/fingerprint@0.22.0` 的建置工具使用 [minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4)。指定 11.0.23 後，49 個規則在 4,518 條路徑上的比對結果一致，iOS／Android 專案指紋和輸入清單也一致。
- `react-native-svg@15.16.0` 的 CSS 處理改用 [css-select 7.0.0](https://github.com/fb55/css-select/releases/tag/v7.0.0)，由它帶入 [css-what 8.1.0](https://github.com/advisories/GHSA-4x64-245j-54h4) 和 [domutils 4.1.2](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)。已比對 192 個 CSS 案例，在 iOS、Android Expo Go 與瀏覽器驗證 `SvgCss` 和 `SvgXml`。產品的[地圖明信片](../src/features/travelMap/PostcardViewer.tsx) 僅用 `SvgXml` 顯示內部產生的 SVG。

升級父套件時，先移除對應覆寫，用 `pnpm -r why minimatch css-select css-what domutils` 和 `pnpm audit` 確認解析結果，再重驗 Expo 指紋、三平台匯出與 SVG 顯示。

共用契約透過 `@travel-budget/contracts` 引用，領域模組位於 `packages/contracts/src/` 並由 `packages/contracts/src/index.ts` 統一匯出。更動 schema 後從根目錄執行 `pnpm contracts:generate` 更新 `packages/contracts/openapi.json`，並以 `pnpm contracts:check` 檢查產物同步。

## 沿用現有專案的規則

遵循 repository 根目錄與 `apps/mobile/AGENTS.md` 的規則；手機保留自己的 formatter 設定，Web 專屬規則由手機平台對應實作。

| 規則                  | 手機專案做法                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| 版本單一來源          | 只改 `apps/mobile/package.json.version`；Expo config 動態讀取                                               |
| commit 前評估行為變更 | 修正／小改善用 patch，向下相容功能用 minor；major 需明確要求                                                |
| 非行為變更通常不升版  | 文件、測試、格式、CI、依賴維護、保持行為的重構                                                              |
| 多個 WIP commit       | 最終交付 commit 升版一次；在 `apps/mobile` 使用 `pnpm version patch` 或 `minor` 搭配 `--no-git-tag-version` |
| 未要求 commit         | 不建立 commit，也不因編輯而升版；升版不等於可 push／tag／發布                                               |
| TypeScript strict     | 保持開啟；未知 HTTP 回應需 runtime 驗證，不能只用型別斷言                                                   |
| 格式                  | 沿用單引號、分號、兩格縮排、100 字寬、LF                                                                    |
| 四語系                | 所有使用者文字補齊 `zh`、`zh-CN`、`en`、`jp`；Native `ja` 映射 `jp`                                         |
| UI 色彩               | 使用語意 token；Native styles 不套用 Web Tailwind palette 規則                                              |
| 金額／日期            | 旅程固定基準（歷史缺值 TWD）、到分精度、最大餘數分配與穩定順序；date-only 不任意轉 UTC                      |
| 公開／會員邊界        | 私人預算、收據、成員筆記不外洩；公開相片不含位置／EXIF／內部 key                                            |
| AI                    | 只產生可編輯草稿；確認後呼叫正式寫入 API                                                                    |

手機與 Web 獨立發布，分別以 `apps/mobile/package.json.version` 與 `apps/web/package.json.version` 為產品版本來源。根目錄 private package 只協調 workspace，沒有產品版本。原生 `buildNumber`／`versionCode` 是商店遞增計數，未設定前不自行發明正式值。整併決策見 [ADR](../../../docs/decisions/0001-monorepo.md)。

## 實作要求

- 路由保持薄層，畫面／hooks 依 feature 組織。路由跳轉使用 Expo Router 型別；不要複製網站 route builder。
- 後端才是授權與寫入權威，前端控制按鈕不能取代 API 檢查。
- 新功能包含 loading、empty、error、重試與鍵盤操作；尊重 SafeArea、字體縮放、深淺色與輔助閱讀。
- 文字輸入欄一律用 `TextField`：它在 Android 固定 `lineHeight`。Android 以預設字型決定欄位高度，卻用 App 語系的字型排版；中日文字型的行高較高時，React Native 會把欄位當成可自行捲動，從欄位上起手的拖曳就不再捲動頁面（英文不會出現）。原生流程 `entry-create` 以「從輸入框起手向上拖曳」的斷言守住，並在四語各跑一次。
- 現有訊息表適合骨架短字串；新增複數／插值前採用支援 ICU 的方案，不以字串拼接取代翻譯。
- `EXPO_PUBLIC_*` 會進 bundle；不放資料庫連線、JWT 簽章密鑰、AI／R2 key 或商店私鑰。環境檔與簽章檔由 gitignore 排除。
- Query cache、普通偏好設定與 log 不保存 token；log 不輸出完整個資／憑證／敏感 payload。
- API 文件把提案與已實作清楚分開。每次更動都同步現況文件與相關路線。

## 測試與 CI

目前使用 Vitest 測試 HTTP／登入生命週期，故障代理另以 Node HTTP 測試確認斷線／逾時不送出寫入、恢復後正常轉送，以及一次性「丟回應」模式（目標寫入已在後端提交、客戶端收不到回應，其他請求與之後的同一寫入不受影響），包含在 `pnpm test`。手機 CI 執行型別、lint、格式、測試、Expo 相容性與三平台 bundle 檢查，不需要後端密鑰。共用契約檢查驗證 OpenAPI 與 schema 同步。API／權限、裝置 session 與 DB transaction 測試留在 `apps/web`，不使用正式帳號或資料庫。

測試涵蓋 HTTP／登入世代、Query／撤權／晚到回應，真 SQLite 檔案重開、schema 升級、草稿／pending／佇列原子交接與故障恢復；共用後端用隔離 replica set／真 HTTP 核對 UUID、receipt、逐分金額及單次副作用。畫面回呼使用原生 mocks，不算鍵盤、閱讀器或裝置證據。工具、可重跑命令與剩餘驗收見 [LOCAL_ACCEPTANCE](LOCAL_ACCEPTANCE.md)，已完成工程數據只維護在 [archive](archive/README.md)。

手機測試不可依賴正式帳號或資料庫；模擬資料需明確標示。發布前，iOS 與 Android 都要實測登入、弱網、前後景、重啟、文字縮放及權限拒絕。

## 原生建置與發布

Expo Go 需與 `apps/mobile/package.json` 所用 SDK 相容。從根目錄執行 `pnpm --filter travel-budget-mobile exec expo install --check` 檢查相依套件。自建原生包自動連結本機 `modules/travel-companion`。PDF 以 PDFKit 或 PdfRenderer 在裝置上逐頁繪製，需重建原生包。Expo Go 不載入此模組。

專案未綁定 EAS、正式識別碼或簽章。在本機提供 `TRAVEL_BUDGET_IOS_BUNDLE_ID` 與／或 `TRAVEL_BUDGET_ANDROID_PACKAGE`，指定獨立的測試識別碼與隔離的 API、Web 環境。從 `apps/mobile` 使用 `pnpm exec expo run:ios` 或 `pnpm exec expo run:android`。App 內的 `pnpm ios`／`android`、根目錄的 `mobile:ios`／`mobile:android` 都只啟動預覽，不會完成原生編譯。

[裝置今日提醒](../../../docs/design/README.md#裝置今日提醒)需要重建原生包。iOS 識別碼提供後，[設定插件](../modules/travel-companion/app.plugin.js)在 prebuild 加入 `<bundleIdentifier>.TravelDay` 擴充，App 與擴充共用 `group.<bundleIdentifier>.travelday`。裝置安裝前兩個 target 都要有對應的簽章和 App Group 權限。Android 由本機模組合併 AppWidget、重新啟動與通知權限，採[一般鬧鐘](https://developer.android.com/develop/background-work/services/alarms/schedule)，未要求精準鬧鐘。Expo Go 和瀏覽器匯出不提供此入口。

採 Expo CNG 管理 native 專案；`ios/`、`android/` 由設定與 config plugins 生成，除非另立決策改為維護原生工程。正式 build／submit、推播帳戶、商店與 OTA 發布是後續工作，不包含在初始化中。OTA 更新不得包含不相容的 native 變更。

官方參考：[development builds](https://docs.expo.dev/develop/development-builds/introduction/)、[本機編譯](https://docs.expo.dev/guides/local-app-development/)、[環境變數](https://docs.expo.dev/guides/environment-variables/)、[runtime versions](https://docs.expo.dev/eas-update/runtime-versions/)。

原生交付重新排期時，依下列條件逐項核對：

- 開發包與正式包使用各自的識別碼、資料容器及 API／Web 網域；檢查實際 bundle 的目的位址。用隔離後端驗證登入、SecureStore 恢復、SQLite 草稿冷啟動、換帳號與單次入帳。
- 帳號恢復須驗外部測試信箱、合法使用者可恢復及配額隔離。帳號刪除須有 App 與 Web 入口，處理唯一管理員、共享結算與結果不明的寫入；本人重新驗證後可查詢結果，離線裝置重新連線時清理該帳號資料。
- 對外試用前驗無 Metro 冷啟動、同識別碼舊包升級、JWT 到期、斷網重送及 Web／App 帳務一致，核對隱私、支援與資料刪除入口。iPhone／Android 真機跑完整記帳與還款，涵蓋四語、大字級及閱讀器；保留平板支援時也驗 iPad。

## 基本登入與旅行冒煙驗收

優先使用 [本機驗收流程](LOCAL_ACCEPTANCE.md) 的 `test:mobile-api`／`dev:mobile-api`，自動建立隔離 MongoDB 與測試帳號。以下步驟適用於另有既定測試後端的情況。

1. 在 `apps/web` 設定獨立測試資料庫的環境，從 repository 根目錄啟動 `pnpm dev:web`。不要將正式密鑰複製到手機。session TTL migration 由後端環境負責，此次開發不自動執行遠端 migration。
2. 從根目錄執行 `cp apps/mobile/.env.example apps/mobile/.env.local`，只填後端網域（如 `http://localhost:3000`，App 自動走 `/api/v2`）：iOS 模擬器 localhost、Android 模擬器 10.0.2.2、真機為電腦 LAN IP。API 改址後重啟 Expo；release bundle 必須 HTTPS。
3. 在相容 Expo Go 或 development build 開啟 App，以測試用既有帳號登入（不是 Email）。確認旅行列表、載入更多、旅行摘要與 Web 金額一致。
4. 重開 App、切前後景、關閉／恢復網路、登出再換另一測試帳號。確認舊資料不殘留，離線恢復登入／登出不假稱成功。後端撤銷 session 或變更密碼後應回到登入頁。
5. 測試無旅行、非成員旅行、錯誤密碼、大字體、深淺色、四語與鍵盤遮擋；iOS／Android 都要操作。

本機若缺 Xcode Simulator／Android Emulator 或測試後端，應明確標示尚未完成上述裝置驗收。Web 預覽只能檢查版面與安全路由，不能取代原生 SecureStore 與實際登入流程。

## E1 開發與交接

新增可選 `EXPO_PUBLIC_WEB_ORIGIN`，在 API 與 Web host 不同時指定本環境的網站 origin，必須和後端 `APP_URL` origin 一致；沒有 path/query/憑證，不指向其他環境。變更後重啟 Metro。邀請頁使用 Expo Clipboard 與系統 Share，未設定 Universal Links／App Links。

`features/tripEntry/*.test.ts` 用真 SQLite 檔案重開驗證保存前送出禁止、凍結 UUID、丟回應、重啟只查詢、手動原內容重試、清理失敗、雙擊／同種類阻塞、帳號／環境與登入世代隔離、409／404、終局拒絕及 C／D 共用 429 原期限；另驗舊 schema 6 升級與交易回滾。Web 的 `test:mobile-api` 已涵蓋 E1 真 HTTP、隔離 replica set 與四個服務交易案例（只由此工具提供 disposable URI），核對旅行／receipt／成員／通知／動態數，以及日期、舊碼、重設、撤權／刪除與丟回應恢復。裝置清單見 [E1](LOCAL_ACCEPTANCE.md#e1-旅行入口驗收交接)，交給其他人執行。
