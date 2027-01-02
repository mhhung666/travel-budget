# Workspace 開發規範

## 環境與指令

本機及 CI 的 Node.js 修補版以根目錄 `.node-version` 為準，根目錄與兩個應用的 `packageManager` 須指定同一版 pnpm。從根目錄執行 `pnpm install`；CI 用 `pnpm install --frozen-lockfile`。只提交根目錄的 workspace 設定與 lockfile，不在應用內建立第二份 lockfile。

Web 與 Mobile 各自保留 React、TypeScript、Vitest 和平台相容的依賴；根目錄不安裝 React 或原生模組。共用契約使用同一版 Zod，workspace 相依以 `workspace:*` 宣告。Web 的 React 與型別維持 19.2，Expo SDK 58 使用 19.3。Web Vitest 4 配 Vite 7，Mobile Vitest 5 明列 Vite 8，避免自動採用 Web 的 peer。`packageExtensions` 補齊 jest-dom 的 Vitest peer，以及 React PDF、next-themes、cmdk、React Leaflet／core 宣告檔缺少的型別相依。這些套件的 `.d.ts` 必須能從自己的隔離目錄找到 React／Leaflet 型別；只在 App 安裝型別並不足夠，不透過全域 hoisting 或型別斷言掩蓋錯誤。

```bash
pnpm dev:web
pnpm dev:mobile
pnpm check
pnpm test:run
pnpm build
pnpm export:check
```

各應用的 package scripts 在自身目錄執行，維持既有 dotenv、migrations、測試與資源的相對路徑。從根目錄呼叫 app script 請用 filter，例如 `pnpm --filter @travel-budget/web photos:audit`。新增原生依賴用 `pnpm --filter travel-budget-mobile exec expo install <package>`；Expo 會使用目前 workspace，保留預設 Metro monorepo 支援。

環境檔分別在 `apps/web` 和 `apps/mobile`。Web 的資料庫、JWT、AI／R2 設定不得放入 `EXPO_PUBLIC_*` 或共用套件。所有本機環境檔、Native 簽章、產物與私人 photo audit 報告由 gitignore 排除。

`pnpm-workspace.yaml` 的 `supportedArchitectures` 明確包含 macOS 與 Linux、arm64 與 x64、glibc 與 musl，保留建置需要的各平台原生套件。不要跨平台複製 `node_modules`，或在 CI／Vercel 使用 `--no-optional`。若 lockfile 缺少 SWC、Parcel watcher、Rollup 等原生相依，用 `pnpm install --lockfile-only --fix-lockfile --no-frozen-lockfile --no-prefer-frozen-lockfile` 重新解析後，檢查版本差異並提交完整 lockfile；部署仍使用 frozen install。

`@serwist/next` 9.6.0 固定依賴有 [ReDoS 公告](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) 的 semver 7.8.5。根 workspace 僅對這條相依指定 7.8.6，已通過 webpack 正式建置、Service Worker 更新及離線重送測試。上游解除固定後移除此規則，再用 `pnpm why -r semver` 和 `pnpm audit` 核對。

Expo 指紋與 SVG 的限定覆寫、相容性驗證及移除條件見 [Mobile 開發規範](../apps/mobile/docs/DEVELOPMENT.md#sdk-58-的間接相依修補)。

## 契約與驗證

`packages/contracts/src/`（經 `src/index.ts` 統一匯出）是手機 API 的 schema 與共用幣別／行程純函式唯一來源，兩個應用透過 `@travel-budget/contracts` 引用。修改後執行 `pnpm contracts:generate` 更新 `packages/contracts/openapi.json`；`pnpm contracts:check` 驗證產物未過期。禁止複製另一份 schema 或 OpenAPI 到應用內。

CI 保留共用契約測試（`packages/contracts/test/*.test.ts`）、Web 的型別、lint、格式、完整測試（含 `scripts/*.test.mjs`）、正式建置、真 MongoDB 金額／相簿整合測試與 replica set 的成員操作與交易測試，以及 Mobile 的型別、lint、格式、行為與腳本測試、Expo 相容性和三平台匯出。CI 的資料庫是獨立測試服務；一般本機檢查不執行遠端 migration。

本機與 CI 使用同一個 `pnpm --filter @travel-budget/web test:member-db` 入口；先將 `MONGODB_MEMBER_TEST_URI` 指向可丟棄的 replica set，並設定 `MONGODB_MEMBER_TEST_ALLOW_WRITES=1`。使用這組環境變數的新測試請加入 [測試清單](../apps/web/vitest.member-db.config.ts)。相簿與金額彙總測試有各自的資料庫設定。

[跨平台驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#p5-跨平台流程)共用隔離旅行。Web 從根目錄執行 `pnpm --filter @travel-budget/web test:offline-browser --trip-matrix`，需要 Docker 與 Google Chrome。腳本會建置 PWA 並啟動獨立本機服務。省略 `--trip-matrix` 仍會檢查離線流程、無快取直接開啟支出與分析、鍵盤與觸控切頁、慢速地圖的等待和重載，以及[會員地圖](../apps/web/scripts/verify-travel-map-browser.mjs)的首次統計、離線重開、舊選點、路線、篩選及批次確認。

同一套腳本會用三個測試帳號驗證[好友與旅行邀請](design/FRIENDS.md)，涵蓋窄版搜尋、說明錨點、連結遮罩、登入與註冊、舊邀請重送、已讀與邀請標記、接受／拒絕／封鎖、對話框鍵盤操作、加入旅行後的一次性提示、共同旅行及分帳列順序。好友測試在頁內攔截複製動作，並檢查 IndexedDB 離線名單不含邀請碼、封鎖清單與共同旅行名稱。

加上 `--webkit-login` 可在同一個隔離環境以 Playwright WebKit 驗證登入、登出、註冊及不同帳號的離線頁面隔離。測試也會模擬個人資料讀取失敗，確認放大字級後仍能核對建置、重試並保留登入狀態。首次使用先執行 `pnpm --filter @travel-budget/web exec playwright install webkit`。

App 和後端獨立發布，既有已安裝 App 不會跟 repository 更新同步。原生契約為 `/api/v2`（`/api/v1` 已於 B5d-2 退役），契約更動保持 v2 向下相容；先部署相容後端，再發布需要該能力的 App。Native bundle 匯出不能取代 iOS／Android 模擬器與真機驗收。

## 版本與部署

每個應用自己的 `package.json.version` 是唯一產品版本來源。根 workspace 不發布、不設產品版本；保持行為的整併不升產品版本。使用者要求 commit 時，依 [AGENTS.md](../AGENTS.md) 對實際改變行為的應用評估版本。

Vercel 的 Root Directory 改為 `apps/web`，啟用 Include files outside of the Root Directory in the Build Step，使用該目錄的 `vercel.json`（既有 cron 保留）。Install Command 是 `pnpm install --frozen-lockfile`，Build Command 是 `pnpm build`；Vercel 從 Web 目錄辨識 Next.js，pnpm 從 workspace 根使用共用 lockfile。Next.js tracing root 設在 repository 根，使 server bundle 包含共用契約。 Node.js 使用 `24.x`；Production／Preview 環境需設定 `ENABLE_EXPERIMENTAL_COREPACK=1`，讓 Vercel 使用 `packageManager` 指定的 pnpm。

Expo／EAS 的 app root 是 `apps/mobile`；現階段尚無正式 App ID、簽章或 EAS project。部署、商店提交、推送及遠端設定仍須另有使用者指示。
