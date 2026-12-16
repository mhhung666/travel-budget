# 外部 AI 助理串接 Travel Budget

本輪 MCP 開發已收尾，回到 [Web／Mobile 原有路線](../../../mobile/docs/ROADMAP.md#目前優先)。目前支援 Meta Muse，授權與草稿審核由 Web 管理。原生 App 重新讀取即可看到已寫入的資料。

## 目前待辦清單

已完成 [P24 簡化 Muse 連接與授權](#功能權限快速設定)。**[P22 自動化驗收](#隔離資料庫驗收)已完成**。[Meta Muse 實測](#p22-統一驗收)已通過 48 項工具、隔夜續期、隨手記降權、行程票券及[免手填 Client ID](#助理自動取得-client-id)。[P23](#web-內建-ai-匯入退場計畫) 已移除 Web 內建 AI 匯入。[人工驗收暫緩](#本輪暫緩的人工驗收)，恢復後優先驗證 [Muse 三種匯入流程及跨端結果](#muse-連線與跨功能待驗收)。

### 換電腦接手

1. 新電腦從專案遠端複製 `master`。已有工作區先跑 `git status -sb`、`git fetch origin` 和 `git log -1 --oneline origin/master`。在乾淨的 `master` 上用 `git merge --ff-only origin/master` 同步。有未提交修改或分支分歧時，先比對並保留本機工作，必要時另開乾淨副本。
2. 讀[根目錄規則](../../../../AGENTS.md)、[Web 規則](../../AGENTS.md)和[開發環境](../../../../docs/DEVELOPMENT.md#環境與指令)。依專案指定的 Node.js 和 pnpm 版本，在根目錄執行 `pnpm install --frozen-lockfile`。本機設定依[隔離環境設定](#隔離環境設定)建立，不提交密鑰或測試帳號資料。
3. 恢復 MCP 驗收時，從 [P22](#p22-統一驗收) 未勾選項目接手，分開記錄本機、Muse 實測和部署環境的結果。

### P17–P24 開發順序

以下為規劃。工具名稱與目前可用權限以[工具契約](#工具契約)為準。

- [x] **[P17 批次支出與多日行程](#p17-批次支出與多日行程)**。支援分筆草稿、直接寫入及單獨重試。已測權限、分帳、附件、跨夜重疊及重送。實機範圍見 [P22](#p22-統一驗收)。
- [x] **[P18 擴充復原](#p18-擴充復原)**。已涵蓋行程時間與同日文字修改，以及支出基本資料、金額、付款人與分帳復原；已測預算、分攤與結算還原、旅伴修改衝突、撤權、資料不完整拒絕與單次復原。實機範圍見 [P22](#p22-統一驗收)。
- [x] **[P19 支出關聯行程日](#p19-支出關聯行程日)**。在支出查詢、新增（含批次）與修改中支援關聯、改選及解除。沿用 [Expense.itineraryDays](../../src/models/Expense.ts) 與[同旅行檢查](../../src/lib/expenseCreate.ts)，並整合 Web 審核與 [P18](#p18-擴充復原) 復原。已測跨旅行／已刪除日期拒絕、省略保留、空陣列解除、多日統計不重複計入及不改分帳。實機範圍見 [P22](#p22-統一驗收)。
- [x] **[P20 旅行清單與隨手記](#p20-旅行清單與隨手記)**。分開授權[清單](../../src/models/Checklist.ts)與[共享筆記](../../src/models/Note.ts)的查詢、草稿和直接寫入。支援增修項目、勾選、待辦指派及筆記增修，並附 Web 審核與草稿索引遷移。已測打包清單只勾選本人、待辦與購物共用完成狀態、成員指派、筆記附件隱藏與保留及撤權／並行衝突。實機範圍見 [P22](#p22-統一驗收)。
- [x] **[P21 功能與權限盤點](#p21-功能與權限盤點)**。已逐項比對 Web、[工具清單](../../src/lib/mcp/tools.ts)、[權限設定](../../src/lib/mcp/permissions.ts)、OAuth 同意頁及四語系翻譯，並更新下方工具契約與保留在 Web 的功能清單。自動化測試涵蓋舊連線不擴權、保留既有勾選、重新授權、降權與撤銷後的工具可見性、實際呼叫與待審草稿失效。實機範圍見 [P22](#p22-統一驗收)。
- [x] **[P21.1 OAuth 用戶端設定](#p211-oauth-用戶端設定)**。由伺服器端常數管理助理，設定有效的 `APP_URL` 即啟用 OAuth。實機範圍見 [P22](#p22-統一驗收)。
- [x] **P22 自動化驗收**。[隔離資料庫測試](#隔離資料庫驗收)已涵蓋 P17–P20，清單與隨手記並行重送問題已修正並通過回歸。
- [ ] **P22 實機與部署驗收**。依[驗收清單](#p22-統一驗收)核對 Muse、原生 App、目標環境索引與附件清理，記錄測試版本、用戶端、結果及限制。
- [x] **P23 Web 內建 AI 匯入退場**。依[退場說明](#web-內建-ai-匯入退場計畫)提供設定頁轉換指引並移除 `/api/ai/*`、站內 AI 表單／額度卡、`src/lib/ai/*` 與 `@ai-sdk/*`、`ai` 依賴，保留手動輸入（含新增支出「更多設定」手動上傳收據）、既有歷史資料與 48 項 MCP 工具／草稿審核／直接寫入。本機回歸與建置通過。Muse 三種匯入流程的端到端驗收仍列於 P22。
- [x] **P24 簡化 Muse 連接與授權**。Web 提供[三步連接教學與全旅行權限設定](#功能權限快速設定)。舊連線維持原範圍。Muse 已實測初次連接、等待升級、新卡片重新授權及立即降權。

### 助理自動取得 Client ID

- [x] Web 支援限定 Muse 的 [OAuth 動態用戶端註冊（DCR）](https://www.rfc-editor.org/rfc/rfc7591.html#section-3.2.1)。[授權伺服器中繼資料](../../src/app/.well-known/oauth-authorization-server/route.ts)提供 `registration_endpoint`。Muse 可向 [POST /oauth/register](../../src/app/oauth/register/route.ts) 傳送 JSON，`redirect_uris` 必須是已登記回呼的非空子集，驗證方式為 `none`。成功回 `201` 和既有公開編號 `muse`、正式名稱與兩個核准回呼。重複申請不改既有連線，不建立資料庫紀錄，不簽發密鑰或權杖。
- [x] [自動測試](../../src/__tests__/mcpOAuthClients.test.ts)覆蓋手填與自動取得、兩個回呼、PKCE、工具探索、續期、重新授權及撤銷。授權碼仍綁定使用者同意時的單一回呼。註冊不代表登入或取得旅行權限。
- [x] [2026-12-16 正式站驗收](#2026-12-16-驗證結果)通過。Muse 可依[連線設定](#p211-oauth-用戶端設定)自動取得編號，完成授權、工具探索、唯讀查詢及閒置續期。保留舊連線及手填 `muse` 的相容方式。

[MCP 授權規格](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)優先採用用戶端中繼資料文件（CIMD），保留 DCR 相容途徑。Muse 已實測通過 DCR。尚未確認 Muse 官方 CIMD 網址，故未宣告 CIMD，也不讀取任意用戶端提供的網址。

### 功能權限快速設定

1. 在 Web「我的 → 連接與管理 Meta Muse」開啟[設定教學](../../src/components/settings/MuseSetup.tsx)，按「複製整句」，取得含本站 MCP 網址的連接請求。首次連接和升級時，按複製會以裝置當地時間產生建議名稱，例如 `Travel Budget 20261216-213051`。名稱由 Muse 決定，時間代表複製時刻。已有連線時展開「連接另一個 Muse 助理」。
2. 貼到 Muse 對話送出，點選 Muse 顯示的連接卡片。Muse 自動取得 Client ID。
3. 登入 Travel Budget，在[初次授權](../../src/app/oauth/authorize/ConsentForm.tsx)頁核對帳號及回呼網域。連接即分享[所有現在與未來的旅行](#p8-全旅行授權與權限管理)基本資料。可選「先讓我審核」再按「同意並連接」。持續使用須另外勾選自動續期。回到 Muse 試問「請列出我在 Travel Budget 的旅行」。

[權限方案](../../src/components/settings/PermissionPresets.tsx)只顯示本次請求支援的選項。展開「逐項調整」可依功能選擇禁止、唯讀、先審核或直接寫入。選「只留基本資料」會關閉選用功能。退團或角色變更後，後端依[現有成員資格與角色](../../src/lib/mcp/access.ts)限制操作。請在 Travel Budget 管理這些權限，Muse 的背景同步開關不會變更 Web 授權。

| 方案 | 效果 |
| --- | --- |
| 只讀取 | 僅保留可用的讀取權限。摘要標示是否包含全團支出明細。 |
| 先讓我審核 | 允許可用的讀取和草稿，確認後才寫入。不含進階編輯、刪除或附件。 |
| 全部授權 | 集中列出新增的直接寫入、編輯、刪除及附件操作。可全選或逐項勾選，取消進階編輯也會取消相依的刪除。套用後仍須送出，後端逐項核對同意。 |

[既有連線](../../src/components/settings/AssistantPermissions.tsx)顯示實際設定、增減權限及受影響的待審草稿數，可還原變更。沿用 [P12](#p12-既有連線的權限調整) 的本人驗證與重新授權規則。既有指定旅行的連線仍須另行確認改為所有旅行，尚不支援在原範圍編輯。

[連線管理](../../src/components/settings/AssistantConnections.tsx)以短識別碼區分同名連線，顯示範圍、權限、最後使用時間和待審草稿。時間依裝置時區顯示。多條連線時先核對編號和最後使用時間，清單和撤銷視窗都可核對建立時間與最後使用時間。更新原連線會保留首次建立時間。按「撤銷連線」時預設聚焦「取消」，確認後才送出，處理中禁止重複操作。成功或已失效時移除該卡並同步清單。若[撤銷](../../src/lib/mcp/oauth/grants.ts)結果不明，重新查詢並提供重試。撤銷後不能再套用該連線的草稿，已寫入的資料保留。

- [x] [介面測試](../../src/__tests__/mcpConsent.test.tsx)涵蓋複製整句與手動備援、最小授權、全選與部分勾選、重新授權、降回唯讀、舊連線轉換、同名連線取消與重試。[OAuth 測試](../../src/__tests__/mcpOAuth.test.ts)核對撤銷回傳值。
- [x] 本機隔離帳號與 Chromium 已驗證同分鐘複製兩次產生不同秒數的建議名稱、全選、OAuth 兌換和取消撤銷。升級後原連線編號不變，舊權杖失效，返回設定頁可見成功提示與當地時間。降權後在 Web 確認權限和密碼，使用同一權杖恢復 9 → 48 項工具。四語系窄螢幕已檢查，Muse 回呼由本機攔截，實際採用建議名稱仍待 Muse 確認。
- [x] [Muse 實測](#2026-12-16-驗證結果)已通過新卡片升級與降權。Muse 無法核對原連線編號、全選、教學和時區畫面，上述項目由本機驗證。
- [ ] 一般成員、手機實機、鍵盤與螢幕閱讀器及跨分頁撤銷仍待驗收。

## P21.1 OAuth 用戶端設定

Web 的外部 MCP 目前只支援 **Meta Muse**。設定有效的 `APP_URL` 後，依[連接教學](#功能權限快速設定)在 Muse 對話送出包含 `<APP_URL>/api/mcp` 的請求。既有連線不需重建。無須新增助理專用環境變數。兩個精確回呼由 [clients.ts](../../src/lib/mcp/oauth/clients.ts) 維護，沿用原有 Muse 授權與使用者同意範圍。

- 未設定 `APP_URL` 時停用 OAuth。站台網址或登記清單無效時，[MCP 入口](../../src/lib/mcp/oauth/http.ts) 回 `503`，不回退到本機憑證。
- 部署後，移除的用戶端無法取得授權、使用舊存取權杖或續期。既有授權與操作紀錄不會自動刪除，使用者仍可從 Web 撤銷舊連線。

### 未來擴充

1. 先確認助理支援的 OAuth 登記方式、精確回呼、PKCE S256、`resource` 和 scope。支援預先登記的用戶端可在清單新增 ID、名稱、回呼及驗證方式；機密用戶端另指定密鑰雜湊的環境變數名稱。需要自動登記時另見[助理自動取得 Client ID](#助理自動取得-client-id)。
2. 沿用授權、旅行角色與工具權限檢查。恢復舊用戶端前先處理尚未到期的舊授權，避免相同 ID 與回呼讓舊連線重新生效。
3. 實測工具探索、讀取、未授權寫入、續期、降權與撤銷。附件先驗證能否使用 [P14 簽名上傳](#p14-收據與附件上傳)，需要平台專屬檔案介面時再追加。

### 遷移與回歸測試

- [用戶端設定回歸測試](../../src/__tests__/mcpOAuthClients.test.ts) 與 [OAuth 核心測試](../../src/__tests__/mcpOAuth.test.ts) 涵蓋預設啟用、未設 `APP_URL` 停用、未授權請求的 `401` 與 OAuth 探索資訊、無效設定、機密用戶端驗證及 Muse 兩組回呼的授權、續期、升級與撤銷。

## P22 統一驗收

依《Travel Budget MCP 功能評估》2026-12-16 21:23 快照，Muse 在正式站累計實測 48/48 項工具通過。本次 DCR 驗收另用唯讀連線，已核對部署版本 `1a6a1b64`。先前各次驗收的 Git 版本未確認。以下時間均為台灣時間。

### 2026-12-16 驗證結果

- [x] **P24 連接與改權**。21:17–21:23，Muse 用獨立連線選「先讓我審核」，取得 10 項唯讀及 14 項草稿工具。等待升級的首次 `tools/list` 回 200，仍為 24 項。以新卡片重新授權後取得 48 項，改為「只讀取」後立即剩 9 項，無須重連。此輪驗證工具清單，未重跑全部寫入。
- [x] **P0 隔夜續期**。原訂 11:10 的檢查提前至 10:27 執行。p22e 閒置約 11.5 小時後，未重新授權，旅行、行程、支出、預算與成員五項讀取一次成功，無 401 或重試。`list_trips` 全程 10.22 秒，無法據此推算換發權杖的耗時。
- [x] **P1 隨手記即時降權**。12/15 23:00–23:01 在獨立連線 p22g 從直接寫入改為僅草稿，再改為禁止，可見工具由 46 減至 44 再減至 41。僅草稿時直接新增被拒，提案成功。禁止後讀取、提案與直接新增都被拒，旅行與行程仍可讀。降權當下第一次查工具清單回 403，重試成功，原因未確認。
- [x] **P2 行程票券**。12/15 22:55–22:56 在測試旅行上傳 PDF，簽名 PUT 回 200，直接附加至活動及建立含附件的待審草稿均成功。
- [x] **Muse 自動取得 Client ID（DCR）**。11:12–11:14，探索資訊回 `200` 並列出 `registration_endpoint`，直接測試 `POST /oauth/register` 回 `201`。另以獨立連線「Travel Budget DCR Test」留空 Client ID 與 Client Secret，Muse 自動取得 `muse` 並完成授權。`tools/list` 列出 5 個唯讀工具，`list_trips` 讀到 12 趟旅行，`get_itinerary` 成功。
- [x] **DCR 連線續期**。閒置約 18 分鐘後，Vercel 日誌確認同一條連線在 11:32:35 換發權杖成功（`200`，第 1 代轉為第 2 代），11:32:42 以第 2 代呼叫 `list_trips` 成功，未見 `401`。Muse 回報全程 10.67 秒，後端換發耗時 1,131 ms。原連線也成功續期。
- [ ] **DCR 連線撤銷**。本次保留測試連線。撤銷已有自動測試，待清理時再確認撤銷該連線後無法讀取或續期，且日常連線仍可使用。

**降權後續期仍缺 Muse 實測**。12/15 23:22 的檢查遇到本機憑證服務 403，據報告請求未到達後端。其後隨手記權限已改回，隔日 p22e 列出 48 項工具，不能據此判斷 p22g 在禁止狀態下續期的結果。

### 本輪暫緩的人工驗收

下列三項保留為未驗證，本輪不要求人工操作。測試連線、旅行及待審草稿保留，未執行清理。

- [ ] 隨手記禁止後，從 Web 確認既有待審草稿不可核准。
- [ ] 比對 OAuth 同意頁、實際權限、可見工具與呼叫結果，特別核對旅行清單與基本資料。
- [ ] 在 Web 預覽行程草稿的 PDF，確認捨棄及附件清理結果。

### 2026-12-15 驗證結果

**正式站與 Muse 實機**

- [x] **公開探索與未授權請求**。[資源](https://budget.mhhung.com/.well-known/oauth-protected-resource/api/mcp)與[授權伺服器](https://budget.mhhung.com/.well-known/oauth-authorization-server)的授權來源一致，分別列出 33 與 34 項權限，差異為 `offline_access`。支援 PKCE S256，未授權呼叫 `POST /api/mcp` 回 401。
- [x] **用戶端與工具探索**。`muse` 回 307 導向登入，抽測 `chatgpt`、`claude`、`gemini-enterprise`、`grok` 均顯示無效授權要求。完整授權取得 34 項 scope，工具清單由 49 減至 48，已無 ChatGPT 原生附件匯入。舊連線未自動擴權。
- [x] **讀取與草稿**。旅行、行程、帳務、成員、清單、隨手記與草稿狀態可查。還款、清單與隨手記草稿可取得待審狀態與連結。批次支出草稿重送不重複，行程日關聯正確，無效日期回 `ITINERARY_DAY_NOT_FOUND`。
- [x] **直接寫入**。測試涵蓋旅行建立與設定、預算、虛擬成員、批次行程與支出、分帳修改、刪除支出、清單及隨手記。還款後結算歸零。行程跨日移動、刪除與排序通過，重疊及無效排序分別回 `ITINERARY_OVERLAP`、`INVALID_ORDER`。
- [x] **收據上傳與關聯**。簽名 PUT 缺少 `If-None-Match: *` 時回 403，補上後回 200。草稿及直接關聯均通過，未完成上傳回 `UPLOAD_INCOMPLETE`。
- [x] **全部撤銷**。撤銷全部授權後，原連線呼叫回 401。
- [x] **當日閒置續期**。p22e 在 16:49、17:12、22:34 三次成功。最後一次自 17:31 閒置約 5 小時，`list_trips` 首次呼叫成功，無 401 或重試，行程、預算、支出與成員抽查均通過。約 8.3 秒為整次呼叫耗時，無法據此判定續期是否達到 500 ms 目標。

先前 p22d 於 16:22:09 續期耗時 2,413 ms，伺服器核發第 3 代後，四次請求仍使用過期的第 2 代。16:22:47 重用第 2 代更新權杖觸發 `stale_generation` 與 `familyRevoked: true`。後續 p22e 在新加坡區域成功，仍無法單憑此結果判定先前失敗原因或區域變更的效果。

### 本機自動驗證

以下為模擬資料庫的驗證結果。真實交易測試另見[隔離資料庫驗收](#隔離資料庫驗收)。

- [x] 12/16 [降權與續期回歸](../../src/__tests__/mcpPermissionAudit.test.ts)在兩次降權後分別換發權杖，確認直接寫入與已禁止的隨手記權限均未恢復，原草稿狀態不可讀，清單仍可讀。[附件測試](../../src/__tests__/mcpAttachments.test.ts)確認一般成員無法取得行程票券上傳網址。

- [x] [兩組 Muse 回呼](../../src/__tests__/mcpOAuthClients.test.ts)皆可交換、續期、升級和撤銷。[權限測試](../../src/__tests__/mcpPermissionAudit.test.ts)確認降權後工具、實際呼叫與待審草稿同步受限。
- [x] [續期與連線可見性](../../src/__tests__/mcpOAuth.test.ts)。模擬三條連線續期 84 分鐘互不影響。閒置 24 小時後舊存取權杖回 401，連線仍列出，續期後能讀取旅行。並行重用同一更新權杖時，一次成功、一次回 `invalid_grant`，該連線隨後從有效清單消失，另一條仍可讀取及續期。
- [x] 模擬續期後 38 秒仍重送舊權杖，確認記錄輪替與撤銷耗時。使用者查詢失敗回 503 時保留該階段耗時，未消耗更新權杖。

### 隔離資料庫驗收

2026-12-16，以 `60ce3f8c` 加上本輪本機修改，在 Docker MongoDB 8.2.6 單節點 replica set 驗證。Web Vitest 預設通過 2,841 項，逐檔核對並補跑 38 個檔案中略過的 712 項，合計 3,553 項全數通過。

- [成員與交易](../../vitest.member-db.config.ts)依[開發規範](../../../../docs/DEVELOPMENT.md#契約與驗證)執行 `test:member-db`，556 項通過（含預設已跑的 7 項）。涵蓋 OAuth 兌換競爭、退團與降權、預算復原、行程確認與跨日移動、支出分攤與還款、虛擬成員、旅行建立及版本衝突。其餘補跑行程並行與回滾 83 項、金額／佇列與手機 API 61 項、帳號索引 5 項、相簿 14 項。
- [P17–P19 整合測試](../../src/__tests__/mcpWorkflows.integration.test.ts)驗證跨夜行程與批次支出部分失敗後重試、行程日關聯、外幣分帳及付款人變更、並行復原與重送。核對 MCP、Web 和 Mobile v2 讀取結果，確認預算及結算還原。旅伴已修改支出或原行程日消失時，復原失敗且不改動資料與操作紀錄。
- [P20 雙成員測試](../../src/__tests__/mcpWorkflows.integration.test.ts)涵蓋打包、待辦、購物、隨手記、審核前降權、交易中撤權及寫入失敗回滾。已修正草稿重複確認與直接寫入重送誤報衝突。同一請求只套用一次，沿用編號變更內容或以舊版送出其他修改仍會被拒絕。
- 本機已執行 `migrate:up` 並核對 MCP 授權、草稿與附件查詢及 TTL 索引。測試使用獨立成員與授權，跨端比對到後端讀取介面為止。遠端索引、實際 R2 清理與原生裝置仍待驗證。

### Muse 連線與跨功能待驗收

- [ ] **實機權限邊界**。待有獨立測試條件時再驗證同一條連線在禁止隨手記後續期仍無權讀寫，以及非管理員無法上傳行程票券。需人工操作的部分本輪暫緩。
- [ ] **跨端畫面**。以獨立帳號和測試儲存空間，從 Muse 操作批次支出與行程、行程日關聯、重送、分帳修改及復原，核對 Web 操作紀錄與原生 App 顯示。
- [ ] **三種替代流程**。分別用行程文字、支出文字、收據照片完成匯入與審核，核對金額、分帳、日期及附件。記錄 Muse 的實際解析、上傳與審核結果。既有工具測試未涵蓋從原始文字或照片開始的完整流程。

### P15 上線前

- [x] **並行復原與權限**。[隔離資料庫測試](#隔離資料庫驗收)已驗證相同預算並行復原只寫一次，過期版本不覆寫新值，退出旅行後看不到明細。
- [ ] **實機操作**。用測試帳號分別直接寫入和編輯草稿後確認，從 Web 操作紀錄核對差異、篩選與復原時間。驗證其他旅伴修改後不能復原，並在原生 App 重新讀取核對結果。

### P14 上線前

- [ ] **遷移與清理索引**。部署時套用[上傳票券索引](../../migrations/20261214020000-mcp-attachment-uploads.js)，確認 `mcpattachmentuploads` 的查詢與 TTL 索引已建立，且 [trip-cleanup](../../src/app/api/cron/trip-cleanup/route.ts) 排程會回收過期上傳與未關聯 R2 物件。

### P13 上線前

- [x] **隔離資料庫驗收**。[交易測試](#隔離資料庫驗收)確認並行重送只建立一趟、同版本修改只有一次成功、過期版本的草稿不覆寫新資料。
- [ ] **部署與索引**。核對目標環境和待套用的遷移，依[隔離環境設定](#隔離環境設定)驗證[旅行草稿索引](../../migrations/20261214010000-mcp-trip-drafts.js)。部署時確認目標資料庫已有查詢索引和 `purgeAt` TTL 索引，並核對 Web 審核連結。
- [ ] **既有連線升級**。使用 Muse 測試帳號依 [P12](#p12-既有連線的權限調整) 分別開放建立與編輯。確認原勾選保留、重新授權前不擴權、完成後舊權杖失效，降權後工具及寫入權限同步收回。
- [ ] **首趟旅行與編輯**。在測試環境用 Muse 驗證建立與編輯的草稿、捨棄、確認及直接寫入。檢查 `get_draft_status` 套用後回傳新旅行 ID、重送不重複建立、非管理員無法修改。重新讀取 Web 與原生 App，核對日期、目的地、幣別及行程日期。

### 既有功能待驗收

- [ ] **帳務與行程**。以隔離帳號驗證個人預算、虛擬成員、分帳、還款、跨日移動與刪除。檢查並行操作、回滾、附件清理、撤銷後禁止套用，以及 Web 操作紀錄與寫入結果一致。

## Web 內建 AI 匯入退場計畫

2026-12-16 已完成 Web 內建 AI 匯入退場（P23），移除站內行程匯入對話框、支出文字／收據草稿介面、每日額度卡、`/api/ai/*`、`src/lib/ai/*`、`AiImportUsage` 模型及 `@ai-sdk/gateway`、`@ai-sdk/openai`、`ai` 套件與對應環境變數。站內手動建立行程與支出（新增與編輯皆可在「更多設定」手動上傳收據）、歷史 `itinerary_imported` 動態紀錄、既有 `appliedImportKeys` 與 MCP 48 項工具、草稿審核及直接寫入全部保留。

本機以 Web 建置產物驗證，原三個 AI 端點的 POST 均回 404，未授權 MCP 請求回 401。手動新增行程、收據草稿恢復與送出、歷史動態、MCP 審核及寫入回歸通過。Muse 由原始文字或圖片開始的三條替代流程仍待實測。

### 轉換至外部助理指南

依[連接教學](#功能權限快速設定)在 Muse 對話中連接 Travel Budget。三條原內建流程對應如下：

| 原 Web 內建流程 | 外部 MCP 替代工具（草稿／直接寫入） | 站內手動替代 |
| --- | --- | --- |
| 行程文字匯入 | `propose_itinerary` / `update_itinerary`、`propose_itinerary_batch` / `append_itinerary_batch`、`propose_itinerary_edits` / `edit_itinerary` | 行程頁手動新增日與活動 |
| 自然語言記帳 | `propose_expense` / `create_expense`、`propose_expenses` / `create_expenses` | 新增支出表單手動輸入金額、描述與分帳 |
| 收據辨識 | 外部助理讀取收據後呼叫 `prepare_attachment_upload` 上傳，再透過新增／補附收據工具關聯 | 支出表單「更多設定」手動上傳收據 |

## P21 功能與權限盤點

已逐項核對 [MCP 工具定義](../../src/lib/mcp/tools.ts)（48 項工具）、[OAuth 權限清單](../../src/lib/mcp/access.ts)（32 項可選權限與 `trips:read`）、[Web 權限編輯器](../../src/lib/mcp/permissions.ts)（10 項功能與 6 項進階／刪除／附件選項）、OAuth 同意頁與繁中／簡中／英／日四語系文案。每項可選權限皆有標籤及控制項，有前置條件的權限須一併授予所需權限。建立旅行屬帳號層級授權，不要求使用者已是其他旅行的管理員。既有旅行的管理操作則逐趟檢查本人角色。

[權限盤點測試](../../src/__tests__/mcpPermissionAudit.test.ts)逐一比對下表工具名稱與程式註記，並透過 OAuth 和 MCP 路由驗證一般成員、舊連線、重新授權、降權與撤銷。[設定頁測試](../../src/__tests__/mcpConsent.test.tsx)驗證新增權限時保留既有勾選。舊連線不自動取得新權限。降權後，同一權杖只能使用保留的權限，失去必要權限的草稿無法查詢或套用。撤銷後整條連線失效。

### 保留在 Web 的功能清單

以下 Web／App 功能刻意不開放外部 MCP 工具，維持站內操作或既有隱私邊界：

| 領域 | 保留在 Web（及支援端 App）的功能 | 說明 |
| --- | --- | --- |
| 帳號與安全 | 註冊／登入、密碼變更、重設密碼、變更 Email、頭像、通知偏好、語系、連線管理與復原 | 本人帳號憑證、OAuth 同意頁、權限調整、草稿審核及操作紀錄復原限站內登入 |
| 旅行生命週期 | 封存／解除封存、刪除旅行、自訂匯率與常用幣別、公開分享與加入邀請碼 | 高風險或公開分享設定由站內管理，MCP 僅讀寫名稱、說明、起訖日與目的地 |
| 成員與好友 | 邀請／移除真人成員、轉為真人成員、認領虛擬成員、調整成員／admin 角色、好友列表 | MCP 僅支援讀取成員名單，以及管理員建立或改名虛擬成員 |
| 行程隱私與匯出 | 讀取活動備註、讀寫訂位碼、活動刪除選取預覽、日說明編輯、行程 CSV／PDF 匯出 | MCP 進階編輯可寫入活動備註，無法讀取原備註，也無法讀取或修改訂位碼 |
| 支出隱私與分析 | 支出留言、自訂標籤讀取與編輯、既有收據預覽與個別刪除、支出 CSV 匯出、離線記帳 | MCP 可附加新收據，無法單獨下載或刪除既有收據。刪除整筆支出會一併移除留言與收據連結，僅清理不再被引用的附件 |
| 預算與還款細節 | 清空或歸零個人預算、撤銷已登記還款、讀取還款備註、傳送提醒還款通知 | `propose_my_budget`／`set_my_budget` 只調整正數金額；結算查詢排除還款備註 |
| 清單、隨手記與社群 | 刪除清單或清單項目、刪除隨手記、隨手記照片附件及轉為行程、統計圖表、地圖、成就、相簿、年度回顧、站內通知 | 隨手記讀取排除照片附件且保留不變；相簿、地圖與統計分析留待站內瀏覽與匯出 |

## P20 旅行清單與隨手記

沿用[打包／待辦清單](../../src/models/Checklist.ts)與[隨手記](../../src/models/Note.ts)的**成員信任模型**（任何旅行成員皆可於授權後操作，不限管理員），兩項功能在 OAuth 與設定頁分開授權：

- **OAuth 權限與草稿索引**：新增 `checklists:read`、`checklists:draft`、`checklists:write` 與 `notes:read`、`notes:draft`、`notes:write`，皆須分別授權；直接寫入另需勾選風險確認。部署時套用[清單與隨手記草稿索引](../../migrations/20261215010000-mcp-checklist-note-drafts.js)（`actorId` 查詢索引與 `purgeAt` TTL 索引）。
- **分頁查詢**。`list_checklists` 和 `list_notes` 每頁最多 20 筆，按 UTF-8 JSON 大小縮減筆數，維持 256 KiB 上限。每份清單完整回傳，不拆分項目。以同一帳號和旅行將 `nextCursor` 帶入下一次的 `cursor`，直到回傳 `null`。資料變動時回 `RESOURCE_CHANGED`，從第一頁重讀。新增用集合的 `revision`，修改用目標清單或隨手記的 `revision`。
- **清單（`list_checklists`、`propose_checklist`、`create_checklist`、`propose_checklist_update`、`update_checklist`）**：
  - `packing`（打包）勾選只增刪本人於 `doneBy` 的紀錄，保留其他成員進度，並拒絕成員指派。
  - `todo`（待辦）與 `shopping`（購物）共用完成狀態。修改文字時重送 `done: true` 會保留原完成者。待辦可用 `assigneeId` 指派本旅行成員，傳 `null` 清除指派。改派給同名旅伴時，審核頁與操作紀錄會附上可區分兩人的 ID 尾碼。
  - 新增以清單集合版本檢核、修改以單份清單版本檢核，交易內重驗版本與成員身分，避免並行覆寫。
- **隨手記（`list_notes`、`propose_note`、`create_note`、`propose_note_update`、`update_note`）**：
  - 依置頂優先、新到舊回傳文字、作者快照、`pinned`、規劃狀態與單筆版本；**一律隱藏照片附件與 R2 key**。
  - 新增或修改文字與 `pinned` 時檢查版本並完整保留既有附件與已轉行程狀態。
- **審核與紀錄**：提供 Web 清單與隨手記草稿審核頁，支援編輯標題／項目文字或筆記內容後確認或捨棄；套用結果記入助理操作紀錄。

## P19 支出關聯行程日

沿用 [Expense.itineraryDays](../../src/models/Expense.ts) 與現有支出／行程權限，無須新增 OAuth scope、環境變數、資料庫遷移或 MCP 工具，原生 `/api/v2` 契約維持不變。

- **查詢**：`list_expenses` 與 `get_expense` 回傳各筆支出的 `itineraryDayIds`（不揭露附件與標籤）。`list_expenses` 支援選填 `itineraryDayId` 篩選，跨旅行或不存在的日期回 `ITINERARY_DAY_NOT_FOUND`。
- **新增與修改**：`propose_expense`、`create_expense`、`propose_expenses`、`create_expenses`、`propose_expense_update` 與 `update_expense`（`basic` 與 `split` 模式皆支援）新增選填 `itineraryDayIds`（上限 60 個不重複 ID）。修改時省略保留原關聯、傳 `[]` 解除所有關聯、傳新陣列則取代原關聯；提案前與寫入交易內雙重驗證每個日期屬於本旅行，跨旅行或已刪除的日期拒絕。
- **審核與復原**。Web 按提案順序顯示關聯行程日或解除提示，可單獨審核行程日變更。審核表單不能新增或改寫提案中的行程日關聯。只調整順序也會記入[操作紀錄並可復原](#p18-擴充復原)。原關聯日期若已刪除，復原會遭拒。
- **統計**。多日關聯只在每日花費統計中平均分攤，尾差優先分給陣列中靠前的日期。支出總額只計一次，成員分帳不變。

## P18 擴充復原

本人從 Web「我的 → 連接與管理 Meta Muse → 操作紀錄」復原已套用的變更，包含審核後套用與直接寫入。沿用 [P15](#p15-操作紀錄明細與復原) 的復原流程，無須增加環境變數、資料庫遷移或 MCP 工具。

- **行程**可按日復原時間調整、當日標題和同日活動的文字及時間。純文字地點取代地圖標記時，復原會帶回原座標。備註和標記僅顯示變更提示。含新增、刪除、跨日移動、排序或附件上傳的批次編輯整批不提供復原。
- **支出**可復原原有支出的基本資料、金額、匯率、付款人及逐人分攤。[支出維護服務](../../src/lib/expenseMaintenance.ts)在同一筆交易保存修改前資料和寫入後版本。復原保留收據、標籤和行程日關聯，並更新結算頁快取。
- [復原交易](../../src/lib/mcp/activityDetail.ts)重查授權與角色，核對行程日期、當日及活動版本，或支出與成員名單版本。資料已變更、權限失效或原資料不完整時停止復原。行程按日記錄復原時間，重送不重複套用。

## P17 批次支出與多日行程

[批次工具](../../src/lib/mcp/batch.ts)每次限同一趟旅行，依輸入順序處理 1–10 筆支出或 1–10 個日期。每個項目有獨立的 UUID `requestId`，不另設整批 ID。沿用既有 OAuth 授權、每分鐘額度、附件票券、操作紀錄和 Web 審核頁。不需新增環境變數或遷移。部署後請用戶端重新整理工具清單。

| 操作 | 草稿 | 直接寫入 | 共用欄位 | 每筆輸入 |
| --- | --- | --- | --- | --- |
| 新增分帳支出 | `propose_expenses` | `create_expenses` | `tripId`、`list_members` 取得的 `expectedRevision` 與 `baseCurrency` | `expenses[]` 內提供 `requestId` 和[單筆支出](../../src/lib/mcp/ledgerProposal.ts)其餘欄位，可各自指定付款人、分帳、匯率及收據 |
| 追加多日活動 | `propose_itinerary_batch` | `append_itinerary_batch` | `tripId`、`get_itinerary` 取得的 `expectedStartDate` 與 `expectedEndDate` | `days[]` 提供 `requestId`、`date`、`expectedDay` 和 `activities`，省略 `kind`。新日期需 `expectedDay: null` 和 `dayTitle`，已有日期需 ID 和版本 |

- **送出前**。整份 JSON-RPC 最多 [16 KiB](../../src/lib/mcp/body.ts)，超過回 HTTP 413，請分批。同批日期與請求 ID 各自不可重複，活動合計最多 120 個。共用欄位、識別碼或批次限制不符，回 `INVALID_BATCH` 且整批不執行。收據和行程票券需另有對應附件權限，一張只能用一次。
- **逐筆處理**。各項沿用[單筆支出](../../src/lib/mcp/ledgerDrafts.ts)或[行程](../../src/lib/mcp/itineraryDrafts.ts)流程。每個新項目分別計入原限流額度。直接寫入須經使用者明確要求，每次交易重驗授權、角色與版本。跨夜重疊時，草稿提示衝突，直接追加會保留先前已寫入的日期並拒絕重疊項目。需整批一起成功的活動移動、排序、刪除仍使用 [P10](#p10-行程批次編輯與刪除)。
- **解讀結果**。`results[]` 依輸入順序回傳 `requestId`、狀態及行程日期。每份草稿有自己的 `draftId` 和 `reviewUrl`，可個別審核、捨棄並用 `get_draft_status` 查詢。只有 `applied` 表示已寫入。`partial` 表示結果不同，須逐筆檢查。單筆錯誤另附 `error` 和 `message`。
- **重試**。例如第一筆成功、第二筆成員錯誤、第三筆逾時，保留第一筆，第二筆修正並換新 ID，第三筆若為 `unknown`，只可用原工具、原 ID 和相同內容重送。也可原樣重送整批。已保存的請求改內容或切換草稿與直接寫入會回 `REQUEST_ID_REUSED`。版本衝突先重讀，勿重送已成功項目的新 ID。

## P15 操作紀錄明細與復原

在 Web「我的 → 連接與管理 Meta Muse → 所有操作紀錄」依連線、旅行或功能篩選，每頁 20 筆。清單限本人有效連線。開啟[已套用的明細](../../src/lib/mcp/activityDetail.ts)時會再次驗證即時授權、旅行成員與必要的管理員資格。紀錄沿用原草稿的 31 天期限，不新增環境變數、遷移或 MCP 工具。

- [變更明細](../../src/lib/mcp/activityChanges.ts)在寫入交易中記錄審核後的實際差異。支出顯示金額、付款人與分攤等變更，行程逐日顯示活動、時間與附件數。明細不含訂位碼、備註內容、檔案連結或對話。舊紀錄不推算審核後的值，捨棄與衝突僅保留摘要。
- **可由本人復原**的項目包括個人預算、虛擬旅伴改名、僅修改旅行名稱或描述的操作，以及 [P18](#p18-擴充復原) 新增的行程時間／同日文字修改與既有支出修改（含金額、付款人與分帳）。建立、刪除、還款、補附收據、跨日移動、排序及旅行日期／目的地變更不提供復原。復原限 Web，助理無法呼叫。
- 伺服器保存原值、寫入後的版本和獨立的請求 ID。復原沿用原寫入服務及版本檢查，在同一交易重驗授權、角色並記錄復原時間。權限不足或版本不符時不寫入。原請求結果維持不變，重送不會再次套用。

## P14 收據與附件上傳

採用「帶外簽名 PUT（Presigned PUT）＋統一上傳票券（`uploadId`）」設計，二進位檔案不經 LLM context、不經過 MCP JSON-RPC 16 KiB 請求體，亦不經 Vercel 4.5 MB 中轉，直接寫入既有 R2 私有 `receipts` bucket（`receipts/<tripId>/` 與 `itinerary/<tripId>/`）。格式與上限沿用 `image/jpeg`、`image/png`、`image/webp`、`application/pdf`、單檔上限 8 MB、每筆支出或活動最多 10 個附件。

- **獨立授權**：在 Web「我的 → 連接與管理 Meta Muse」分別勾選支出附件（`expenses:attach`，依附 `expenses:draft`）與行程附件（`itinerary:attach`，限管理員，依附 `itinerary:draft`），預設關閉。舊連線須依 [P12](#p12-既有連線的權限調整) 升級。OAuth scope 字串上限已放寬至 1024 字元。
- **工具與流程**：
  1. 呼叫 `prepare_attachment_upload({ tripId, requestId, target: "receipt" | "itinerary", contentType, size, fileName? })` 取得 `uploadId`、短效簽名 `upload.url`（120 秒）與必填 `upload.headers`（含 `Content-Type` 與 `If-None-Match: *`）。同一 `requestId` 與相同中繼資料重送可於票券 30 分鐘效期內重簽新 URL。
  2. 助理在本地工作區或雲端電腦以 `curl -X PUT --data-binary @檔案` 帶上回傳的所有 header 直傳 R2。
  3. 傳入 `uploadIds` 關聯至對應工具：
     - 新增支出：`propose_expense`／`create_expense`（需 `expenses:attach`）。
     - 既有支出補附收據：`propose_expense_receipts`／`attach_expense_receipts`（需 `expenses:edit` + `expenses:attach`，直接寫入另需 `expenses:write`）。
     - 行程活動附件：`propose_itinerary`／`update_itinerary`（`append`）及 `propose_itinerary_edits`／`edit_itinerary`（`add`／`update`，保留既有附件與訂位碼），需管理員與 `itinerary:attach`。
- **驗證與清理**：建立草稿或直接寫入前，後端以 `headObject` 核對 R2 存在、大小與 MIME 型別，並以 Range 讀取前 16 bytes 驗證檔頭 magic bytes，防偽裝檔案。跨旅行、跨連線、跨用途（`receipt` 不可用於 `itinerary`）或重複使用票券均拒絕。草稿建立與票券保留在同一筆交易完成，相同請求並行重送只保留一份草稿。Web 審核頁只為待審核的附件簽發短效預覽連結。確認寫入與票券 `committed` 同交易提交，捨棄、衝突或由 [trip-cleanup](../../src/app/api/cron/trip-cleanup/route.ts) 掃到過期票券時自動轉入 `blobcleanupjobs` 清理未引用物件。票券進入終態後才開始計算 31 天的 TTL，避免漏清理。部署前套用[上傳票券索引](../../migrations/20261214020000-mcp-attachment-uploads.js)。

## P13 建立旅行與編輯基本資料

在 Web「我的 → 連接與管理 Meta Muse」分別設定「建立旅行」與「旅行基本資料」。兩者預設禁止。舊連線依 [P12](#p12-既有連線的權限調整) 更新授權，直接寫入要各自勾選同意。沿用既有環境變數與回呼網址。部署前核對目標資料庫和待執行的遷移，依[隔離環境設定](#隔離環境設定)建立[旅行草稿查詢與 TTL 索引](../../migrations/20261214010000-mcp-trip-drafts.js)。

| 工具 | 除 `trips:read` 外的必要 scope | 使用條件 |
| --- | --- | --- |
| `propose_trip_create`、`create_trip` | `trip-create:draft`，直接建立另需 `trip-create:write` | 限全旅行連線。尚無旅行時也可建立，授權人成為管理員 |
| `get_trip_settings` | `trip-settings:read` | 限管理員。傳入 `tripId`，取得名稱、說明、日期、目的地、帳本幣別與 `revision`，不回傳邀請碼及成員名單 |
| `propose_trip_update`、`update_trip` | `trip-settings:read trip-settings:draft`，直接修改另需 `trip-settings:write` | 限管理員。使用剛讀取的版本和部分欄位，保留未指定的資料 |

建立前先以 `list_trips` 檢查重複項目，與本人確認帳本幣別，建立後不能更換。以下為建立草稿的輸入範例，每次新請求使用新的 UUID。

```json
{
  "requestId": "10d75dc8-1e38-47d0-b9b2-5da5cb91195f",
  "name": "會津滑雪",
  "baseCurrency": "TWD",
  "startDate": "2027-01-12",
  "endDate": "2027-01-18"
}
```

- 建立草稿時 `tripId` 為 `null`。顯示 `reviewUrl` 讓本人確認，使用 `get_draft_status({draftId})` 查詢，套用後取得新 `tripId`。直接建立成功會立即回傳 ID。再次查詢 `list_trips` 確認可用權限。
- 修改時傳入 `tripId`、`requestId`、`expectedRevision` 與 `changes`。可修改 `name`、`description`、`startDate`、`endDate`、`destination`。日期用 YYYY-MM-DD，清除日期或目的地傳 `null`。更動開始日會影響按天數排列的行程日期與相片配對。未提供可靠座標時省略目的地，設定時完整提供 `{name, displayName, lat, lon}`。不提供封存、刪除、邀請或角色變更。
- 本人可在 Web 審核時修訂草稿內的文字和日期，幣別與地點只供核對。修改草稿查詢仍須傳入旅行 ID。相同連線的建立與修改共用請求 ID，重試須沿用原工具與內容。版本衝突時先重讀再提出新請求。
- [建立](../../src/lib/tripEntry.ts)和[修改](../../src/lib/tripManagement.ts)沿用既有交易。寫入前重驗授權，修改還要核對管理員與版本。異動、操作收據和[草稿結果](../../src/lib/mcp/tripDrafts.ts)同時提交。

## P12 既有連線的權限調整

1. 在 Web「我的 → 連接與管理 Meta Muse」選擇連線，按「編輯權限」。指定旅行的舊連線須先確認改為涵蓋所有目前和未來的旅行。行程直接寫入只適用於本人擔任管理員的旅行。
2. 編輯全旅行連線時，原有的直接寫入會維持勾選。若將「行程規劃」由草稿改成直接寫入，勾選同意並輸入 Travel Budget 目前的密碼。若這條連線上次 OAuth 授權已包含直接寫入，降權後再開啟時，只需在 Web 確認並驗證密碼。若需要新的範圍，按「開始重新授權」。移除權限會立即生效，新增權限在完成授權前不生效。
3. 依畫面顯示的裝置當地時間，在期限前複製重新授權請求並貼到 Muse 對話，請 Muse 用新名稱建立新的連接卡片。原卡片顯示「已新增」時無法點選。等待期間 `tools/list` 正常列出原連線仍可用的工具，重新整理不會擴權。
4. 點新卡片，用同一帳號登入。用戶端、回呼網址與資源必須相符，且只能有一筆符合條件的待處理要求。核對「更新原連線」的編號末八碼和權限，勾選操作（可全選），另行同意更新。若要自動續期，助理須請求 `offline_access` 且本人再勾選。若沒有新卡片、未顯示更新選項或編號不符，請停止並在 Web 取消這次要求，保留原連線。如需獨立連線，可另走初次連接流程。
5. 成功換發權杖後，切回等待中的設定分頁會重新查詢狀態，也可按「重新整理狀態」。看到「原連線已更新」後，使用新卡片連接的助理查詢 `tools/list` 與 `list_trips`，無需撤銷這條連線。下次修改權限時清除更新提示。既有連線識別碼、草稿與操作紀錄保留，舊權杖失效。重新授權不延長原到期時間。取消、超過十分鐘或原連線先到期均不會開放新權限，已移除的權限維持關閉。

## P11 支出修改、分帳調整與刪除

每次操作一筆全團支出。成員重新連線時請求 `trips:read members:read expenses:read expenses:draft expenses:edit`，在 Web 開啟旅伴讀取、支出草稿及全團支出明細，勾選修改既有支出。刪除另需勾選 `expenses:delete`。若要免逐筆審核，另請求 `expenses:write` 並選「直接寫入」，這時已授權的刪除也會立即生效。原連線不自動擴權，沿用既有回呼、環境變數和帳務草稿索引。

1. 用 `list_expenses` 找到目標，向使用者釐清同名或相似項目。用 `get_expense({tripId, expenseId})` 取得當前支出、成員、`ledger.baseCurrency` 和支出版本 `revision`。原始金額為 `originalAmount`，`amount` 及每人分攤為帳本幣別。回應包含 `itineraryDayIds`，不含附件、標籤或留言。
2. 使用新 UUID 作為 `requestId`，帶入 `tripId`、`expenseId`、`baseCurrency` 與支出的 `expectedRevision`。修改用 `propose_expense_update` 或 `update_expense`，在 `changes` 中傳入下表內容。刪除用 `propose_expense_delete` 或 `delete_expense`，省略 `changes`。
3. 草稿須由本人在 Web 核對原始支出和每人分攤，刪除時另勾選確認。刪除會一併移除留言及收據連結，僅清理未再被引用的附件。修改保留附件與標籤，省略 `itineraryDayIds` 時保留原行程關聯。還款紀錄不變，重新讀取結算即可查看更新後的餘額。

| `changes.mode` | 內容 |
| --- | --- |
| `basic` | 例如 `{"mode":"basic","description":"車站午餐"}`。只傳要改的 `description`、`date` 或 `category`，至少一項。保留原始金額、匯率、付款人與每筆分攤。 |
| `split` | 完整傳入[新增支出](#p6-支出分帳與還款)的 `description`、`category`、`date`、`payerId`、原幣 `amount`、`currency`、`exchangeRate`、`memberIds` 及 `split`。均分、金額、百分比及權重沿用同一套計算。不可由已四捨五入的分攤反推匯率或分帳方式。 |

[共用支出交易](../../src/lib/expenseMaintenance.ts)會重驗本人資格、授權、名單、支出版本與分攤。版本失效請重讀再提案。回應遺失可用原工具及完全相同的參數重送，即使支出已刪除仍能查回保留期內的操作結果。不可沿用原 UUID 變更操作或把草稿改為直接寫入。

## P10 行程批次編輯與刪除

管理員重新連線時，請求 `trips:read itinerary:read itinerary:draft itinerary:edit`，在行程權限選「草稿」並勾選進階編輯。若希望免逐筆審核，另請求 `itinerary:write` 並選「直接寫入」。刪除活動另需 `itinerary:delete`，兩種模式都預設關閉刪除。舊連線不自動擴權，無須變更回呼、環境變數或資料庫索引。

| 工具 | 行為 |
| --- | --- |
| `propose_itinerary_edits`、`edit_itinerary` | `itinerary:read`、`itinerary:draft`、`itinerary:edit`（限管理員，直接寫入另需 `itinerary:write`，刪除另需 `itinerary:delete`，含 `uploadIds` 另需 `itinerary:attach`） | 批次編輯多日標題、活動（含唯寫備註）、跨日移動、排序、附加票券及刪除活動 |
| `edit_itinerary` | 依明確指示立即套用整批，成功回傳 `applied`。若偵測到新增的時間重疊，改送草稿或調整時間。 |

先從 `list_trips` 確認該趟的角色與權限，再從 `get_itinerary` 取得日期、行程日及活動的 ID 與版本。以下範例將午餐移到隔天、改名並新增咖啡行程。實際呼叫須用查到的 ID 與版本，以及新的請求 UUID。

```json
{
  "tripId": "0123456789abcdef01234567",
  "requestId": "cc62583c-ef39-401a-b9e4-68acb9da908d",
  "expectedStartDate": "2027-01-12",
  "expectedEndDate": "2027-01-18",
  "edits": [
    {
      "date": "2027-01-13",
      "expectedDay": { "id": "1123456789abcdef01234567", "revision": 3 },
      "changes": [
        {
          "kind": "update",
          "activityId": "2123456789abcdef01234567",
          "expectedActivityRevision": 1,
          "title": "湖畔午餐",
          "toDate": "2027-01-14"
        }
      ]
    },
    {
      "date": "2027-01-14",
      "expectedDay": null,
      "dayTitle": "湖畔散步",
      "changes": [{ "kind": "add", "title": "咖啡休息", "type": "food", "time": "15:00" }]
    }
  ]
}
```

- 每個日期只列一次。移動要同時列出來源及目的日期，目的日已存在時也要提供版本。新增日期需 `expectedDay: null` 和 `dayTitle`。最多 14 個日期、120 個操作，每日結果最多 15 個活動，整份 MCP 請求仍限 16 KiB。
- `update` 只更新提供的欄位，包含 `title`、`type`、`locationName`、`note`、`time`、`endTime`、`endDayOffset`。地點文字會取代地圖定位。備註為整欄取代，助理讀不到原備註、訂位碼或附件。跨日移動保留活動 ID、票券與未更動的欄位。來源日即使變空也會保留。
- `delete` 僅接受 `kind`、`activityId`、`expectedActivityRevision`。刪除不影響帳務，不再被引用的附件交由既有清理工作處理。禁止整日刪除、變更訂位碼及替換附件。
- `order` 填入當天移動和刪除後所有活動 ID，不能缺漏或重複。該日如有新增活動，先寫入再重讀 ID。兩端按開始時間顯示，僅同時刻或未排時間的活動可調換順序，其他情況須改時間。
- [批次檢查](../../src/lib/mcp/itineraryEdits.ts)以最終行程檢查容量與跨日重疊。[寫入](../../src/lib/mcp/itineraryEditWrite.ts)在同一筆管理員交易內完成，任何日期或版本衝突都不套用。使用原工具、相同內容與 `requestId` 重試。草稿可用 `get_draft_status` 查各日一致的結果。原本的 `propose_itinerary` 仍逐日審核，`update_itinerary` 仍限單日。

## P9 直接寫入與操作紀錄

直接寫入預設關閉。助理重新連線時須請求 `trips:read`、該功能的讀取前提、`:draft` 與 `:write`。在 Web 明確同意各功能的直接寫入（可在「全部授權」全選），才可免逐筆審核。既有連線不會自動擴權。已授權的全旅行連線可在設定中降級，再於原同意範圍內恢復。無須修改用戶端清單、回呼網址或新增遷移。

| 直接寫入工具 | 除 `trips:read` 外的必要 scope | 操作範圍 |
| --- | --- | --- |
| `set_my_budget` | `budget:read budget:draft budget:write` | 更新本人總額或指定分類，保留其餘項目 |
| `update_itinerary` | `itinerary:read itinerary:draft itinerary:write` | 管理員每次追加一天的活動或調整一個活動的時間 |
| `append_itinerary_batch` | `itinerary:read itinerary:draft itinerary:write` | 管理員[逐日追加行程](#p17-批次支出與多日行程) |
| `create_expenses` | `members:read expenses:draft expenses:write` | [逐筆新增分帳支出](#p17-批次支出與多日行程) |
| `create_expense` | `members:read expenses:draft expenses:write` | 新增一筆支出與分攤，無須開放歷史明細 |
| `update_expense`、`delete_expense` | `members:read expenses:read expenses:draft expenses:edit expenses:write`，刪除另需 `expenses:delete` | [修改一筆支出、調整分帳或刪除](#p11-支出修改分帳調整與刪除) |
| `record_repayment` | `members:read settlement:read repayment:draft repayment:write` | 登記已完成的還款，不會轉帳 |
| `create_virtual_member`、`rename_virtual_member` | `members:read members:draft members:write` | 管理員新增或改名一位虛擬成員 |

直接工具沿用對應草稿的輸入格式與版本檢查。`update_itinerary` 的 `days` 限一個日期，偵測到重疊時停止，可改送草稿。正式交易內重驗連線、功能權限與旅行角色。單筆成功回傳 `tripId`、`requestId` 及 `status: "applied"`，不提供審核連結。即使已允許直接寫入，`propose_*` 仍只建立草稿，不能用相同請求 ID 將草稿改成直接寫入。

### 操作紀錄與重送處理

在 Web「我的 → 連接與管理 Meta Muse」底部查看本人有效連線最近 20 筆已處理的操作。每筆顯示助理、旅行、功能、直接寫入或人工審核、處理時間及套用、捨棄或衝突結果，行程按日列出。退團後隱藏旅行名稱。連線撤銷或到期後不再顯示。摘要只讀取結果欄位，不含金額、旅伴名單或對話。完整清單與本人復原見 [P15](#p15-操作紀錄明細與復原)。

處理時間與操作結果在同一筆交易儲存，重送不會更新原時間。紀錄自請求建立起保留 31 天，沿用草稿 TTL。舊資料沒有處理時間時不推算，未處理或單純到期的草稿也不列入。

助理若未收到操作結果，請以相同工具、授權、旅行、`requestId` 和內容重送。遇到重複鍵或資料庫寫入回覆遺失時，[共用寫入流程](../../src/lib/mcp/insertOnce.ts)依原帳號、連線和旅行查回同一筆，仍須通過內容比對。查無結果時回報失敗，避免把未知結果視為成功。收到 `WRITE_FAILED` 時，保留原請求重試。若收到 `RESOURCE_CHANGED` 或 `REQUEST_EXPIRED`，先重讀資料再決定是否發出新請求。

## P8 全旅行授權與權限管理

1. 新連線統一套用到所有現在與未來的旅行。即使尚無旅行也可授權。助理可讀取目前及日後建立、加入的所有旅行基本資訊（名稱、日期、本人角色、帳本幣別）。其他功能預設禁止。若不想分享全部旅行，請拒絕連接。
2. 在 Web「我的 → 連接與管理 Meta Muse」選「改為授權所有旅行」，核對功能並明確同意取代原範圍。預填原先每一趟都已同意的共同權限。未儲存時舊連線維持原狀。轉換後無法再改回指定旅行。舊版逐趟授權表單送出時會遭拒，須重新開啟授權頁。
3. 全旅行連線可切換禁止、唯讀、草稿或直接寫入。超出目前 OAuth 範圍時，依[既有連線的權限調整](#p12-既有連線的權限調整)完成重新授權。若要停止分享基本資訊，請撤銷整條連線。
4. 成員讀取是支出與結算的前提，登記還款另需結算讀取。新增支出可另外選擇是否分享歷史明細。取消前提會一併清除相依權限。行程及虛擬成員的提案與寫入限當下為管理員的旅行。關閉某類草稿後，既有待審連結也無法使用，恢復權限後仍需通過期限與版本檢查。

[授權服務](../../src/lib/mcp/oauth/grants.ts)以 `scope` 保存最近一次完成 OAuth 換發的權限上限，`allTripScopes` 記錄目前啟用的功能。缺少此欄位時沿用指定名單，空陣列代表所有旅行僅分享基本資訊。每次請求依現有成員資格與角色計算範圍。儲存核對登入帳號、來源、授權有效性與 `permissionRevision`，避免覆寫其他視窗的修改。草稿確認和直接寫入皆在交易內再檢查同一份授權。沿用現有集合與索引，P8 無新增環境變數或資料庫遷移。

## P7 虛擬成員新增與改名

部署前依[隔離環境設定](#隔離環境設定)核對資料庫及待執行遷移，建立[成員草稿查詢與 TTL 索引](../../migrations/20261213040000-mcp-member-drafts.js)。沿用已登記的 OAuth 用戶端，不用更改回呼網址。既有連線不會擴權。

1. 助理重新連線並請求 `trips:read members:read members:draft`。管理員授權讀取旅伴及建立虛擬成員草稿。如需接著分帳，另請求並勾選 `expenses:draft`。
2. 用 `list_members` 核對名單。同名時先釐清身分。以 `propose_virtual_member` 送出下方欄位。改名時改用 `propose_rename_member`，另帶 `memberId`，必須是該旅行中 `isVirtual: true` 的成員 ID。兩項工具共用同一旅行與授權下的 `requestId`，只在重送相同提案時沿用。
3. 授權本人在 `reviewUrl` 或「我的 → 連接與管理 Meta Muse」核對，可編輯名稱、確認或捨棄。一次處理一位旅伴。用 `get_draft_status` 確認為 `applied` 後，重新呼叫 `list_members` 取得最新 ID 與版本，再新增下一位或提出分帳。共用舊名單版本的草稿會衝突，請重新提案。

```json
{
  "tripId": "<旅行 ID>",
  "requestId": "<本次 UUID>",
  "expectedRevision": "<list_members 的 revision>",
  "displayName": "小林"
}
```

[成員交易](../../src/lib/memberManagement.ts)在確認時重驗管理員身分、名單版本與改名對象，與授權檢查、草稿終態及收據一併提交。改名沿用成員 ID，保留原分攤與還款。工具不會寄送邀請、變更真人帳號、刪除成員或調整權限。草稿最長有效 24 小時，授權撤銷、到期或失去管理權後無法審核，建立 31 天後由 TTL 清理。

## P6 支出分帳與還款

既有連線維持原權限。部署前核對目標資料庫及待執行的遷移，依[隔離環境設定](#隔離環境設定)建立[帳務草稿查詢與 TTL 索引](../../migrations/20261213030000-mcp-ledger-drafts.js)。已登記的用戶端沿用原有設定，變更權限須重新連線。完整帳務範例請求下列 scope，若需原有功能也要一併請求對應權限。

```text
trips:read members:read expenses:read expenses:draft settlement:read repayment:draft
```

1. 開放成員讀取，再選擇是否分享全團支出、結算或建立草稿。只做分帳提案可請求 `trips:read members:read expenses:draft`，無須授權歷史支出。還款提案需先選結算。重新查詢 `tools/list` 和 `list_trips` 核對可用權限。
2. 從 `list_members` 取 `ledger.baseCurrency`、成員 ID 與 `revision`。以 `isMe` 識別本人，同名時先詢問。用 `propose_expense` 送出以下格式。每單位原幣可換得的基準幣金額為 `exchangeRate`，同幣別固定 1。缺匯率須向使用者確認。日期為付款地日曆日。
3. 還款須先取得 `get_settlement` 的最新 `revision`，以帳本基準幣別提出 `propose_repayment`。建議轉帳不代表已付，僅可登記實際付款。支出與還款都不會發動金流。
4. 本人在 `reviewUrl` 或「我的 → 連接與管理 Meta Muse」修改、核對並確認或捨棄。助理用 `get_draft_status` 查詢結果，只有 `applied` 已入帳。權限、幣別、成員版本和還款的結算版本會在交易內重驗。遇到 `conflict` 先重讀後重新提案。網路中斷請重開同一連結，避免重建草稿。

```json
{
  "tripId": "<旅行 ID>",
  "requestId": "<本次 UUID>",
  "expectedRevision": "<list_members 的 revision>",
  "baseCurrency": "TWD",
  "date": "2027-01-14",
  "description": "晚餐",
  "category": "food",
  "amount": 600,
  "currency": "CNY",
  "exchangeRate": 4.5,
  "payerId": "<成員 A>",
  "memberIds": ["<成員 A>", "<成員 B>", "<成員 C>"],
  "split": { "mode": "equal" }
}
```

`amount`、`percent`、`shares` 模式需在 `split.values` 按 `memberIds` 順序傳入原幣金額、百分比或份數。金額和百分比的 `null` 均分餘額，份數的 `null` 視為 1。尾差依原有成員順序分配。[分攤預覽](../../src/lib/mcp/ledgerProposal.ts)與 Web 使用相同計算，確認時由[新增支出](../../src/lib/expenseCreate.ts)重新核對到分的結果。

```json
{
  "tripId": "<旅行 ID>",
  "requestId": "<另一個 UUID>",
  "expectedRevision": "<get_settlement 的 revision>",
  "baseCurrency": "TWD",
  "fromId": "<付款成員 B>",
  "toId": "<收款成員 A>",
  "amount": 900
}
```

[還款服務](../../src/lib/paymentWrite.ts)沿用原有收據及通知。兩類草稿的審核結果與帳務寫入同交易提交，最長 24 小時內可確認，建立 31 天後由 TTL 清理。草稿查詢不回傳本人審核時修改的內容。工具錯誤保留文字代碼，另有 `structuredContent.error` 與 `structuredContent.message`。

## P4 行程草稿

1. 依下方隔離環境設定建立 OAuth 與[行程草稿索引](../../migrations/20261213020000-mcp-itinerary-drafts.js)。助理請求 `trips:read itinerary:read itinerary:draft`，管理員授權行程讀取和草稿。舊連線須重新授權。
2. 用 `get_itinerary` 讀取旅行起迄日、當日與活動版本，再呼叫 `propose_itinerary`。一次最多 14 個不同日期、120 個活動，每日含原有活動最多 15 個。旅行必須有開始日期，沒有結束日期時傳 `expectedEndDate: null`。
3. 授權本人從 `reviewUrl` 或「我的 → 連接與管理 Meta Muse」進入 Web 審核。可編輯新增活動的名稱、地點和時間，既有活動只調整時間。逐日確認或捨棄，確認後該日變更對旅伴可見。以當地時鐘提示可能重疊，送出時若與已排活動或當日提案重疊，須調整或勾選確認。
4. 用同一連線呼叫 `get_draft_status`，傳入 `tripId`、`draftId`。逐日查看 `days[].status`，只有 `applied` 已寫入。部分日期已寫入時整體為 `partial`。遇到 `conflict` 先重讀再提案，毋須重送成功日期。草稿最長有效 24 小時，授權到期、撤銷或失去管理權後無法審核。

例如在尚無行程的日期新增活動，並修改另一天的既有活動時間。

```json
{
  "tripId": "<授權旅行 ID>",
  "requestId": "<本次草稿 UUID>",
  "expectedStartDate": "2027-01-10",
  "expectedEndDate": "2027-01-14",
  "days": [
    {
      "kind": "append",
      "date": "2027-01-11",
      "expectedDay": null,
      "dayTitle": "會津滑雪",
      "activities": [
        { "title": "貓魔滑雪", "type": "activity", "time": "09:00", "endTime": "15:00", "endDayOffset": 0 }
      ]
    },
    {
      "kind": "reschedule",
      "date": "2027-01-12",
      "expectedDay": { "id": "<當日 ID>", "revision": 3 },
      "activityId": "<活動 ID>",
      "expectedActivityRevision": 1,
      "time": "23:00",
      "endTime": "01:00",
      "endDayOffset": 1
    }
  ]
}
```

每個日期只能選一種操作。`append` 可新增多個活動，已有行程時須提供 `expectedDay` 的 ID 與版本並省略 `dayTitle`。`reschedule` 僅可調整一個活動在原日期的起迄時間。結束時鐘早於開始時必須明確指定相差日數，系統不推測隔日。不支援移動開始日期、刪除、整日覆蓋或傳入備註與訂位碼。追加活動可依 [P14](#p14-收據與附件上傳) 傳入附件票券。

## P3 個人預算草稿

1. 依下方隔離環境設定建立 OAuth 與[草稿索引](../../migrations/20261213010000-mcp-budget-drafts.js)。助理請求 `trips:read budget:read budget:draft`。使用者可選預算唯讀或草稿權限。舊連線需重新授權，P1 本機模式維持唯讀。
2. 助理先用 `get_my_budget` 取得 `ledger.baseCurrency` 與 `revision`，再依[工具契約](#工具契約)呼叫 `propose_my_budget`。可改 `setTotal`、`setCategories` 或兩者。每個分類只能出現一次，未列項目保留，不接受刪除、零元、超過兩位小數、跨幣別或無變動的提案。
3. 本人開啟 `reviewUrl` 或從「我的 → 連接與管理 Meta Muse」查看最近 50 筆待審草稿。核對旅行、助理、幣別及差異，可修改提案金額後確認或捨棄。僅本人預算會變動，不新增支出。草稿有效期為 24 小時與授權剩餘時間兩者中較短者。撤銷、變更密碼、退團後無法再審核。
4. 同一連線用 `get_draft_status` 傳入 `tripId` 和 `draftId` 查詢結果。只有 `applied` 代表已更新。其餘為 `pending`、`discarded`、`expired` 或 `conflict`。若 Web 或 App 先改過預算，須重讀後重新提案。回應遺失時重新開啟原連結即可查看同一筆結果。

草稿只保存本人的預算快照與提案。草稿的不可變版本以伺服器產生的操作 UUID 識別。本人確認時在同一筆旅行交易重驗 OAuth 授權、成員與帳本，沿用 `budget.set` 的版本檢查和收據，與草稿終態一起提交。重複提交讀取已保存的結果。草稿建立 31 天後由 TTL 清理，涵蓋最長 30 天的授權。測試命令見下方「協定與驗證」。

## P2 OAuth 旅行授權與撤銷

使用者在助理端發起連線，登入 Travel Budget 後核對助理、回呼網域及本人帳號，同意後分享[所有現在與未來的旅行](#p8-全旅行授權與權限管理)基本資料，可分別加選行程、本人預算、旅伴與帳務權限，預設都不勾選。拒絕不產生授權。到「我的 → 連接與管理 Meta Muse」查看每次授權、最後使用及到期時間，撤銷會停止該連線後續讀取和續期。已傳給第三方的資料無法收回。超出原 OAuth 權限須重新同意，舊連線可分別撤銷。

### 隔離環境設定

1. 確認 Web 指向測試用 MongoDB replica set，執行 `pnpm --filter @travel-budget/web migrate:up` 建立[授權查詢與 TTL 索引](../../migrations/20261212100000-mcp-oauth-grants.js)。此命令會套用所有待執行的遷移。到期與撤銷判斷不依賴背景清理。
2. 將 Web 的 `APP_URL` 設為對外 HTTPS 來源並重新啟動，開發環境可使用本機回送位址的 HTTP URL。Muse 使用[內建登記清單](../../src/lib/mcp/oauth/clients.ts)。

   ```dotenv
   APP_URL=https://budget.example
   ```

3. 在 Muse 填入 `https://budget.example/api/mcp` 並使用[動態註冊](#助理自動取得-client-id)。未帶權杖的 POST 回 401，指向 `/.well-known/oauth-protected-resource/api/mcp`，授權伺服器資訊在 `/.well-known/oauth-authorization-server`。未設 `APP_URL` 即停用 OAuth；啟用時會停用 P1 憑證，設定無效時拒絕服務（`503`）。

### 協定與驗證

- `GET /oauth/authorize` 使用 `response_type=code`、`client_id`、`redirect_uri`、隨機 `state`、`code_challenge_method=S256`、`code_challenge` 及指向完整 MCP URL 的 `resource`。空白分隔的 `scope` 預設為 `trips:read`，可追加 `itinerary:read`、`itinerary:draft`（需同時請求 `itinerary:read`，限管理員）、`budget:read`、`budget:draft`（需同時請求 `budget:read`）、`offline_access`。[帳務權限](#p6-支出分帳與還款)與[虛擬成員草稿](#p7-虛擬成員新增與改名)另行選擇。[直接寫入](#p9-直接寫入與操作紀錄)另需相應權限。同意畫面有效 10 分鐘。用戶端須驗證回呼的 `state` 和 `iss`。
- `POST /oauth/token` 以 URL 編碼表單傳送用戶端身分、相同的 `resource`、`grant_type=authorization_code`、`redirect_uri`、`code_verifier` 和 2 分鐘內有效的一次性 `code`。實際權限以回傳的 `scope` 和 `list_trips` 各旅行權限為準。MCP 使用 Bearer access token，最長 15 分鐘。
- 只有請求且另行勾選離線存取才核發 refresh token。續期傳送用戶端身分、`resource`、`grant_type=refresh_token` 和 `refresh_token`。每次輪替立即取代前一組，最長自首次交換起 30 天。避免並行兌換，重用仍在效期內的舊憑證會撤銷同一連線。用戶端可向 `POST /oauth/revoke` 以表單提交用戶端身分與 `token` 撤銷。
- 執行 `pnpm --filter @travel-budget/web exec vitest run src/__tests__/mcp` 驗證表單、授權流程和路由。依[隔離資料庫說明](../../../../docs/DEVELOPMENT.md#契約與驗證)執行 `pnpm --filter @travel-budget/web test:member-db`，驗證並行兌換、跨帳號撤銷及退團後的資料隔離。對外開放前仍需真實助理回呼與續期驗收。

### OAuth 與工具呼叫診斷

在 Vercel 依時間與 `clientId` 查 `MCP OAuth` 和 `MCP tool call`，再按 `grantId` 分開追蹤。相同助理可以有多條連線。每筆的 `requestId` 由後端產生，與助理寫入用的冪等 ID 分開。未通過簽章驗證的憑證不提供連線識別碼。

- `MCP OAuth` 的 `operation` 區分首次交換（`code`）、權限升級（`upgrade`）、續期（`refresh`）、撤銷（`revoke`）與存取檢查（`access`）。查 `status`、`error`、`reason`。續期成功可比對 `issuedGeneration`、`expiresIn`（秒）與 `refreshIssued`。工具清單成功也會留下 `access` 紀錄。
- 續期的 `timingsMs` 依序記錄取得連線（`connect`）、限流（`rateLimit`）、驗章（`verify`）、授權與帳號檢查（`grant`、`user`）、原子輪替（`rotate`）、簽發（`sign`）及建立回應（`response`）。失敗只記到最後執行的步驟，重放觸發撤銷另記 `revoke`。
- 按執行區域 `region` 及 `firstTokenRequest`（此模組首次處理權杖請求）分組，對照 Vercel 的冷啟動與請求時間。連線池重用時，首筆資料庫操作仍可能花時間建立實體連線。暖機後續期暫以 `durationMs` 低於 500 ms 為目標，從進入處理函式計至建立回應，不含平台啟動及網路送達。另確認 Muse 後續使用新版本。
- 遇到 401，先比對同一連線最近核發的版本與 `tokenGeneration`。權杖版本不符會出現 `generation_mismatch`，到期為 `expired_token`，缺少憑證為 `missing_bearer`。若為 `grant_inactive`，查之前的撤銷或到期紀錄。設定頁撤銷另記 `MCP authorization revoked`。
- 交換時若送來的版本已落後於 `grantGeneration`，記為 `stale_generation`。讀取時版本相同、原子更新未成功則記為 `rotation_conflict`，仍須查是否有並行更新、撤銷或到期。以 `familyRevoked: true` 確認該次操作實際撤銷了這條連線的權杖。
- `MCP tool call` 的 `durationMs` 包含授權與解析，`toolDurationMs` 只計工具執行。單筆拒絕查 `errorCode`，批次部分成功（`partial`）或全部失敗查 `errorCodes` 與 `failedCount`。只記已知工具名稱與錯誤碼，不記憑證、工具參數、回傳內容或原始例外。

## P1 本機唯讀原型

[`POST /api/mcp`](../../src/app/api/mcp/route.ts) 支援無狀態 Streamable HTTP 的 JSON 回應、`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。以 [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 為主要協定版本。P1 僅實作這個子集，無 SSE、OAuth、寫入或外部連線。正式環境與未設定授權時回 404。

使用此模式時請留空 `APP_URL`。測試命令見上方「協定與驗證」。

### 手動試用

先依 [Web 設定](../../README.md#3-設定環境變數)將 Web 指向隔離的本機 MongoDB replica set，填入測試帳號及所屬旅行的 ObjectId。以下命令在專案根目錄執行。只將查詢用的雜湊傳給 Web，原始憑證保留在目前 shell，用完即清除。僅限本機測試，不要開公開隧道或把憑證傳給外部助理。

```bash
actor_id='替換為帳號 ObjectId'
trip_id='替換為旅行 ObjectId'
token=$(openssl rand -hex 32)
token_hash=$(printf '%s' "$token" | openssl dgst -sha256 -r | cut -d' ' -f1)
expires=$(node -p 'new Date(Date.now() + 3600000).toISOString()')
MCP_LOCAL_GRANTS=$(printf '[{"tokenHash":"%s","expiresAt":"%s","actorId":"%s","trips":[{"tripId":"%s","scopes":["itinerary:read","budget:read"]}]}]' "$token_hash" "$expires" "$actor_id" "$trip_id") \
  pnpm --filter @travel-budget/web dev --hostname 127.0.0.1 --port 3100 &
```

伺服器啟動後，在同一個 shell 測試。每個請求都驗證憑證及有效期。每筆旅行授權有列表讀權，可各自移除行程或預算 scope。移除授權後重啟服務即撤銷，客戶端不可傳入 actorId。

```bash
mcp_local_post() {
  printf 'Authorization: Bearer %s\n' "$token" | curl -sS -H @- \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -H 'MCP-Protocol-Version: 2025-11-25' --data "$1" http://127.0.0.1:3100/api/mcp
}
mcp_local_post '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"local","version":"dev"}}}'
mcp_local_post '{"jsonrpc":"2.0","method":"notifications/initialized"}'
mcp_local_post '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
mcp_local_post '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_trips","arguments":{}}}'
for tool in get_itinerary get_my_budget; do
  mcp_local_post "$(printf '{"jsonrpc":"2.0","id":"%s","method":"tools/call","params":{"name":"%s","arguments":{"tripId":"%s"}}}' "$tool" "$tool" "$trip_id")"
done
unset token
```

測完用 `jobs` 找到該開發服務，切回前景後以 Ctrl+C 結束。每份測試授權最多 20 趟旅行。行程按活動開始日列出，每次最多 14 個行程日，可帶 `afterDay` 接續 `nextAfterDay`，或同時帶 `from`、`to` 篩選最多 14 個日曆日。未定出發日的旅行可依日號查詢。未授權、已退團與不存在的旅行均回 `NOT_FOUND`。

## 使用情境

使用者連接 Travel Budget，登入後允許讀取行程、讀取本人預算及建立兩類草稿。之後可以對助理說「幫我把會津滑雪第二天下午排去貓魔滑雪，餐費預算調到新台幣 8,000，其他不動」。

1. 助理取得授權旅行和日期，檢查第二天已有活動與預算幣別。旅行不唯一、日期不明或幣別不同時先釐清。沒有行程管理權時仍可在對話提供建議，亦可單獨處理本人預算。
2. 助理提出行程與預算兩份獨立草稿，回報「待確認」。使用者可從 Web 設定分別開啟、編輯、接受或捨棄。清楚標示行程會讓旅伴看到，預算只影響自己。拒絕一項不影響另一項。
3. 助理下次查詢結果時，按實際提交結果回報。排入行程不代表已訂票，預算調整不產生支出。外部助理可自行規劃，後端接收結構化資料，無須再呼叫站內模型解析。

## 連接方式

P2 沿用 P1 的 [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports) JSON 子集。採 Node runtime，跨請求狀態存既有 MongoDB。工具走 Web 後端 [v2 帳本 context](../../src/lib/ledger.ts) 及既有領域服務。Web cookie 與 Mobile bearer 不能呼叫 MCP。

依 [Meta Muse 官方說明](https://www.meta.com/help/superintelligence/1687253048996149/)建立 Custom Connector，填入[連線設定](#p211-oauth-用戶端設定)。隔夜續期、隨手記降權與行程票券測試見 [Muse 驗證結果](#2026-12-16-驗證結果)。

## 授權與撤銷

- 依 [MCP 授權規格](https://modelcontextprotocol.io/specification/latest/basic/authorization)保留預先登記的公開用戶端，支援 [Muse 自動取得 Client ID](#助理自動取得-client-id)。Web 以 `jose` 簽驗專用授權碼和權杖，分別衍生簽章金鑰，資料庫不保存原始憑證。
- 登入與同意畫面使用 Web session。後端保存授權紀錄，綁定帳號、OAuth client、選擇的旅行範圍及功能權限、到期和撤銷時間。工具僅接受 MCP 專用 token，逐次驗簽或查驗 token、核對 issuer、audience、期限及授權紀錄。身分從憑證取得，拒絕由參數指定本人。
- 每次讀取檢查帳號驗證版本與目前的旅行成員資格，變更密碼後舊權杖失效。草稿查詢與提交重驗授權。
- 每分鐘限制同意 20 次／帳號、換發與撤銷合計 300 次／用戶端、MCP 120 次及預算、行程、帳務（支出與還款合計）、虛擬成員（新增與改名合計）、旅行（建立與修改合計）各 20 次新請求／帳號與用戶端。草稿與直接寫入共用該類額度。紀錄工具、授權識別碼、時間與結果，不記 token、原始對話、預算金額或訂位資料。所有旅行文字當作資料處理，不得改變工具權限。

## 工具契約

| 工具 | 需要的權限 | 行為 |
| --- | --- | --- |
| `list_trips` | `trips:read` | 只列已授權且仍屬成員的旅行 ID、名稱、本人角色、日期、基準幣別與可用權限 |
| `get_trip_settings` | `trip-settings:read`（限管理員） | 讀取旅行名稱、說明、起訖日期、目的地座標、基準幣別與版本 |
| `propose_trip_create`、`create_trip` | `trip-create:draft`（直接寫入需 `trip-create:write`，僅全旅行授權） | 建立新旅行草稿或直接建立，由本人擔任管理員 |
| `propose_trip_update`、`update_trip` | `trip-settings:read`、`trip-settings:draft`（直接寫入需 `trip-settings:write`，限管理員） | 提案或直接修改旅行名稱、說明、起訖日期與目的地座標 |
| `get_itinerary` | `itinerary:read` | 指定旅行與日期範圍讀取日和活動 ID、標題、時間、跨日、地點名稱與版本，排除日說明、備註、訂位碼與票券 |
| `propose_itinerary` | `itinerary:read`、`itinerary:draft`（限管理員，含 `uploadIds` 另需 `itinerary:attach`） | 1–14 天，每日可追加活動或調整一個活動在原日的時間，逐日審核 |
| `update_itinerary` | 同上，另需 `itinerary:write` | 直接寫入，限 1 天，追加活動或調整一個活動在原日的時間 |
| `propose_itinerary_batch`、`append_itinerary_batch` | `itinerary:read`、`itinerary:draft`（限管理員，直接寫入另需 `itinerary:write`，含 `uploadIds` 另需 `itinerary:attach`） | 1–10 天，僅追加活動，每個日期使用獨立的 `requestId`，可逐日重試 |
| `propose_itinerary_edits`、`edit_itinerary` | 同上，另需 `itinerary:edit`（含刪除活動另需 `itinerary:delete`；限管理員） | 批次編輯多日標題、活動（含唯寫備註）、跨日移動、排序、附件及刪除 |
| `get_my_budget` | `budget:read` | [readBudget](../../src/lib/budgetRead.ts) 的本人總額、分類、分攤進度、剩餘、幣別與版本；未設定與零分開 |
| `propose_my_budget`、`set_my_budget` | `budget:read`、`budget:draft`（直接寫入需 `budget:write`） | 調整本人正數總額或分類預算，採帳本幣別與既有到分規則 |
| `list_members` | `members:read` | 列出成員 ID、顯示名稱、是否虛擬、本人標記、名單版本與基準幣別 |
| `propose_virtual_member`、`create_virtual_member`、`propose_rename_member`、`rename_virtual_member` | `members:read`、`members:draft`（直接寫入需 `members:write`；限管理員） | 新增可參與分帳的虛擬成員或依成員 ID 改名 |
| `list_expenses` | `members:read`、`expenses:read` | 付款人、分攤、`itineraryDayIds` 與支出明細；每頁 20 筆，支援 `itineraryDayId` 等篩選與 `cursor`，排除附件及標籤 |
| `propose_expense`、`create_expense`、`propose_expenses`、`create_expenses` | `members:read`、`expenses:draft`（直接寫入需 `expenses:write`；含 `uploadIds` 另需 `expenses:attach`） | 單筆或多筆（1–10 筆）新增分帳支出，支援四種分攤與 `itineraryDayIds` |
| `get_expense`、`propose_expense_update`、`update_expense` | `members:read`、`expenses:read`、`expenses:draft`、`expenses:edit`（直接寫入另需 `expenses:write`） | 讀取單筆支出（含 `itineraryDayIds`）與版本，或進行 `basic`（含 `itineraryDayIds`）／`split` 修改 |
| `propose_expense_delete`、`delete_expense` | 同上，另需 `expenses:delete`（直接寫入另需 `expenses:write`） | 刪除單筆支出及其留言，移除收據連結，清理不再被引用的附件 |
| `prepare_attachment_upload` | 收據需 `members:read`、`expenses:draft`、`expenses:attach`。行程票券限管理員，需 `itinerary:read`、`itinerary:draft`、`itinerary:attach` | 簽發 120 秒有效、不可覆寫的 R2 `PUT` 上傳網址，最多 8 MiB |
| `propose_expense_receipts`、`attach_expense_receipts` | `members:read`、`expenses:read`、`expenses:draft`、`expenses:edit`、`expenses:attach`（直接寫入另需 `expenses:write`） | 將已上傳的收據關聯至既有支出，不更動金額與分攤 |
| `get_settlement` | `members:read`、`settlement:read` | 全團支出總額、各成員餘額、建議轉帳與結算版本，排除還款備註 |
| `propose_repayment`、`record_repayment` | `members:read`、`settlement:read`、`repayment:draft`（直接寫入需 `repayment:write`） | 登記已完成的基準幣還款（不進行實際轉帳） |
| `list_checklists` | `checklists:read` | 分頁讀取待辦、打包與購物清單及版本 |
| `propose_checklist`、`create_checklist`、`propose_checklist_update`、`update_checklist` | `checklists:read`、`checklists:draft`（直接寫入另需 `checklists:write`） | 新增清單、增修項目與指派待辦，打包項目僅能變更本人勾選 |
| `list_notes` | `notes:read` | 分頁讀取共享隨手記及版本，排除照片附件 |
| `propose_note`、`create_note`、`propose_note_update`、`update_note` | `notes:read`、`notes:draft`（直接寫入另需 `notes:write`） | 新增或修改文字及置頂狀態，保留照片附件與轉行程狀態 |
| `get_draft_status` | 有任一有效的 `:draft` 權限就會列出工具。查詢時須具備該草稿所屬功能的 `:draft`、所需進階編輯、刪除或附件權限及對應角色 | 僅限本人同一助理連線。建立旅行只需草稿 ID，其餘須指定旅行與草稿 ID。只回傳狀態，不含審核時改寫的內容 |

上表合計 **48 項工具**：**18** 項提案工具（`readOnlyHint: false`、`destructiveHint: false`、`idempotentHint: true`）、**18** 項直接寫入工具（`readOnlyHint: false`、`destructiveHint: true`、`idempotentHint: true`）、**1** 項附件上傳工具（`readOnlyHint: false`、`destructiveHint: false`）與 **11** 項唯讀工具（`readOnlyHint: true`）。助理無法自行核准草稿。若要從訂房郵件自動帶入活動，由助理另行取得郵件權限，只傳必要欄位。

例如本人原有總額 50,000、住宿 20,000、餐費 6,000，僅調整餐費時，工具輸入可如下。

```json
{
  "tripId": "<授權旅行 ID>",
  "requestId": "<本次草稿 UUID>",
  "expectedRevision": "<讀取時的預算版本>",
  "baseCurrency": "TWD",
  "setCategories": [{ "category": "food", "amount": 8000 }]
}
```

後端保留總額 50,000 和住宿 20,000，只將餐費改成 8,000。[既有預算寫入](../../src/lib/webSettingsWrite.ts)接收完整設定且[零會移除該項](../../src/lib/budgetWrite.ts)，所以提案只接受正金額，刪除另行設計。採帳本幣別與既有到分規則。不得以零補缺值或自行換匯。

## 確認與可靠性

1. 草稿以授權、旅行及 requestId 去重，同鍵不同內容拒絕。保存建立者、原版本、結構化變更、草稿版本、狀態與到期時間。預設 24 小時內確認。讀取時檢查到期，已確認但結果不明的操作獨立保存至查明。
2. 審核連結只負責定位。Web 驗證登入本人，GET 不寫入，確認須防跨站請求並綁定當前草稿版本與使用者看過的內容，拒絕僅憑助理送出 `confirmed: true`。確認時以原子條件更新鎖定內容與每項操作 UUID，避免重複點擊。正式交易內重驗角色、授權有效性和資源版本。
3. 新增多日行程沿用[提案檢查](../../src/lib/mcp/itineraryProposal.ts)與[按日追加流程](../../src/lib/itineraryAppend.ts)，保留 operationId 與逐日結果。新增前檢查旅行日期、當日版本或預期尚不存在、容量與重疊警示。修改既有活動用 [writeItinerary](../../src/lib/itineraryWrite.ts)，由服務端保留未開放欄位，包含訂位碼及附件。預算沿用本人 HMAC revision 與 `budget.set`。任一衝突都要重讀並重新確認，禁止靜默覆寫。
4. 行程依日期分開提交，每日的變更和審核結果在同一交易寫入。追加以 operationId 和日期去重，調整時間使用各日專屬 UUID 與活動寫入收據。若回應遺失，重新開啟原連結查詢當日結果。

## 開發順序與驗收

1. **P1 唯讀原型**。以測試帳號驗證三項查詢。未授權與不存在的旅行回應一致。確認無訂位碼、附件及他人預算外洩。
2. **P2 OAuth**。以兩個測試帳號、兩趟旅行驗證授權、續期與撤銷，完成正式環境開放前的限流及稽核。
3. **P3 個人預算**。已實作草稿、Web 審核與恢復。模擬資料測試涵蓋單一分類、JPY、跨帳號、過期、版本衝突及回應遺失。隔離資料庫並行確認通過。
4. **P4 行程**。已實作新增活動與原日調時。模擬測試涵蓋跨日、容量、版本衝突、降權、私密欄位與逐日結果。隔離資料庫並行確認通過，待跨端驗收。
5. **P5 跨平台驗收**。Muse 實測進度見 [P22](#p22-統一驗收)。
6. **P6 帳務**。已加入三項讀取與兩項提案，涵蓋分攤、跨旅行授權、過期與重試測試。並行確認與回滾已通過隔離資料庫測試。
7. **P7 虛擬成員**。已加入新增與改名提案、Web 審核及權限測試。並行確認、名單衝突和分帳參照保留已通過隔離資料庫測試。
8. **P8 全旅行授權**。已加入每個連線的權限編輯與舊連線升級。測試涵蓋新增旅行、退團、降權、重複儲存及續期，隔離資料庫結果見 [P22](#隔離資料庫驗收)。
9. **P9 直接寫入與操作紀錄**。已實作按功能授權、操作紀錄與重送處理。測試涵蓋權限降級、重送與草稿隔離，隔離資料庫並行重送通過。
10. **P10 行程批次編輯與刪除**。已實作跨日移動、活動與日標題編輯、排序和獨立刪除授權。已測角色、範圍、整批衝突與重送，並行移動及附件清理排程已通過隔離資料庫測試。
11. **P11 支出修改、分帳調整與刪除**。已加入單筆查詢、修改與刪除的草稿和直接寫入。已測降權、外幣分攤、版本衝突與刪除重送，並行修改與舊草稿衝突已通過隔離資料庫測試。
12. **P12 既有連線的權限調整**。已測編輯時保留勾選、降權、密碼驗證、重新授權、取消、逾時與舊權杖失效。隔離資料庫已驗證並行改權，Muse 升降權結果見 [P24](#功能權限快速設定)。
13. **P13 建立旅行與編輯基本資料**。已測首趟旅行、授權與降權、重送、日期、版本衝突及草稿審核。並行建立和修改已通過隔離資料庫測試。
14. **P14 收據與附件上傳**。已實作 `prepare_attachment_upload`、收據新增／補附與行程附件的草稿／直接寫入、檔頭 magic bytes 驗證、Web 預覽與過期清理 cron。Muse 實機 `PUT` 已通過，部署索引與清理待核對。
15. **[P15 操作紀錄明細與復原](#p15-操作紀錄明細與復原)**。已測篩選、審核後差異、降權、版本衝突與重送，[隔離資料庫](#隔離資料庫驗收)已驗證預算、行程與支出復原，實機操作仍待驗收。
16. **P16 平台專屬附件匯入已移除**。Muse 使用 [P14 簽名上傳](#p14-收據與附件上傳)。
17. **[P17 批次支出與多日行程](#p17-批次支出與多日行程)**。已測分筆審核、部分失敗、相同 ID 重送、跨日撞期及撤權。實機範圍見 [P22](#p22-統一驗收)。
18. **[P18 擴充復原](#p18-擴充復原)**。已測行程時間／同日文字修改與支出金額、付款人、外幣分帳復原，核對預算、分攤與結算還原，並驗證旅伴修改衝突、撤權／降權、資料不完整說明與單次復原。實機範圍見 [P22](#p22-統一驗收)。
19. **[P19 支出關聯行程日](#p19-支出關聯行程日)**。已測支出查詢與 `itineraryDayId` 篩選、單筆與批次新增、`basic`／`split` 修改（省略保留、取代與 `[]` 解除）、跨旅行與已刪除日期拒絕、Web 審核、P18 復原及多日統計不重複計入與分帳不變。實機範圍見 [P22](#p22-統一驗收)。
20. **[P20 旅行清單與隨手記](#p20-旅行清單與隨手記)**。已測清單／隨手記獨立授權、非管理員成員存取、`packing` 只勾選本人與 `todo`/`shopping` 共用狀態、成員指派、筆記附件隱藏與修改保留、並行版本衝突、撤權拒絕、操作紀錄與 Web 同意頁。部署時仍須核對目標環境索引。
21. **[P21 功能與權限盤點](#p21-功能與權限盤點)**。已逐項盤點 Web、48 項 MCP 工具、32 項可選權限、OAuth 同意頁與四語系文案，整理保留在 Web 的功能清單與完整工具契約；並以自動化測試驗證結構一致性、舊連線不擴權、保留既有勾選、重新授權、降權及撤銷後的工具可見性、實際呼叫與待審草稿阻擋。實機範圍見 [P22](#p22-統一驗收)。
22. **[P21.1 OAuth 用戶端設定](#p211-oauth-用戶端設定)**。已改用伺服器端常數及站台網址。實機範圍見 [P22](#p22-統一驗收)。

如需原生 App 審核，再於 `packages/contracts` 定義版本化 HTTP 契約並產生及驗證 OpenAPI。團體共同預算需要另定所有權與計算規則。
