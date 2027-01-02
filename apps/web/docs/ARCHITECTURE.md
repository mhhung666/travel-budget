# 架構摘要

本頁保留理解現有功能所需的結構。產品能力見 [FEATURES.md](FEATURES.md)，安裝與環境設定見 [專案 README](../README.md)。

## Workspace 邊界

此應用位於 `apps/web`（`@travel-budget/web`），原生 App 位於 `apps/mobile`；兩者在同一 repository 維護、各自版本與發布。Web 仍擁有業務後端、MongoDB models、migrations 與外部服務。B1 提供 `/api/v2` 帳本契約，B2 Web／B3 Mobile 已接新版帳本讀寫；B5d-1 起 Mobile 只送 v2，B5d-2 已刪除原生 `/api/v1`。跨應用文件見 [repository 入口](../../../docs/README.md)。

共用 [packages/contracts/src/](../../../packages/contracts/src/index.ts) 依領域拆分子模組並由 `src/index.ts` 統一匯出 API DTO、Zod runtime schema、共用幣別／金額顯示（`formatLedgerAmount`）與行程日期／延續提示純函式，透過 `@travel-budget/contracts` 匯入。它不包含 Mongoose、Server Actions 或 server SDK；Web 的 [contract.ts](../src/lib/mobile/contract.ts) 只保留薄 adapter，且 `eslint.config.mjs` 與測試同時禁止 `src/components`、`src/hooks` 與 `'use client'` 模組匯入伺服端 SDK／資料庫模組。

依賴在根目錄使用共用 lockfile 安裝；Node.js 使用 24。Web 開發、測試、migration 與 PWA 指令在 `apps/web` 執行，或從根目錄使用 `pnpm --filter @travel-budget/web <script>`。Web 版本仍由本目錄的 `package.json.version` 注入。

## 核心資料流

Next.js App Router 與 React 組成介面，TanStack Query 負責查詢、重新整理及瀏覽器快取。主要業務操作透過 Server Actions，資料由 Mongoose 存入 MongoDB；API routes 另處理 MCP、公開分享、匯率、排程與手機 `/api/v2` 等入口。

[主導覽](../src/components/layout/useOverviewPrefetch.ts)只為目前帳號已讀取的旅行清單和地圖啟用完整路由預載。地圖還需當地今天的全部年份地點。頁面仍由原查詢讀取資料，依有效時間背景更新。快取還原中、已失效或離線時維持預設導覽，不延長查詢存活時間。

成員點選旅行卡時，若已連線且沒有其他查詢或寫入進行中，[行程首頁](../src/hooks/queries/useLandingRead.ts)可在換頁時先讀取尚未快取的旅行。頁首與行程共用這次讀取。僅顯示卡片或滑鼠停留不會觸發這項查詢。

直接開啟旅行時，登入者在快取還原後優先讀取頁首。開啟期間可先顯示列表快取內同一趟旅行的名稱，成員資格、幣別和預算以頁首資料為準。頁首或行程首頁確認成員資格後，[分帳資料](../src/hooks/queries/tripFormReads.ts)優先於相片、草稿和標籤開始讀取，表單與頁面共用帳號和成員名冊查詢。行程頁只在有行程日時讀取成員相簿。行程與相簿頁在確認失去權限時隱藏快取相片並關閉檢視器。

列表「記支出」或「記這站」在按下或取得焦點時先讀取該旅行的頁首。全域入口在旅行外只準備可直接記帳的單一目標，需要選擇旅行時不預讀各趟名冊。離線、還原快取或寫入中略過預讀。表單仍須確認本人在名冊內和帳本幣別才能送出。

[旅行修改](../src/hooks/queries/tripListCache.ts)成功後，取消舊查詢並停用修改前的首頁讀取。以伺服器結果更新已載入且 ID 相符的旅行，列表、頁首與另一入口只同步名稱和起訖日。保留各自的權限、帳務與尚未確認的支出，再從背景重讀。

成員查詢的 `NOT_FOUND` 仍可能對應有效的公開分享。[旅行讀取](../src/hooks/queries/fetcher.ts)收到公開端點的 HTTP 404 才回報連結失效，停止自動重試並隱藏舊內容。頁面只提供返回旅行列表的入口，不揭露私人旅行是否存在。暫時失敗沿用一次自動重試，初次載入由頁首統一顯示重試按鈕。

[旅行分頁導覽](../src/hooks/queries/useTripTabNavigation.ts)在點選時才用[目的頁的查詢](../src/hooks/queries/tripTabReads.ts)補讀缺少的資料。等待期間立即顯示目的頁的骨架，舊內容隱藏並暫停互動，取消後可原地恢復。資料備妥或經過 450 毫秒就交給路由繼續處理。使用者另選分頁、返回或改道時，原查詢仍可填入自己的快取，但不再觸發跳頁。離線、還原快取或寫入中則直接交由目的頁處理。

| 程式位置                             | 職責                                                           |
| ------------------------------------ | -------------------------------------------------------------- |
| [src/app](../src/app/)               | 頁面、路由與 API（如 `trips/[id]/page.tsx` 薄頁面殼層）        |
| [src/components](../src/components/) | 旅程、支出、統計、相簿與對話框組（如 `ItineraryPageDialogs`）  |
| [src/actions](../src/actions/)       | 業務操作、授權與資料寫入                                       |
| [src/hooks](../src/hooks/)           | 頁面／表單狀態協調（如 `useItineraryPageController`）與快取更新 |
| [src/models](../src/models/)         | 帳號、旅程、支出、還款及其他資料模型  |
| [src/lib](../src/lib/)               | 分帳、權限、儲存、通知、MCP 與離線同步 |
| [src/i18n](../src/i18n/)             | 繁中、簡中、英文、日文                |
| [migrations](../migrations/)         | 資料結構、索引與回填遷移              |

## 瀏覽器效能回報

根 layout 只掛載一次 [WebVitals](../src/components/WebVitals.tsx)。Speed Insights 和 Web Analytics 共用 `beforeSend`，清理 `url` 及可能出現的 `route`，只保留已知頁面範本或第一層路徑。未知區段不回報。[全站標頭](../next.config.ts) 採 `strict-origin`，避免同源監測請求的 `Referer` 帶出邀請碼、OAuth 參數或旅行 ID，並保留表單驗證需要的 `Origin`。頁面不另設 `same-origin` 覆蓋這項政策。

[Service Worker](../src/sw.ts) 讓預設與 [Vercel 建置時產生的監測腳本](https://vercel.com/docs/speed-insights/troubleshooting) 走網路，避免讀到舊版 JS。回報採 POST，現行 CSP 的 `frame-ancestors` 不限制腳本或連線。

OAuth 登入會經過 `/login?redirect=…` 及 `/?redirect=…`，兩處都可能含完整授權參數或邀請碼。這些請求只走網路，新版 Service Worker 啟用時也會從頁面快取移除舊的登入轉址，保留一般首頁、離線帳本及待送支出。

Web 登入、註冊和登出由 [`POST /session`](<../src/app/(auth)/session/route.ts>) 接收同源 JSON，沿用現有帳號驗證、限流和 Cookie。Origin 必須符合外部協定與 Host，非預設連接埠也須相符。反向代理須保留 Host、覆寫 `X-Forwarded-Proto`。若瀏覽器提供 `Sec-Fetch-Site`，只接受 `same-origin`。

回應一律 `no-store`。完成 Cookie 變更回空白 `204`，避免導向時 WebKit 中斷頁面串流。註冊後若帳號版本已變更或無法建立 Cookie，保留新帳號、嘗試清除舊 Cookie 並回空白 `201`，表單保留回跳目標並提示重新登入。登出立即移除私人畫面，清理結束後完整換頁，讓 Service Worker 取得離線重開需要的 HTML。[登入與離線驗收](../../../docs/DEVELOPMENT.md#契約與驗證)涵蓋這條流程。

同一瀏覽器的分頁共用 Cookie。旅行清單、帳號、個人統計、通知與設定操作會帶上原分頁的帳號，伺服器核對目前登入，不符即拒絕。這個值只能阻止操作，不能授權。登出可帶 `expectedAccount` 核對已驗簽的 Cookie，保留舊請求格式。符合時先移除 Cookie，再嘗試撤銷這次登入。若資料庫無法連線，仍可在本機登出，伺服器會記錄警告，其他已持有該 Cookie 的副本仍可能有效。

「我的」只在使用者點選後才載入 `/settings/assistants`、`/settings/sessions` 和 `/settings/delete-account`，避免切頁或登出時 WebKit 中斷私人頁面的背景請求。這三頁只走網路。工作階段及刪帳清單不寫入持久化查詢。

登入、註冊取得新登入、登出或改密碼成功後，Web 用短暫的 `storage` 事件通知其他分頁，不傳送帳號或憑證。已登入的舊分頁收到通知或帳號不符的回應時，隱藏內容並暫停同步，保留原帳號的待送資料。還原快取時若本人資料與分區不符，捨棄混用的讀取結果。原信箱核准頁的操作獨立於登入狀態。

伺服器產生的 HTML 與 RSC 回應可能含有帳號資料。登出、成功變更密碼及送出登入或註冊表單前，[清理共用回應](../src/lib/sessionCaches.ts)，避免前一個帳號的頁面在離線時重現。這項清理不碰其他帳號的 IndexedDB 待送支出、靜態資源、匯率或地圖圖磚。升級 Serwist 時需核對 `defaultCache` 的快取名稱。若瀏覽器拒絕存取儲存空間，會記錄警告並允許重新登入。

驗證手機瀏覽器時，在正式模式確認兩支監測腳本各載入一次，操作頁面後切換分頁或移到背景，觀察同源 `vitals` 請求。網路中斷或內容阻擋器可能使資料缺漏，PWA 不補送監測資料。

## 主要資料關係

- **旅程**：包含成員、角色、幣別設定及每位成員的私人預算；行程日、支出、還款、相簿、清單與筆記歸屬旅程。
- **支出與結算**：支出記錄付款人、原幣、匯率與各成員分攤金額；結算依餘額與已登記還款產生轉帳建議，B1 模型可固定旅程基準幣別，缺欄位的舊資料為 TWD；Web 已支援讀寫既有非 TWD 帳本，新建非 TWD 固定開放，沒有環境變數開關。規則與交易隔離見 [B1 API](MOBILE_API.md#b1-基準幣別契約)。
- **個人資料**：統計彙整個人分攤；飛行與住宿紀錄屬於使用者，刪除旅程只解除終身紀錄的旅程關聯。
- **檔案**：收據、票券及相簿透過 R2 儲存，資料庫保存物件 key；公開相簿使用移除位置資訊的獨立副本。

## 維護時必須保留的契約

- JWT 搭配 httpOnly cookie 驗證身分；`proxy.ts` 僅對需認證導向的路由查驗 session，`getSession` 以 cookie 為鍵透過 `React.cache` 去重同次請求的資料庫讀取，[Mongoose 連線池](../src/lib/mongodb.ts)限制 `maxPoolSize: 10`／`maxIdleTimeMS: 60_000`。選擇伺服器、等待可用連線及 socket 無活動各限 20 秒。[交易期限與提交時限](MOBILE_API.md#g4b-搜尋與分析)分開計算。每個旅程操作自行檢查成員與角色（非帳務操作與緊接進入快照交易的寫入可略過重複的子集合帳本掃描）；Server Actions 回傳 `ActionResult<T>`，輸入由 Zod 驗證。
- 公開分享採獨立資料邊界：不輸出私人預算、收據或成員限定筆記；公開相簿不輸出位置、EXIF 或內部 key。
- [活動記帳](../../../docs/design/README.md#從活動記帳)使用 `expenseCreate` 原交易，核對來源日及活動後保存 `Expense.itineraryActivity`。成員專用的 `getActivityExpenses` 與手機行程共用 `lib/activityExpenses.ts`。單筆、整日覆寫、多選、刪日與 MCP 刪除都在交易中解除活動關聯。
- 行程與跨資料集合的寫入使用交易及衝突檢查，需要支援交易的 MongoDB replica set 或 sharded cluster。刪除相關資料須明確處理，外部檔案清理由持久化工作補送。
- [MongoDB 交易](../src/lib/mongoDeadline.ts)的重試共用同一個回呼期限。每次查詢或寫入前呼叫 `options()` 取得同一個 session、取消訊號與剩餘的 `maxTimeMS`。逾期不提交回呼結果。已開始提交的交易由 driver 依獨立的 `maxCommitTimeMS` 處理，回覆逾時可能已寫入，應以原請求 ID 查詢或重送。
- Mongoose 的 `create`／`save` 不會傳遞取消訊號。交易內新增資料時，沒有 `save` 鉤子的模型使用 [insertMany](https://mongoosejs.com/docs/api/model.html#Model.insertMany())，保留型別轉換、驗證與預設值。新增鉤子前需確認這條寫入路徑。使用 `populate` 時也要明確傳入 `options`。
- 新舊 MCP 授權都以目前成員資格及角色限制可用範圍。退團即失去該旅行的存取權，降權即失去管理員工具。核准時在寫入交易內重驗。
- [外部 MCP 助理](plans/EXTERNAL_AI.md#p10-行程批次編輯與刪除)可經 Web 分項授權直接寫入，行程批次交易會重驗管理員身分、版本及刪除權限。[支出修改、分帳調整與刪除](plans/EXTERNAL_AI.md#p11-支出修改分帳調整與刪除)沿用 `maintainExpense`，變更、授權重驗、草稿狀態與操作收據在同一交易提交。
- Web 內建 AI 匯入（行程匯入、文字記帳、收據掃描）已於 [P23](plans/EXTERNAL_AI.md#web-內建-ai-匯入退場計畫) 移除；[行程按日追加服務](../src/lib/itineraryAppend.ts)與[容量／長度上限](../src/lib/itineraryLimits.ts)保留供 MCP 使用。資料庫保留 `ActivityLog.itinerary_imported` 歷史事件、`ItineraryDay.appliedImportKeys` 與 `tripDeletion.ts` 的遺留 `aiimportusages` 清理，確保既有紀錄正常顯示與刪除；退場說明見 [AI 退場與轉換指南](AI.md)。
- Service worker 快取頁面與資源；查詢快取及離線新增支出保存於 IndexedDB，登出時一併清除查詢快取、離線佇列與 SW 的 `'r2-images'` 快取。不可快取 Server Action POST 或 API 寫入；改變持久化快取格式時須更新 `PERSIST_BUSTER`。
- 新增介面字串須補齊四語。路由不帶語系前綴，路徑使用 [routes.ts](../src/constants/routes.ts) 的 builder。
- PWA 需以 `pnpm build`（webpack）及 `pnpm start` 驗證。開發模式不啟用 service worker。正式建置由[瀏覽器啟動程式](../src/instrumentation-client.ts)呼叫 Serwist 註冊一次，沿用預設載入時機。若註冊失敗，只記錄錯誤類型，下次開啟網頁時再試。

細部設計、資料庫遷移操作與子系統注意事項已收進 [封存索引](archive/README.md)，修改相關子系統時可按需查閱。

## 地圖的公開範圍

[會員地圖](../src/lib/memberFootprints.ts)先限定成員與年份，Web 逐日核對[航班接續](../src/lib/places/flightPassages.ts)與[區縣名稱](../src/lib/places/areaSearch.ts)，再依地點 ID 和出發狀態分組。利用已查得的旅行起訖日判斷最後一天，核對末段航班的抵達城市與其他活動後，在讀取時標記只有航班的每日地區。每筆保留所屬旅行、行程日、來源及適用的轉機或航班分類、區縣代碼。活動標題只在資料庫內比對，活動地址、票券與航段資料不進入會員足跡回應。目的地、行程日及活動圖釘由[共用彙整](../src/lib/places/footprints.ts)產生城市、停留段和熱力權重。地點識別是可重建的選點註記。[地點比對](../src/lib/places/resolve.ts)供寫入、會員讀取及[遷移](archive/details/MIGRATIONS.md#旅行地圖地點識別)共用，回填前也能彙整。待確認的地點不自動合併。原生版回應和公開分享不傳入識別碼、選點資料或待確認清單。

[單趟路線](../../../docs/design/TRAVEL_MAP.md#單趟路線)由 [getTripRoute](../src/actions/map.actions.ts) 核對成員，讀取該趟起訖日、每日地區、活動識別碼與版本、類別、標題、地點、時間及交通起訖與班次白名單。[路線判定](../src/lib/places/itineraryRoute.ts)與助理草稿共用。轉乘只引用相鄰路段。起訖衝突在提示中附上順序、交通方式、起訖時間、抵達日設定與地點標籤，另列已辨識的機場代碼。這些顯示欄位不改變既有衝突的略過設定。回應不含完整地址、票券內容、訂位代碼或無關活動資料，不加入公開地圖、原生地圖和足跡總覽。

[活動地點搜尋](../../../docs/design/TRAVEL_MAP.md#活動地點搜尋)先檢查個人額度，再比對[機場別名](../src/lib/places/airportNames.ts)。目錄命中不占用外部地圖查詢時段。MCP 套用前會核對選點的連線、旅行與效期。沒有 OSM 識別的機場選點必須能從目錄重建，且原座標和顯示地址一致。

[個人路線提示](../src/lib/places/memberRoute.ts)只在會員地圖產生識別碼，依本人、旅行、相關行程日、問題和來源資料計算。略過或恢復時，在旅行寫入交易內重查成員與最新提示，只在本人 `members[].ignoredRouteIssues` 儲存仍有效的識別碼。未設定時欄位可省略，無需回填。其他成員、助理草稿和公開分享都不使用這份設定。

[查詢快取](../src/lib/queryPersister.ts)從 IndexedDB 還原時，將旅行清單、地點與相片標為需更新。[會員地圖](../src/components/map/TripMapView.tsx)連線開啟時先等旅行清單，再等目前圖層，兩者就緒才顯示第一組統計與圖釘。後續背景更新保留已開啟的地圖。[本地日曆日](../src/hooks/useLocalDay.ts)在午夜、回到前景或重新取得焦點時更新。查詢、旅行選項和各分頁用同一個日期與成員清單判斷出發狀態。離線與更新失敗時的顯示規則見[地圖規格](../../../docs/design/TRAVEL_MAP.md#進階圖層)。

`/api/public/map/` 與 `/api/v2/me/map` 由 Service Worker 依路徑強制連線，不接受離線 API 快取。公開頁對每次讀取加上獨立查詢值並使用 `no-store`，避開舊版已儲存的連結內容。公開頁的讀取失敗和分享失效分開顯示。

[地圖分享](../../../docs/design/TRAVEL_MAP.md)使用獨立的 `User.footprintShare`。新連結的預覽與公開 API 共用 `lib/publicFootprints.ts`，每次依當前旅行成員、截止日與年份篩選，位置降精度後才回傳。唯一稀疏索引由 `20261218173000-footprint-link` 建立，不搬移原始資料。舊 `mapShareCode` 仍供年度回顧和徽章使用，只有尚未分離的舊連結能開舊版地圖。分離標記與地圖碼一起原子更新，舊視窗不能覆蓋後來的分享。部署環境需執行 `pnpm --filter @travel-budget/web migrate:up`。

## B2 Web 帳本與恢復

旅程頁首、支出／四種分攤、本人預算、結算與部分還款均使用回應的 `ledger.baseCurrency`，包含 JPY 在內一律保留兩位帳本小數。匯率是每一單位原幣換得多少基準幣；原幣等於基準時固定 1。參考匯率共用後端日快照，Web 表單以 GET `/api/exchange-rates` 取得可由 SW 快取的公開快照，再復用共用純函式換算基準；日期不同或缺值不推導，快取保留公布日期，缺離線快取時顯示失敗。一般成員可記帳／代記還款與設定本人預算；幣別設定只供管理員修改，不能改建立時固定的基準。只修改支出說明／分類／日期時保留原額、原幣、完整匯率、分攤及附件／標籤／行程關聯。

Web 跨旅行統計的無篩選摘要用[同一批資料](../src/lib/personalReport.ts)與匯率產生最新 20 筆本人明細，回傳前重查成員資格。依日期和 ID 排序，沿用帳號、成員範圍、期間、幣別及匯率截止點綁定的分頁游標。客戶端沿用原明細快取。已載入多頁時，若首批內容、總筆數或總額有變動，即使游標相同也從新首批接續。其他排序和篩選仍獨立查詢。Mobile 摘要格式不變。

個人統計的預設報表以每筆本人分攤的換算值加總。指定 `baseCurrency` 的單一帳本查詢只列該單位，保留精確金額。旅行列表、跨旅行統計與年度回顧的子文件單位驗證按幣別批次查詢，每批固定兩次索引探查，仍逐一核對成員預算；年度回顧也檢查所有目前名冊成員的預算，任一單位與旅程基準不符便拒絕整頁帳務讀取，與 stats 相同。讀取 action 保留 LEDGER_DATA_INVALID 等帳本錯誤碼，不轉為可重試的 INTERNAL_ERROR。CSV／Markdown 欄位明示基準及原幣／匯率，JSON 支出匯出使用 `{ version: 2, ledger, expenses }`，空匯出也保留單位；結算輸出帶單位。年度回顧 PNG 依目前選取幣別輸出。既有 PDF 是行程閱讀器，沒有帳務金額，不新增帳務 PDF。結算與旅行統計首版只顯示基準，不換算成第三種幣別。

Web 畫面只透過在 v2 context 執行的 Server Action 身分（`withLedgerAuth`，如 `getLedger*`、`createLedgerExpense`）及 `/api/public/v2/trips/:code/*` 分享 adapter；舊版 bundle 用的 v1 Server Action 身分已於 B5d-3 刪除。舊公開路徑 `/api/public/trips/*` 已於 B5e 刪除（404）。共用服務只有一套 v2 路徑：v1 分支已於 B5 後續整理移除，`lib/ledger.ts` 不再提供版本判斷，沒有 context 時需要單位的讀寫直接回 `LEDGER_DATA_INVALID`，不會退回 v1；不接受 header 切換單位。無版本的 receipt 是 v1 留下的，查詢或重送都回 `CLIENT_UPGRADE_REQUIRED`。寫入的首次回應即是保存的終局（含 `ledger`），重播結果與首次相同。新版公開財務讀取使用唯一 URL 與 no-store，避免舊 service worker 回傳 TWD 快取；公開輸出仍不含私人預算、收據 key 或私人 revision。11 組公開 v2 route 使用中立 handler（唯讀快照 `lib/publicTripReads.ts`、匿名認領 `lib/publicMemberClaims.ts`），以 `withPublicLedgerV2` 在帳本 context 執行，不讀 session。PWA 離線佇列中缺 `contractVersion` 的舊紀錄（舊 bundle 存的 v1 body）只解碼列出、不再送出，也不計入本機預估，僅能由使用者匯出或明確捨棄。

建立／加入、修改／刪除支出、登記／撤銷還款及預算／幣別設定先將固定 UUID、原 body、版本、單位及 revision 存入帳號／環境隔離的 IndexedDB：全新 UUID 初次確認直接送出寫入（由服務交易內核對原 receipt，省去預查往返），重啟恢復或既有 UUID 才先查詢原 receipt 且只有 `not_found` 重送相同操作；載入日誌時僅對 `pending` 項目執行完整 Zod 驗證，未受旅行保留參照的已結案項目依 7 天期限與 50 筆上限自動修剪。不明結果保留，透過全域恢復提示補查，不換 UUID 或讓使用者捨棄。明確的寫入拒絕（包含服務驗證前拒絕）先將 journal 終局保存為 rejected，再解除旅行保留，允許使用者修正並重新確認。手動恢復被拒時，保留四語說明直到使用者關閉提示；關閉不刪除 journal，結果不明仍可補查。receipt 補查的拒絕不能推斷原寫入失敗。BC1c 建立表單透過 `useTripCreationConfirmation` 追蹤同一 journal，恢復後完成回呼只處理一次；本機來源離線仍可讀，登入世代失效便遮蔽舊確認與晚到結果。選配好友不在建立 journal 內，恢復不自動重送。C 新增只呼叫一次寫入 action，由服務先查原 receipt，再於交易內核對，避免瀏覽器重複補查。終局衝突重讀後須再次確認；支出、設定與結算各有 HMAC revision。修改／刪除活動與 receipt 同交易，重播不增加紀錄。設定使用同一 `actor:UUID` receipt 唯一 namespace，其中 `budget.set` 由 Web 與 Mobile 共用，`currency.set` 保留 Web 設定路徑。

同旅行的 Web C 支出佇列與新版操作共用原子寫入保留紀錄；結果未知不自動到期，只在終局落盤後釋放；若頁面在落盤與釋放之間關閉，下一筆操作依相同 UUID 的已保存終局解除保留。伺服器要求的等待期限按帳號保存，receipt 補查／C 送出也遵守；保存期限失敗仍保留記憶體期限。登出停止目前世代，原 UUID 與終局歷史保留給原帳號，以便恢復並解除中斷的保留紀錄。query cache 的 `PERSIST_BUSTER` 更新為帳本版，C outbox 在淘汰舊讀取快取前恢復；舊 C body／UUID 保留供匯出或明確捨棄，不再送出。雙分頁留下較舊讀取快取時，使用其後已保存且同單位的提交基線恢復摘要；較新的快取不被舊基線覆蓋。

Web 寫入回饋分開處理本機保存與伺服器確認。正常送出中的請求只在記憶體標記，重新載入或連線中斷後仍可用原請求查詢結果。行程、虛擬成員和隨手記先套用回傳內容，再重新整理。旅行 ID 與短碼分開快取。[全域記支出](../src/components/layout/GlobalQuickAddFlow.tsx)沿用當前旅行網址的識別碼，讓支出列、日合計與本人分攤先更新在畫面使用的快取，變更後讓已知的另一入口重讀。偏好仍使用旅行 ID。名冊或帳務變更時也重抓已載入的旅行列表，分攤與餘額使用伺服器彙總，避免重播時重複計入。

[建立旅行](../src/components/trips/CreateTripDialog.tsx)後只將旅行列表與足跡標為過期。等加入好友的請求結束、表單關閉後才開啟新行程，避免換頁時覆蓋瀏覽紀錄。返回列表時才重讀名冊。從全域提示恢復建立時留在原頁，直接更新顯示中的資料。

[支出更新](../src/lib/offlineMutations.ts)在同一旅行的連續新增結束後，合併重讀合計，避免舊回應蓋過下一筆。若途中換頁，也會等候新畫面已開始的金額查詢。後一筆支出取消前次重讀或快取標記為過期都不觸發警告。只有畫面上的查詢確實讀取失敗，才提示稍後重新整理，已入帳的支出不會重送。未顯示的旅行列表在背景更新。

[旅行頁的讀取提示](../src/components/common/QueryFeedback.tsx)將頁首與使用中分頁的背景讀取錯誤合為一個重試入口。資料恢復或分頁卸載時移除相應操作。彈層保留各自的提示和重試。離線時沿用全站橫幅，缺少本機資料時才補一則說明。

新版未送出支出草稿的 key 包含 origin／帳號／旅行／單位／版本。舊未分帳號 LocalStorage 草稿留在原 key，顯示不含內容的提示，**不自動載入或改寫**，避免跨帳號顯示；已確認 outbox 照原 UUID 恢復。非 TWD 新增需連線，斷線可保留未確認表單，不降級為 TWD。其他操作只在確認後持久化，不新增離線授權。

非 TWD 建立固定開放；已移除環境變數與建立拒絕分支，capabilities 的既有布林欄位固定 true，支援清單仍由後端提供。B3 Mobile 已實作；B4 獨立 Web／iPhone／iPad 操作、PWA 升級矩陣及精確 DB 核對仍待完成；Android 延後。工程檢查與剩餘驗收集中於 [B 交接](../../mobile/docs/LOCAL_ACCEPTANCE.md#b-基準幣別驗收b1b2b3-實作交接)。

## 手機 HTTP adapter

`src/app/api/v2` 是原生用戶端入口（`/api/v1` 已於 B5d-2 刪除），`src/lib/mobile` 管理獨立 bearer session、錯誤 envelope 與 DTO 組裝；輸入與回應 schema 由 `@travel-budget/contracts` 匯入。`credentials.ts`、`tripListRead.ts` 同時供 Web Server Actions 與手機呼叫；摘要重用成員權限及 `tripShellRead`／`tripListSummary`。支出清單／明細（`lib/mobile/expenses.ts`）重用 `toExpenseDto` 與 `Expense` 索引，結算（`lib/mobile/settlement.ts`）重用 `readSettlementDetail`（`readSettlement` 的成員 id 版本，原回傳不變）；兩者先經 `lib/mobile/access.ts` 驗證成員 ObjectId，再讀資料。手機簽章與 Web cookie 隔離，MongoDB 儲存 refresh 雜湊與撤銷狀態。`/api/v2` 帳本 route 經 `lib/mobile/ledgerHttp.ts` 回應，每個 method 明確宣告輸出 schema 與單位模式（`trip` 注入目前旅行 ledger、`service` 保留服務的逐列／receipt ledger、`none` 為無 ledger 的身分／行程回應），不依 URL 推斷。auth／me 入口經 `lib/mobile/auth.ts`；同一 session、限流與單次 refresh 輪替。會員業務 route 只選 v2 輸出 schema，登入驗證、讀參數與服務呼叫集中在 `lib/mobile/operations.ts` 的具名操作；`lib/mobile` 不再有 v1 分支，B5e 已移除無呼叫服務與舊公開路徑，共用 `lib/*` 的非 v2 分支保留作後續整理。詳細安全邊界及 OpenAPI 見 [手機 API](MOBILE_API.md)。

新增支出只有一個寫入服務：`lib/expenseCreate.ts#createExpenseForActor` 接受已授權的旅行與操作者及 `createExpenseSchema` 的輸出，內含 `withTripWrite` 交易、成員／分攤／金額驗證、收據驗證、與支出同交易提交的冪等 receipt（`expenseCreateRequest.ts`）及通知／outbox 副作用；v2 合法請求的業務驗證拒絕也在 parent fence 交易內保存終局 receipt，命中舊 receipt 時先在讀取快照重驗成員與帳本，再回傳結果或衝突。Mobile 以同一快照查詢提交與拒絕結果。服務不 import `next/*`。Web Server Action（`expense.actions.ts#createLedgerExpense`，cookie）與手機 HTTP（`lib/mobile/expenseWrite.ts`，bearer）是它的兩個 adapter：各自驗證登入、解析旅行與輸入、處理自己的快取／排程並對照錯誤碼。成員順序（`lib/mobile/expenseOptions.ts`）與 Web 成員清單相同，四模式預覽重用 `computeLedgerSplits`，HTTP 先以共用契約嚴格驗證數值，手機不複製金額演算法；進階確認在 create／maintenance 的原交易內透過 `expenseSplitConfirmation.ts` 核對同一引擎，基本編輯不動歷史份額；完整預覽與歷史資料決策見 [G3a-1 契約](../../mobile/docs/BACKEND_CONTRACT.md#g3a-1-進階分攤預覽)。

[packages/contracts/openapi.json](../../../packages/contracts/openapi.json) 是共用契約產物；在 repository 根目錄執行 `pnpm contracts:generate` 更新、`pnpm contracts:check` 檢查同步。Vercel 使用 Root Directory `apps/web`，啟用 outside-root source files 以建置共享契約；本目錄 `vercel.json` 保留既有 cron。

`lib/tripEntry.ts` 提供 E1 Web／Mobile 共用建立／加入交易。獨立 `mutationrequests` 以操作者／UUID 唯一 `_id` 保存成功／終局拒絕；建立、成員更新與站內副作用同交易；活動寫入使用獨立物件，避免 driver 回填 `_id` 汙染多收件人通知，安全亂數邀請碼使用既有唯一索引。加入先以有效碼取得旅行 fence；重播／查詢須重新核對目前成員，已移除者不能再次加入，其中 `readTripMutation` 與 `readWebSettingsReceipt` 以唯讀 snapshot 重新授權且不遞增父旅行 `expenseDeliveryFence`。外部通知在提交後執行、重播不排程，不影響已提交結果。Web 加入結果補讀將目前成員與刪除狀態納入同一查詢；Web 建立僅回傳已提交的旅行 ID，畫面以 ID 接續，不因提交後讀取失敗重新建立。E3 已擴充帳務 receipt／revision；E4 還款已接續同一 receipt。

## E2 共用帳號服務

`accountEntry.ts` 供 Web cookie adapter 與 `/api/v2/auth` 匿名 adapter 共用註冊／寄碼／重設規則。`accountAdapter.ts` 只取得 DB、可信來源與寄信。註冊由既有 username／Email 的不分大小寫唯一索引防併發，Web cookie 副作用失敗不推翻已建立帳號；HTTP 不建 session。寄碼配額與 reset-code 建立、密碼更新／碼消耗使用 replica-set 交易，未到期且錯碼未滿五次的碼不得更換或延長期限（含舊部署建立的碼）；鎖死碼允許在上次寄碼 60 秒後更換，仍保留小時配額，錯誤嘗試也原子提交，寄信在提交後且不印驗證碼。

`accountentryattempts` 以 HMAC key 原子保存滑動時窗與冷卻，登入／註冊／寄碼來源共用限流，Web 登入另按帳號（具備可信來源時為帳號＋來源 IP）每 15 分鐘限 10 次、Email 與驗碼另限；寄碼間隔對齊 15 分鐘有效期，避免匿名請求換掉仍可使用的碼，鎖死碼的 60 秒例外仍受每小時五次配額限制。已知／未知 Email 的碼期限與錯誤計數一併保存於 HMAC 計數文件，確保恢復例外回應一致。拒絕不消耗寄碼配額或延長原期限，未知 Email 使用同樣間隔與計數；寄信失敗亦須等原期限後再寄。可信來源只解析 Vercel 覆寫的單一 IP header（優先 `x-vercel-forwarded-for`，退回單一 `x-forwarded-for`）；其他部署保留帳號／Email 限制。Email 共用驗碼額度被耗盡的定向阻斷仍未解決，後續防護見 [E2 契約](../../mobile/docs/BACKEND_CONTRACT.md#e2-註冊與-email-驗證碼重設)。契約及 migration 見 [手機 API](MOBILE_API.md#e2-匿名帳號入口)。

## E3 支出維護服務

Web 與 Mobile 的支出修改／刪除經 [expenseMaintenance.ts](../src/lib/expenseMaintenance.ts) 驗證各自的輸入、revision 與既有請求指紋。Web 支援進階欄位與附件驗證，Mobile 支援 basic／equal／split。MCP 支援 basic／split 與單筆刪除。[活動關聯](plans/EXTERNAL_AI.md#連結支出與活動)另查同團行程讀取權限，修改與復原均在交易內確認活動仍屬原指定日。三者共用 [交易內的 receipt、活動與刪除清理](../src/lib/expenseMaintenanceTransaction.ts)，提交後才清理儲存物件。`withTripWriteInDatabase` 與既有 writer 共用 parent fence／snapshot transaction，context 與 HMAC token 取自原始 BSON，前條件、expense／comment／retirement／活動及 E receipt 在交易內處理。對 body 不同的 UUID 衝突不覆蓋原結果；終局拒絕也同交易，receipt 讀取對其 tripId 重授權。Web v2 更新先核對既有 receipt，資源被刪除的新更新保存 RESOURCE_GONE；已提交重播不依賴資源或附件繼續存在。更新成功的 revision 從交易內實際保存的 BSON 計算，與下一次讀取一致。

清理與快取在提交後，失敗不推翻已寫入／刪除；E receipt 與既有 C creation receipt 均不隨資源刪除移除。詳細契約見 [Mobile E3](../../mobile/docs/BACKEND_CONTRACT.md#e3-支出維護)。

## E4 共用還款服務

`paymentWrite.ts` 抽離 Web cookie，Web／Mobile 共用金額到分、成員及 trip fence／snapshot 交易；`calculateSettlementDetail` 抽出原結算計算供兩種讀取使用。Mobile context 與 HMAC 在同一快照產生，payment／終局 receipt／一次活動及站內通知同交易；重播先重授權，不重做副作用，撤銷保留建立 receipt。提交後外部通知／快取失敗不推翻成功；Web 不再因 populate 失敗回報已提交為失敗。結算及還款確認頁的讀取使用授權、子資料驗證與 HMAC 同一份只讀 snapshot，不遞增父旅行 fence；真正寫入仍使用原 fence 與最新 revision 核對。沿用既有索引與 schema，沒有新增 migration；完整 API 與邊界見 [E4](../../mobile/docs/BACKEND_CONTRACT.md#e4-登記與撤銷還款)。

旅後會員的行程落點會預填結算快取，使用 `readWebPaymentContext` 同一個快照的成員 ID、還款與版本，與直接開啟結算頁一致。公開落點維持 `readSettlement`，不提供寫入版本或轉帳建議的成員 ID。介面見[旅程回顧](../../../docs/design/MY_TRIPS.md#旅程回顧)。

## G1a 旅行管理

`tripManagement.ts` 抽出 Web update／archive action 的旅行修改與本人封存，Mobile settings／PATCH／archive adapter 共用同一 parent fence／snapshot transaction。地點／date-only／部分日期與 auto 相片重綁規則保留；Mobile 比較原始旅行資料 HMAC 或本人封存 HMAC，再於交易寫入資料及 E receipt。重播先檢查目前成員資格，降權不推翻原成功，新編輯的降權保存可查拒絕；結果查詢沿用 `readTripMutation`。提交後讀取／快取不推翻成功。契約見 [G1a](../../mobile/docs/BACKEND_CONTRACT.md#g1a-旅行資料與個人封存)。

## G1b 成員管理

`memberManagement.ts` 共用 Web 虛擬建立與 Mobile 全名冊／建立／更名；父旅行交易重新授權管理員及比對名冊 HMAC，User／membership／receipt 原子提交。更名寫入 User fence 與跨旅行認領競爭，保留所有帳務參照；已提交 Web cache 失敗仍成功。`settlementRead` 只在內部 detail 攜帶虛擬旗標索引，public／Web DTO 明確排除，成員 HTTP mapper 才輸出可選旗標。端點／恢復規則見 [G1b 契約](../../mobile/docs/BACKEND_CONTRACT.md#g1b-成員與虛擬成員)。

## G1c 存取管理

`tripAccess.ts` 在父旅行交易內核對最新 HMAC／角色，角色寫入共用 Web 服務；移除／退出與刪除分別復用 `memberRemoval`／`tripDeletion` 的交易內業務，保留帳務或完整 cascade（含 `itinerarymutationrequests` 與 `receiptwrites`）的界線不變。角色／移除／刪除 Web action 的提交後 revalidate 失敗仍成功。最小成功退出／刪除 receipt 以操作者 UUID 保留、可於資格消失後讀／重播，沒有延伸其他 receipt 的撤權邊界。認領連結 adapter 在唯讀 snapshot 交易內重新授權 admin／虛擬成員（不遞增父旅行 fence），仍由 Web public 身分服務驗證對方憑證與遷移帳務。端點與邊界見 [G1c 契約](../../mobile/docs/BACKEND_CONTRACT.md#g1c-權限與危險操作)。

## G2a 幣別設定與參考匯率

`currencySettings.ts` 將既有 Web 正規化與父旅行交易抽為共用服務；`tripManagement.ts` 用獨立 currency HMAC 檢查版本、重新授權 admin，與 `trip.currency` receipt 原子提交，既有支出與已確認內容不回溯更新。Web cache revalidate 失敗不把已提交操作回報失敗。`referenceRates.ts` 共用既有 Frankfurter 每日代理，Web public 與 Mobile bearer adapter 維持各自 envelope／no-store 邊界，沒有新增供應商或 remote 設定。端點、缺值與恢復規則見 [G2a 契約](../../mobile/docs/BACKEND_CONTRACT.md#g2a-旅行幣別與參考匯率)。

## 個人報表匯率

本人 `User.preferredCurrency` 缺值採 TWD，由 [帳號服務](../src/lib/accountProfile.ts) 處理。無須回填舊帳，也不會影響入帳匯率或結算。後端的 [歷史匯率](../src/lib/reportingRates.ts) 只以日期與幣別向 [Frankfurter v2](https://frankfurter.dev/) 分段取價，按每單位外幣值多少 TWD 存入共用 `fxDailyRates`。部署前以 `pnpm --filter @travel-budget/web migrate:up` 建立來源、幣別及實際報價日的唯一索引。既有報價不覆寫，回復索引也保留歷史值。

同幣直接採用帳本分攤。跨幣只用支出日或往前最多七日的同日報價，未來的支出與缺價以待換算處理。每次最多十二次請求、同時三路、共八秒。連線失敗或供應方 5xx 時有剩餘額度就重試一次，限流、空資料與明細查詢不重試。優先補缺價，再查假日替代價是否可更新。[個人報表服務](../src/lib/personalReport.ts) 只讀本人分攤，同日同幣共用換算結果，分頁沿用摘要的報價截止時間和裝置時區偏移，既有表單的最新參考匯率路徑不變。

個人統計、支出明細、年度回顧與旅行卡片估算會略過刪除中的旅行。載入匯率與分攤後，回傳前[重新核對成員資格](../src/lib/personalExpenseRead.ts)。途中失去存取權時整份結果失效，重新讀取後才顯示新範圍的資料。

用 `pnpm --filter @travel-budget/web test:offline-browser` 在獨立資料庫驗證顯示幣別切換、離線重載與舊連結。這個測試使用固定報價。

## G4a 私人預算 API

`budgetRead.ts` 在 `withTripReadInDatabase` 的授權快照讀本人設定及全旅行支出，呼叫 Web 同一個 `computeBudgetProgress`；只回本人預算、分類進度及 HMAC revision。Mobile `/api/v2/trips/:id/budget` 寫入直接呼叫既有 `writeWebSettings`／`normalizeBudget`，因此 Web 並行修改使用同一 revision、交易與 actor／UUID 指紋。原 receipt 不改寫，手機查詢 adapter 只補 resourceId；隱私、輸入及恢復契約見 [G4a](../../mobile/docs/BACKEND_CONTRACT.md#g4a-個人預算)。

## G4b 授權搜尋 API

`expenseSearch.ts` 在 `withTripReadInDatabase` 同一授權快照讀全旅行必要支出欄位、解析顯示名稱／虛擬旗標，共用 Web `toExpenseDto`／`filterExpenses`／`computeTripStats` 後才切 20 筆頁面。未知分類沿 native other，隱藏標籤不參與搜尋；同一回應帶全量總計及本人份額。游標綁 actor／trip／ledger／條件／內容 revision，資料變動拒絕拼頁，沒有跨請求快照或新索引。`mobile/expenseSearch.ts` 與具名 operation 處理嚴格 query、授權及 409；隱私／查詢界線見 [G4b 契約](../../mobile/docs/BACKEND_CONTRACT.md#g4b-搜尋與分析)。

## G6a 私人收據

`receiptRead.ts` 在 `withTripReadInDatabase` 授權快照中只讀 expense 附件投影，HTTP metadata mapper 去除 key，以 opaque id 定位。每次檢視重用 Web receipt key 規則、R2 strict HEAD 與 300 秒 `presignGet`；儲存等待後重讀授權與參照，避免發出已撤權／移除附件的連結。Mobile signer 選用 private no-store response override，Web signer 預設不變。沒有新模型／migration 或帳務寫入；端點與不能即時撤銷已交出 URL 的界線見 [G6a 契約](../../mobile/docs/BACKEND_CONTRACT.md#g6a-私人收據閱讀)。

G6b receiptWrite.ts 新增私人附件意圖、短效 immutable PUT、HEAD 後參照提交與獨立原 UUID 終局。沿 Web MIME／大小、Trip fence、reference／retirement 及 blobcleanupjobs；不改 Web 上傳呼叫或財務欄位。trip-cleanup cron 加入過期附件工作；migration `20261130163000-p0-ledger-and-receipt-indexes.js` 預建 `receiptwrites`、`avatarwrites`、`itinerarymutationrequests` 集合及過期／旅程與 `{ trip, baseCurrency }` 複合索引。詳細契約與限制見 [G6b](../../mobile/docs/BACKEND_CONTRACT.md#g6b-收據附件寫入)。

## M1 本人資料服務

Web `getCurrentUser`／名稱版 `updateProfile` 與 Mobile `/api/v2/me/profile` 共用 `lib/accountProfile.ts`。服務只接受由 adapter 驗證的 actor，讀取固定投影、原子 `$set displayName` 並回傳資料庫實值；名稱規則引用共用 contracts，私人 Email 僅本人端點，不擴充 member 或 session DTO。密碼／Email 另由 M3 共用服務處理；通知／頭像各自規則不變；沒有 migration、金額計算或帳務 journal。

## M2 頭像寫入與清理

`lib/avatarWrite` 共用 Web 頭像 adapters 與 Mobile v2 的本人授權、型別／大小限制、User fence 及退休 key 防線；普通 GET 僅唯讀。頭像修訂獨立於姓名、帳務與憑證，旧使用者缺 revision 視為初值，首次修改才寫入 counter；不重算任何金額。Native `avatarwrites` 以 actor:UUID 唯一 key 保存原內容與終局，完成／刪除及清理排程在同一 snapshot／majority 交易中提交；HEAD／簽名／實體刪除都在交易外。

公開 avatars 與私人 receipts bucket 保持分離。`avatarcleanupjobs` 存本人 key、原操作 ID、到期／租約、退休 tombstone 與掃除進度；worker 從既有 trip-cleanup cron 有界執行，使用本人 fence 核對活參照，未完成操作按原 UUID 標 EXPIRED，不依賴掃描全部 journal。首次清理後 24 小時再掃一次，失敗保留工作；tombstone 及 receipt 不設 TTL。部署操作見 [M2 API](MOBILE_API.md#m2-本人頭像)，真儲存服務驗收另列。

## M3a 共用密碼與 Web 登入撤銷

`accountPassword.ts` 共用 Web `updateProfile` 密碼分支及 Mobile HTTP adapter：本人非虛擬、共用 password schema、獨立 HMAC rolling quota，bcrypt 驗證後以原 hash compare-and-swap 更新 hash／authVersion。版本缺值為 0，不需 migration；Web `getSession`／`getSessionFromRequest` 在 cookie 驗簽後讀目前帳號版本（`getSession` 以 cookie 為鍵套用單次請求 `React.cache` 去重，跨請求仍即時核對），撤銷／刪除／虛擬均拒絕。簽 cookie 核對已驗證 hash，避免登入競態；E2 reset 在原碼消耗交易內一併加版。Native 沿既有 credentialHash 授權，不更改 token issuer 或 DTO。

修改密碼成功後 cookie 刪除失敗仍回已提交成功，版本核對才是撤銷權威。Web 表單明確成功／未知與重新登入、限流與防雙擊，未知不重送；流程沒有持久化密碼 journal。契約見 [M3a](../../mobile/docs/BACKEND_CONTRACT.md#m3a-本人修改密碼)。

### 個別登入撤銷

新登入使用隨機 `jti` 對應 [WebSession](../src/models/WebSession.ts)，有效期沿用七天。[每次驗證](../src/lib/webSessionStore.ts)一併核對帳號、密碼版本和未撤銷的有效紀錄，缺少紀錄或資料庫失敗都不放行。舊簽章 Cookie 沒有 `jti`，第一次使用時以已驗簽的內容摘要登記，保留原期限和已撤銷狀態，之後一般查詢不寫入。

[工作階段管理](../src/lib/accountSessions.ts)只列本人有效登入，以綁定目前登入的代碼選擇其他瀏覽器或 App。撤銷與修改密碼共用驗證次數限制。先在交易外核對密碼，再於快照交易重查密碼版本、憑證和兩筆登入，更新發起者及撤銷目標，避免互相撤銷都成功。撤銷不會清除離線資料，詳見[使用範圍](../../../docs/design/README.md#工作階段管理)。

[永久刪帳](../src/lib/accountDeletion.ts)與工作階段管理共用密碼驗證和限流。Web 退出沿用 `tripAccess` 的成員版本與交易。刪帳在同一筆交易內驗證本人登入、密碼版本和零旅行，移除私人資料及授權，以原 ID 保留無法登入的匿名關聯，並為頭像排定清理。建立或加入旅行、加入好友及新增私人紀錄時會寫入同一筆使用者資料，避免在刪帳後重新建立關聯。[共享資料的保留範圍](../../../docs/design/README.md#退出旅行與永久刪帳)。

上線前執行 `pnpm --filter @travel-budget/web migrate:up` 套用[刪帳索引](../migrations/20261229173000-account-deletion-receipts.js)。回執只存帳號 ID 與請求 UUID 的合併雜湊及到期時間，24 小時後失效。原頁可用原簽章 Cookie 與 UUID 經 `POST /session` 查詢結果。回滾索引不會復原帳號或清除有效回執。

上線前核對目標資料庫並執行 `pnpm --filter @travel-budget/web migrate:status` 和 `pnpm --filter @travel-budget/web migrate:up`。這次的[索引遷移](../migrations/20261228223000-account-sessions.js)只建立登入清單查詢索引及 Web 到期清理索引，回退只移除這些索引。若回退應用程式，須保留個別登入的撤銷檢查。只核對帳號密碼版本的舊程式仍可能接受已撤銷、尚未到期的 Web Cookie。

## M3b 共用 Email 變更

`accountEmail.ts` 共用[雙信箱驗證](../../../docs/design/README.md#密碼與換信箱)。Web 從登入 cookie、Mobile 從已驗證的 bearer 取得本人與密碼版本，交易內重新核對。原信箱核准頁 `/email-change` 從網址片段取出隨機憑證後立即移除片段，不載入分析工具，Service Worker 不快取該頁。預覽只讀，核准或取消須明確按下按鈕。連結無法登入，也無法單獨更改信箱。Web 只在未持久化的個人資料表單讀取待處理狀態，取消時在交易內核對該申請的識別碼，不回傳新信箱、驗證碼或核准憑證。投遞、過期、取消和競態規則見 [M3b 契約](../../mobile/docs/BACKEND_CONTRACT.md#m3b-本人變更-email)。

換信箱需要 `RESEND_API_KEY`、`RESEND_FROM` 及受信任的 `APP_URL`。正式站使用 HTTPS origin，不含路徑或查詢參數，僅本機開發可用 loopback HTTP。請關閉安全郵件的點擊追蹤與連結改寫，保留網址片段。沿用 `users.email_ci_unique`、`emailchangecodes.user` 唯一索引及既有到期索引，不需新增 migration。切換後避免混用舊版寫入服務，未完成的舊申請須重寄。

## M4a 帳號通知偏好

`accountNotifications.ts` 共用 Web cookie RPC 與 Native v2 本人偏好讀寫，固定投影、非虛擬本人條件與原子部分 `$set` 回傳實值；不調整資料形狀、登入身分或通知 fan-out。NotificationsSection 保存開關不再帶 UI locale，通知語言獨立選擇；讀失敗不開放假預設、未知寫入先重讀。`setLocale` 只寫 NEXT_LOCALE cookie，不再同步 User.locale，背景通知仍使用既有帳號 locale。詳細契約見 [M4a](../../mobile/docs/BACKEND_CONTRACT.md#m4a-本人通知偏好)。

## M4b 好友共用服務

`friends.ts` 抽出 Web RPC／Native v2 的讀取與原子狀態機，沿用 Friendship 唯一 pair、兩側索引與公開姓名／帳號／頭像投影。查詢採兩個固定批次 populate，沒有逐人成員／旅行查詢。相向接受固定原關係 ID 及 pending／收件人條件，確認成功才通知；唯一鍵競態重讀勝出關係，通知失敗不改已提交結果。Web RPC 回傳形狀與 pending 任一方取消保持相容，Native 拒絕與收回分別限收件／寄件人。契約與原生重讀策略見 [M4b](../../mobile/docs/BACKEND_CONTRACT.md#m4b-好友)。

[好友搜尋與連結](../src/lib/friendInvitations.ts)使用私人集合 `friendpreferences`，以帳號為主鍵存放七天有效的隨機連結、封鎖清單和已詢問對象。撤銷以空值保留停用狀態。重產與撤銷比對上一個連結。發邀請在帳號交易內重驗連結與封鎖，`friendlimits` 的雜湊計數以時間窗判定，TTL 只負責清理。部署前請套用[好友邀請索引](archive/details/MIGRATIONS.md#好友邀請)。

好友連結的憑證放在網址片段，登入後才透過 Server Action 驗證。另有[旅行分享者簽章](../src/lib/tripInviter.ts)供 Web 成員分享時識別對象，加入權限仍由原本的旅行邀請流程決定。首次加入結果只在當前分頁觸發詢問，交易內再核對當前名冊及關係。[共同旅行](../src/lib/sharedFriendTrips.ts)只批次讀取本人與已成立好友的交集。`friend-private` 不寫入離線快取。詳見[產品規則與平台界線](../../../docs/design/FRIENDS.md)。

## T1 旅行列表排序

Web TripList 與 Native list 模式共用 tripListOrder 的日曆日、封存置頂與穩定日期鍵。quickAdd 的群組、唯一候選決策也供 Native 全量 metadata 使用，同日結束以日曆日判斷。HTTP 明確篩選／排序後才切頁，舊無參數列表保留既有順序。完整契約及讀取成本限制見 [T1](../../mobile/docs/BACKEND_CONTRACT.md#t1-旅行列表篩選與排序)。

[readMemberTrips](../src/lib/tripListRead.ts)保留批次帳本驗證及財務摘要。只有 Web [旅行卡片](../../../docs/design/MY_TRIPS.md)針對已授權且缺少目的地的旅行，沿用旅行與行程日索引批次讀取地區。每趟最多附上第一個可確認地區的名稱、多語標籤與行程日，不含座標和活動。原生列表不執行這筆查詢。

## 行程延續提示

`lib/itineraryContinuations` 以白名單映射 Web／公開 DTO，再由 contracts 的純函式投影到既有日卡；`ActivityContinuations` 只呈現來源及抵達／結束資訊，經 batch 換日守衛後聚焦原活動列。投影不進 API、快取、選取、計數或匯出，不複製私人欄位或資料庫活動。

## 行程共用寫入（2A）

Web `itinerary.actions.ts` 保留 cookie 身分／RPC，資料維護抽至 `lib/itineraryMaintenance.ts`；Native `lib/itineraryWrite.ts` 把共用效果與 actor:UUID receipt 包進同一管理員 trip fence 交易。create／update／delete helper 可明確接收已授權 transaction context，不開巢狀交易；附件 storage 僅在提交後清理，工作先同交易保存。既有 Web 舊輸入及附件路徑不變。Native edit-context／receipt 是 readonly snapshot，日／活動版本與刪除關聯摘要用於重新確認；契約／限制集中於 [2A](../../mobile/docs/BACKEND_CONTRACT.md#2a-行程維護服務與恢復契約)。

BD1 `itineraryBatchDelete.ts` 在既有 parent fence 內一次驗證所選版本／確認上下文、移除活動、退役無引用票券並寫入 `itinerarymutationrequests` 終局，與單筆 command 共用 actor／UUID namespace。cookie `itineraryBatch.actions.ts` 與 bearer `mobile/itineraryBatchDelete.ts` 分別授權後共用服務；preview／lookup 走管理員唯讀 snapshot。Web `ActivityBatchDeletionProvider` 管理單日選取，`confirmedWebWrites` 新增 `activities.delete` 並沿用隔離／限速／旅行保留；未知結果只查原 UUID，終局落盤才解鎖。契約與待驗見 [共同設計](../../../docs/design/ITINERARY_BATCH_DELETE.md#bd1-實作與交接)，App 多選留待 BD2。
