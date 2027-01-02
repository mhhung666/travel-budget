# 手機 API

原生 API 使用 `/api/v2`，auth／me 與帳務／旅行管理沿用同一 bearer session、授權服務、交易與資料庫。B5 已退役全部 32 個 `/api/v1` 會員 route，未知舊路徑回 404，不轉送其他契約；OpenAPI 只發布 v2。歷史 TWD 解碼／receipt 與帳號隔離保留，退役決策見 [B5 摘要](../../mobile/docs/archive/README.md#b5-v1-退役與-v2-整併2026-10-09)。

非 TWD 建立固定開放，不需設定環境變數；B4 其餘跨端待驗見 [固定案例](../../mobile/docs/LOCAL_ACCEPTANCE.md#b4-固定帳務案例)。Web 已使用新版帳本 adapter，公開路徑與瀏覽器恢復見 [B2 架構](ARCHITECTURE.md#b2-web-帳本與恢復)。

## 票券讀取

`GET /api/v2/trips/{id}/itinerary/tickets` 回傳 `TicketWallet`。列出有訂位碼、附件或結構化明細的活動，含日期與檔案摘要。選填的 `endTime`、`endDayOffset`、`locationName` 與 `ticketDetails` 供[分類票券](../../../docs/design/ITINERARY_PRESENTATION.md#p29-分類票券與-p30-資料補充)使用。只有目前管理員收到 `canSuggest: true`，這個顯示提示不代表已授權 Muse。附件 ID 為 key 的 SHA-256。出示時才以 `GET .../tickets/{activityId}/{attachmentId}` 讀取 `TicketView`，含短效 HTTPS URL 和到期毫秒。原生只接受 ObjectId，Web action 另可用分享碼定位旅行。兩者都限成員，不接受公開資料降級。

清單查詢參數 `ticketKinds` 以逗號分隔 App 可解析的票種。目前支援 `flight,hotel,car,rail,attraction,restaurant`。省略時僅回傳前三種的明細，其他票券仍保留活動資訊、代碼與附件。這讓不認識[新票種](../../../docs/design/ITINERARY_PRESENTATION.md#p31-鐵路景點與餐廳)的舊版能繼續讀取整個清單。出示附件的路徑不變。

同一快照核對成員、活動與檔案歸屬，核對私有物件類型和大小，簽發後重讀權限及引用。非成員、錯誤活動或不可用附件回 404，壞資料回 503。禁止快取回應或短效連結。詳見[離線保存界線](../../../docs/design/ITINERARY_PRESENTATION.md#票券夾)。

## App 行程閱讀

[一日時間軸](../../../docs/design/ITINERARY_PRESENTATION.md#一日時間軸與交通時間)使用活動可選欄位 `travelTime`。編輯支援以 `capabilities.activityTravelTime` 宣告，舊命令省略欄位保留設定。

新增成員限定 `GET /api/v2/trips/{id}/itinerary`，共用 `itinerarySchema`、`itineraryRead`、`itineraryActivities` 與日曆日期換算；`mobileOperation('trip.itinerary')` 先驗 bearer，再以 ObjectId 查成員及旅行日期。回應 no-store／Vary Authorization，有行程日時附帶成員限定的 `activityExpenses`（含 ledger）；非成員與未知旅行同為 404，不 fallback 公開分享。輸出白名單包含每日與活動說明、位置、備註和成員可讀的訂位碼、票券存在提示 `hasTicket`，不含票券附件 key／URL、相片或協作者資料。欄位與排序集中見 [App 契約](../../mobile/docs/BACKEND_CONTRACT.md#app-行程閱讀)。無寫入、schema migration 或新外部服務。

[從活動記帳](../../../docs/design/README.md#從活動記帳)沿用 v2 支出新增端點。可選 `itinerary_activity: { dayId, activityId }` 納入請求指紋，缺欄位時維持原契約。先查原操作收據，再於新增交易內核對成員、旅行、行程日與活動。來源失效時回 `VALIDATION_ERROR`，不自動改成無關聯支出。

支出 PATCH 的 `changes.itinerary_activity` 可指定同一旅行的活動或以 `null` 解除。省略不變，帳務日獨立。支出 revision 涵蓋關聯，新增關聯或換活動時若來源已移動、消失或跨旅行，交易拒絕並回 `RESOURCE_CHANGED`。只在編輯回應提供 `capabilities.activityLink`。

## B1 基準幣別契約

- Trip 的 `baseCurrency` 在建立時固定；缺欄位的舊 Trip／Expense／Payment／私人預算才是 TWD，非法值或子帳務單位不符回 `503 LEDGER_DATA_INVALID`。新帳務與預算保存單位；不回填或換算舊金額。
- v2 金額回應／context 帶 `ledger: { baseCurrency, moneyScale: 2 }`；金額輸入必填 `base_currency`，原幣／匯率明確提供，匯率表示每單位原幣換得多少帳本幣。基準原幣 rate 必須 1，TWD 在其他帳本可用外幣匯率；JPY 也保留 0.01。單筆金額／份額／付款／預算上限 10 億；聚合不套用單筆上限，但超出安全分值回 `503 MONEY_TOTAL_OUT_OF_RANGE`。
- `/api/v2/capabilities` 回傳支援幣別；非 TWD 新建固定開放，沒有環境變數或開關分支。既有契約的 `nonTwdCreationEnabled` 固定回 `true`，避免已安裝 App 的嚴格 schema 失效。Web／Mobile 仍按支援清單選幣別，原 UUID／歷史拒絕 receipt 不改寫。未部署或修改遠端環境。
- `/api/v2/trips/:id/exchange-rates` 從既有 TWD-per-unit 日快照推導原幣／基準匯率，跨外幣日期需相同。缺資料列入 `unavailable`，不補匯率；供應商故障回 503，可繼續手動輸入。`V2ReferenceRates` 以旅行基準為 1 驗證（B5e 起不再沿用 TWD 快照的 `TWD = 1` 規則，非 TWD 旅行不再因回應驗證失敗回 503）。
- 舊 Web 帳務 action 身分已於 B5d-3 刪除，舊公開 URL `/api/public/trips/*` 已於 B5e 刪除；Web v2 身分／公開 v2 路徑可讀寫實際帳本。原生 v1 列表／深連結的同類阻擋已隨 B5d-2 移除。
- v2 新增支出的合法凍結請求在業務驗證被拒時（如預覽後付款／分攤成員退出、加總不符），於父旅行交易內保存 `VALIDATION_ERROR` 終局 receipt，查詢回 `rejected` 及實際 ledger；單位不符仍為 `LEDGER_CURRENCY_MISMATCH`。先核對已有 receipt，原 UUID 重播保留原終局，不因成員重新加入而改寫；已提交結果不受後續名冊／附件變動影響。schema／身分拒絕與未知 DB／儲存錯誤不冒充可確認的業務終局，客戶端不能憑任意 400 清除未知操作。
- C receipt 維持 `trip:actor:原 UUID 拼法`，E／旅行維持 `actor:小寫 UUID`，不另建新版 namespace。v1 指紋／終局 DTO 原樣保留；新 v2 金額指紋含版本與輸入單位，receipt／revision 保存實際單位，非金額操作以版本、旅行參照與 receipt 單位識別。v1 時期留下的 receipt 經 v2 重送或查詢回 `409 CLIENT_UPGRADE_REQUIRED`，不寫第二筆；舊 PWA outbox 僅保留匯出與明確捨棄；錯誤基準保存終局 rejection，不能換 UUID 重做已確認操作。
- `lib/ledger.ts` 的 AsyncLocalStorage 由每個產品入口（Server Action、`/api/v2`、公開 v2、AI 草稿）啟用，不接受 header 選擇契約；服務不依版本分支，缺 context 時需要單位的操作回 `LEDGER_DATA_INVALID`。交易取得 parent fence、核對成員與單位後才寫；共用計算保留原分角／尾差規則，`computeSplits.twd` 暫留為舊用戶端相容名稱，`computeLedgerSplits` 提供中性結果。個人預算 setter 只更新 actor，與既有 Web 共用 parent 交易，HTTP／Mobile 預算介面見下節 G4a。

完整 schema／路由見 [OpenAPI](../../../packages/contracts/openapi.json)；自動檢查與獨立待驗集中於 [B 交接](../../mobile/docs/LOCAL_ACCEPTANCE.md#b-基準幣別驗收b1b2b3-實作交接)。

G1c 另提供成員管理 context／角色、移除、本人退出及旅行刪除，與僅管理員可讀的虛擬認領連結。共用交易／cascade／版本及最小退出 receipt 的狹義授權例外見 [G1c 契約](../../mobile/docs/BACKEND_CONTRACT.md#g1c-權限與危險操作)；Web 認領憑證流程沿用既有實作，手機只複製／分享能力連結。

下文路徑皆相對於 `/api/v2`。完整端點、欄位及回應變體見 [產生的 OpenAPI](../../../packages/contracts/openapi.json)，修改與驗證方式見 [共用契約](../../../packages/contracts/README.md)。本頁記錄 Web 後端的授權、交易與相容行為；App 收到失敗或結果未知時的處理見 [Mobile 串接](../../mobile/docs/BACKEND_CONTRACT.md)。

- Web Server Actions 與手機 HTTP handler 在後端共用 `credentials.ts`、`tripListRead.ts` 及既有權限／金額摘要；HTTP handler 不呼叫依賴 cookie 的 Server Action，手機 bundle 不匯入這些後端模組。
- 手機 access JWT 15 分鐘、裝置 session 絕對期限 30 天；JWT key、issuer、audience 與 Web cookie 隔離。每次授權查詢 session 撤銷／期限與目前密碼 fingerprint。
- refresh token 僅存雜湊，輪替採原子 compare-and-swap；有效舊 token 重放會撤銷該 session。原生端須合併併發 refresh，refresh 回應遺失時可能需要重新登入。
- 登出使用 refresh token，因此 access token 過期仍能撤銷；登出不影響其他裝置或原有 Web cookie。密碼變更／重設會讓手機 session 失效。本人也可透過 [Web 工作階段管理](../../../docs/design/README.md#工作階段管理)單獨撤銷一筆手機登入。access 與 refresh 都受既有 `revokedAt` 檢查約束，HTTP 格式不變。
- 登入每帳號（於 Vercel 具備可信單一來源 IP 時為「帳號＋來源 IP」）每 15 分鐘時段最多 10 次，429 提供 Retry-After。此限制不是全面的流量防護；部署時仍沿用平台流量管理。
- 旅行成員讀取介面只接受 bearer，拒絕 Web cookie 或 public share code。一般旅行摘要與帳務列表的白名單不含其他人的預算、分享碼或檔案 key；邀請與私人收據各有專用授權端點。`budgetTotal` 只屬於 viewer。
- 日期為 `YYYY-MM-DD`，`date` query 表示手機當地日期。金額由現有服務算到分，以旅行的帳本基準幣別回傳；`myBalance` 正為應收、負為應付。
- 旅行列表共用 Web 全列表讀取，HTTP 每頁 20 筆；DB 計算未改為游標分頁。省略參數保留正在旅行優先、已封存最後；T1 新增明確 archive／sort 與全量 metadata，見 [契約](../../mobile/docs/BACKEND_CONTRACT.md#t1-旅行列表篩選與排序)。T3b 支援 quick-add 的 preferred_trip_id：只依完整授權名單在同群前移、排序後分頁，metadata.preferredTripId 回應原參數，不變更唯一性；無效 scope／封存偏好不會授權或暴露其他旅行。分頁非快照，資料變更後從第一頁重讀。
- 支出清單 `GET /trips/:id/expenses?cursor=` 每頁 20 筆，依 `date`、`createdAt`、`_id` 降冪；游標 `<date ms>.<createdAt ms>.<id>` 編碼最後一筆的實際儲存值，查詢以 `$or` 取其後的資料（沿用 `{trip, date, createdAt}` 索引，不新增索引或 migration；以 `_id` 破同分需記憶體排序），同日同時間也不會漏筆或重複。無效或重複的游標回 400。分頁非快照，下拉更新從第一頁重讀。
- 明細 `GET /trips/:id/expenses/:expenseId` 以旅行加支出 id 查詢，其他旅行的支出回 404。清單與明細重用 `toExpenseDto` 的到分取整與分攤正規化，再映射為明確白名單 DTO：只 populate 顯示名稱與 isVirtual，投影排除附件、標籤、行程關聯與送達狀態，不輸出登入帳號、Email 或分享碼。類別未知歸為 `other`；付款人或分攤成員參照已不存在時 id 為 `null`、名稱為空；授權清單／明細新增可選 `payerIsVirtual`、明細分攤可選 `isVirtual`（解析到的使用者旗標），不改 Web／public DTO 或 receipt，舊回應缺旗標仍可讀；不代表目前旅行成員資格。缺少原幣欄位的歷史資料以 TWD 金額、`TWD`、匯率 1 補齊。
- 結算 `GET /trips/:id/settlement` 由 `readSettlementDetail` 提供：`readSettlement` 的原有輸出不變（公開路由仍只含原欄位；Web 成員頁以 `readMemberSettlement` 保留轉帳的成員 ID），另加以成員 id 標示的 `transfers`，因為 `transactions` 只有顯示名稱而同名成員無法辨識。`suggestedTransfers` 是已扣除還款後的建議、皆未付款；`status` 為 `empty`、`settled` 或 `outstanding`，任何餘額未歸零即為 `outstanding`。每次仍讀取整個旅行的支出與還款。
- 上述端點只接受成員 ObjectId（`lib/mobile/access.ts` 以單次投影查詢核對成員與刪除狀態，緊接進入 `withTripReadInDatabase`／`withTripWriteInDatabase` 快照交易的端點不重複執行子集合帳本掃描）：非成員、分享碼、格式錯誤、不存在與他旅行資源一律 404，授權先於讀取，失去成員資格立即生效。
- 原生 API 無跨來源瀏覽器 CORS；現有 Web 不遷移至此認證流程。所有成功／錯誤回應均 no-store。

### 線上新增支出

- **共用服務**：Web Server Action（cookie）與 HTTP（bearer）都呼叫 `lib/expenseCreate.ts` 的 `createExpenseForActor`。兩個入口只負責驗證登入、解析旅行、解析輸入與各自的快取／排程（`after` 以參數注入，服務不 import `next/*`）；成員檢查與 `withTripWrite` 交易、成員／分攤／金額驗證、收據驗證、與支出同一交易提交的冪等 receipt，以及通知／活動／outbox 副作用只有一套。提交後的副作用失敗只記錄，不會把已入帳的支出回報成失敗（原本傳統通知路徑的 `revalidatePath` 沒有隔離，已一併修正）；重播在交易前後都不重複任何副作用。
- 先讀該旅行的 `expense-options` 取得成員、幣別與支援模式，再以原幣金額、匯率、基準幣及按 ID 選取的成員預覽。均分、固定金額、百分比與份數共用後端計算；預覽不寫入，提交時仍須重驗名冊、授權、分攤與金額。
- 確認新增時，服務驗證真實日曆日、到分精度、金額上限與成員資格。支出與冪等收據在同一交易保存。成功提交或重播回傳原結果；已提交的支出後來遭刪除，也不能靠重播重新建立。
- 若寫入回應遺失，以原 UUID 查詢 `expense-requests`。已提交與終局拒絕都有明確結果；`not_found` 只表示尚未讀到收據。身分、傳輸或無法解碼的錯誤不能證明先前操作失敗，429 須遵守等待期限。診斷用的 `requestId` 與操作 UUID 分開。

- 重播前仍重新授權：失去成員資格者不能重播也不能查詢。比對的是請求內容與提交時的指紋，不依目前成員或預覽重算。receipt 與支出同一交易提交，不隨支出刪除、不設 TTL；`client_request_id` 不分大小寫，但 receipt 的 `_id` 與指紋維持升級前的格式（key 保持送出時的大小寫、指紋為 schema 解析後輸入的 SHA-256），所以舊紀錄無須遷移、也可回滾；重播與查詢先找以送出的拼法儲存的 receipt，找不到再在同一旅行、同一操作者的 receipt 範圍內不分大小寫比對（索引範圍只含該操作者在該旅行的紀錄，不隨整個 collection 變慢），所以同一個 UUID 的任何拼法（全小寫、全大寫、任意混合）都對應同一筆結果；指紋以 receipt 儲存的拼法重算，舊版本寫入的紀錄因此仍可比對。
- 同時刻同旅行的寫入透過 `withTripWrite` 的 trip fence 序列化；八個併發的相同請求只提交一次並得到相同結果。

新增 `20261002100000-mobile-session-expiry.js` 為 session／登入限制紀錄建立 TTL 索引。此次實作不執行遠端 migration；正式環境沿用既有 migration 流程。即使 TTL 尚未清理，授權仍會檢查 expiresAt。

從 repository 根執行 `pnpm --filter @travel-budget/web test:mobile-api` 以隔離的資料庫及實際 HTTP 驗證；`dev:mobile-api` 保留環境供裝置操作。交易測試設定見 [Workspace 驗證](../../../docs/DEVELOPMENT.md#契約與驗證)，裝置與故障重跑見 [本機驗收](../../mobile/docs/LOCAL_ACCEPTANCE.md)。[P5](../../mobile/docs/LOCAL_ACCEPTANCE.md#p5-跨平台流程) 可用 `mobile-itinerary` 核對本人分攤、行程日合計與結算。

`dev:mobile-api` 的獨立 loopback 控制通道供 Maestro 撤銷／到期隔離帳號的 session，採每次執行的隨機憑證並隨環境關閉。它只在測試腳本內存在，不加入 Next.js routes 或共用契約，也不隨 `--lan` 對外開放。

Web／後端 workspace 名稱為 `@travel-budget/web`；在根目錄可用 `pnpm --filter @travel-budget/web exec vitest run <test-path>`。依賴使用根 lockfile，版本與環境設定仍屬各 app。手機程式現在位於同 repository 的 `apps/mobile`；既有 `travel-budget-mobile` repository 已棄用。

## E1 旅行建立／加入

新增 `POST /trips`、`POST /trips/join`、`GET /trips/:id/invitation` 與 `GET /mutation-requests/:uuid`，現行契約以共用 schema／OpenAPI 及 [Mobile 契約](../../mobile/docs/BACKEND_CONTRACT.md#e1-旅行入口與操作-receipt) 為準。`lib/tripEntry.ts` 抽離 cookie，Web／HTTP 共用交易；同帳號 UUID 的 receipt 保留終局結果，成功、成員變更與通知／動態原子提交，`GET /mutation-requests/:uuid` 與重播以唯讀 snapshot 重新授權（不遞增父旅行 fence）。活動與各收件人通知使用獨立文件，整合測試涵蓋已有兩位正式成員再加入及原 UUID 重播。手機只接受有效邀請碼，Web adapter 保留 ObjectId 相容入口；已加入回成功。

migration `20261006100000-mutation-requests.js` 使用既有 Trip hashCode 唯一索引及 account:uuid 的 `_id` 唯一約束，無 TTL，rollback 不丟 receipt。隔離 `test:mobile-api` 可重跑 migration，核對真 HTTP／交易與資料庫筆數；本次未執行遠端 migration。邀請 URL 由 `APP_URL` origin 產生，只在成員明確取邀請時輸出，列表／landing DTO 不增加碼。後端先部署相容能力與必要索引，再發手機。

## E2 匿名帳號入口

已加入 `POST /auth/register`、`POST /auth/password-reset/request`、`POST /auth/password-reset/confirm`；共用契約、完整限制與狀態碼見 [Mobile E2 契約](../../mobile/docs/BACKEND_CONTRACT.md#e2-註冊與-email-驗證碼重設)。三個入口不讀 Web cookie／bearer、不建 session，成功／錯誤均 no-store。Web action 透過相同 `accountEntry.ts`；新密碼 UTF-8 上限、單次碼消耗與匿名限流同步適用兩端。

來源解析依 [Vercel request headers](https://vercel.com/docs/headers/request-headers#x-forwarded-for)，只在 Vercel 部署信任平台覆寫的單一 IP（優先 `x-vercel-forwarded-for`，退回單一 `x-forwarded-for`）；本機／其他 hosting 不直接信任 client header。寄碼間隔預設 15 分鐘；碼錯誤滿五次鎖死後，可在上次寄碼 60 秒後更換，仍受小時／來源配額。拒絕不更換仍可用的碼或耗用寄碼配額，寄信失敗也須等待。已知／未知 Email 使用相同間隔，匿名限流不共用帳務帳號等待。migration `20261006120000-account-entry-limits.js` 確保 reset-code unique／TTL、新增計數 TTL；未執行遠端 migration。

`accountEntry.integration.test.ts` 使用 `MONGODB_MEMBER_TEST_URI` 加 `MONGODB_MEMBER_TEST_ALLOW_WRITES=1`，只建隨機獨立 DB 並清除；涵蓋正規化唯一衝突、UTF-8／空白密碼、同碼併發、第五次錯碼、到期／重寄競態、交易回滾、共用限流、Web／HTTP 互登入與舊手機憑證失效。CI 的交易工作已納入。`test:mobile-api` 另核對實際匿名 HTTP、一次重設及丟回應後登入恢復；寄信 adapter 使用 mock 或無正式寄信設定。兩平台 UI／SecureStore 由其他人驗收。

## E3 線上支出維護

新增成員 `edit-context` GET 及單筆支出 PATCH／DELETE，Web／HTTP 的 actor 邊界與交易服務集中在 `expenseMaintenance.ts`。原帳號 mutation receipt 支援 expense.update／expense.delete，回應帶 tripId／expenseId；schema／模式、版本、錯誤與恢復規則見 [Mobile E3 契約](../../mobile/docs/BACKEND_CONTRACT.md#e3-支出維護)。context 使用原始業務欄位 HMAC，unknown category 不套用列表補值，任一 Web 業務修改均使舊確認失效。沿用 E1 receipt `_id` 唯一約束及既有 blob cleanup 設施，不新增遠端 migration。

`expenseMaintenance.integration.test.ts` 使用 opt-in 隔離 replica set；CI 與 `test:mobile-api` 涵蓋 transaction rollback、終局競爭、撤權、保留歷史欄位、刪除清理、socket 丟回應與 C 重播不復活。兩平台畫面由其他人於 E 全部完成後驗收。

## E4 還款

新增成員 payment-context、還款 POST、單筆 revoke-context 與 DELETE；Web payment action 也委派共用 `paymentWrite.ts`。支援任意實際付款的到分驗證、結算／原始還款 HMAC 前條件、終局 UUID receipt、同交易活動與各自獨立 `_id` 的站內通知，測試包含第三位操作者替兩位正式成員記錄部分付款，提交後外部寄送失敗仍成功，重播／撤銷不復活或重複扣抵。完整 schema、錯誤與恢復見 [Mobile E4 契約](../../mobile/docs/BACKEND_CONTRACT.md#e4-登記與撤銷還款)。

`paymentWrite.integration.test.ts` 以 opt-in 隨機隔離 replica set 核對部分／超額／虛擬付款、同 UUID 與不同 UUID 競爭、原始變更、撤權、回滾、撤銷與 Web 共用服務；CI 已加入。`test:mobile-api` 核對真 HTTP／DB 與丟 POST／DELETE 回應，原生成員／四語畫面仍待其他人驗收。沿用 E1 receipt 與既有 payment 索引，不新增 migration／遠端操作。

## G1a 旅行資料與封存

新增 settings GET、旅行 PATCH 與個人 archive POST；成員 Bearer、嚴格 JSON／8 KiB／no-store。僅 admin 可修改資料，任何成員可封存自己；失去 admin 的新操作有終局拒絕，仍可查結果，不當作整趟旅行撤權。獨立資料／本人封存 revision、欄位、最小結果與錯誤見 [共用契約](../../mobile/docs/BACKEND_CONTRACT.md#g1a-旅行資料與個人封存)。Web／HTTP 共用 `tripManagement.ts`，沿用 receipt／父旅行交易及相片 auto 重綁，無新增 migration。`tripManagement.integration.test.ts` 已納入隔離交易 CI；裝置／真機交其他人，未部署。

## G1b 成員與虛擬成員

新增 members GET／POST 及 members/:memberId PATCH；Bearer 成員讀全名冊，管理員才可建立／更名虛擬身分，strict JSON／8 KiB／no-store。Web 虛擬建立與 HTTP 共用 memberManagement，名冊 revision、UUID receipt 及跨旅行認領的 User fence 保留權限／帳務。現任選項與結算歷史補可選虛擬旗標，不改 public DTO。詳見 [共用契約](../../mobile/docs/BACKEND_CONTRACT.md#g1b-成員與虛擬成員)；memberManagement.integration 已納入隔離交易 CI，test:mobile-api 新增真 HTTP 丟 POST／PATCH 回應、重播／撤權及 DB 筆數核對。原生 UI 由其他人驗收，未部署。

## G2a 幣別設定

成員讀取、管理員修改 `/trips/:id/currency-settings`；`/exchange-rates` 以 bearer 取得既有後端每日參考值。共用 Web 設定交易，獨立 revision、UUID receipt 與成員資格重驗；既有支出、舊 App TWD body 不改。真 HTTP 工具另覆蓋幣別設定的嚴格輸入、精度、丟回應／原 UUID 重播、衝突、降權／撤權與帳務保留。來源／缺值／回應細節集中在 [G2a 契約](../../mobile/docs/BACKEND_CONTRACT.md#g2a-旅行幣別與參考匯率)；工具不要求外部匯率供應商即時可用，上游方向／日期與失敗用隔離 mock 測試。

## G2b 外幣新增

後端預覽與新增均保留原幣、完整匯率與旅行基準；每單位原幣對應多少基準幣即為匯率。重播查原收據，不套用之後更動的旅行設定或參考報價。[原幣新增與草稿相容](../../mobile/docs/BACKEND_CONTRACT.md#g2b-原幣預覽與新增)

## G2c 外幣編輯

編輯 context 帶回原額、匯率、幣別選項與可重算能力。基本資料更新保留原帳；重新均分時，服務核對目前名冊、歷史份額、原幣／匯率與換算上限。四模式重新分攤有獨立的能力判斷。[原幣均分編輯](../../mobile/docs/BACKEND_CONTRACT.md#g2c-原幣均分編輯)

## G3a-1 進階分攤預覽

v2 preview 已透過 `computeLedgerSplits` 共用 Web 的均分／固定原幣金額／百分比／份數；JSON number／null 嚴格輸入、穩定成員尾差與雙單位份額由共用契約驗證。`expense-options.splitPreviewModes` 只宣告預覽能力，舊均分 body／回應與全域 capabilities 保持相容。完整欄位、精度、容差及不保存歷史模式的決策集中在 [G3a-1 契約](../../mobile/docs/BACKEND_CONTRACT.md#g3a-1-進階分攤預覽)。App 的新增與編輯表單已接入四種模式；寫入核對見下節。

`advancedExpensePreview.test.ts` 核對契約、v2 route、Web 同值、邊界與授權；`expenseSplit.test.ts` 保留獨立數值 fixtures。`test:mobile-api` 在自建隔離 DB／HTTP 核對四模式、原幣份額、逆序及錯誤，並確認預覽不寫入。

## G3a-2 進階分攤確認寫入

新增的可選 split 與編輯的明確 mode=split 在原交易中共用 `expenseSplitConfirmation.ts` 核對 Web 計算結果、有效成員及每人確認份額，歷史帳不推測模式。基本編輯、舊 body 指紋、revision、UUID 與終局 receipt 語意保留；能力分別為 options.splitCreateModes、edit-context.capabilities.splitModes。完整格式、錯誤及手機後續界線見 [G3a-2 契約](../../mobile/docs/BACKEND_CONTRACT.md#g3a-2-進階分攤新增與編輯)。

隔離 MongoDB 測試涵蓋四模式、非 TWD／零換算、成員異動、UUID 競爭／重播、拒絕持久化與交易回滾；真 HTTP 覆蓋四模式確認、外幣重算、丟失 PATCH 回應後沿原 UUID 查回及重播。裝置操作不以這些測試取代。

## G4a 個人預算

`GET /api/v2/trips/{id}/personal-budget` 僅接受一次可選的 `offsetMinutes`（−720 到 840）。驗證成員後在一致快照取得本人總預算、本人今日及累計分攤與行程日期，離開交易才讀取匯率。回傳 `personalBudgetSchema`，兩端依[共用規格](../../../docs/design/README.md#個人預算與進度)計算提醒和推估。這些欄位不進入公開資料或寫入契約。

`GET/POST /api/v2/trips/:id/budget` 提供本人總／分類預算及全量分攤進度，使用 Web 共用計算、正規化與交易，普通成員可設定本人預算。`budget.set` 原 UUID 結果由既有 mutation-requests 查詢，不輸出私人金額。輸入、版本衝突、零／清空與隱私邊界集中於 [Mobile G4a 契約](../../mobile/docs/BACKEND_CONTRACT.md#g4a-個人預算)；隔離交易與 HTTP 驗證納入 `test:mobile-api`，裝置待驗另列。

## G4b 搜尋與分析

新增成員 `GET /api/v2/trips/:id/expense-search`，舊支出清單不變。支援字面描述／付款人搜尋、分類／付款人 ID／含起訖日期，snapshot 內先算全量總計與分類／成員分析再切頁；每頁 20 筆，內容／條件改動使游標回 409，須刷新第一頁。契約、歷史資料與隱私規則見 [Mobile G4b](../../mobile/docs/BACKEND_CONTRACT.md#g4b-搜尋與分析)；真 HTTP 與獨立 DB 案例納入 `test:mobile-api`，原生操作另列。

[MongoDB driver 7.8 起停用 `timeoutMS`](https://github.com/mongodb/node-mongodb-native/releases/tag/v7.8.0)。旅行搜尋仍在同一授權 snapshot 內，授權、子文件檢查、支出及使用者游標與交易重試共用 20 秒期限。各次查詢用剩餘時間設定 `maxTimeMS`，以共用 `AbortSignal` 取消游標，非 awaitData 的 getMore 不傳 `maxTimeMS`。交易回呼逾時會回滾。已開始的 commit 由 driver 管理重試，伺服器另設 20 秒的 `maxCommitTimeMS`，因此整體耗時可能超過 20 秒。`test:mobile-api` 包含 48／1,000 筆 HTTP、跨兩種 collection batch、50 頁全量回歸與既有拒絕／隱私案例；本機成本樣本見 [量測](../../mobile/docs/archive/design/u3a-baseline/search-measure.json)，原生操作仍待驗。

## G6a 私人收據閱讀

新增 `GET /api/v2/trips/:id/expenses/:expenseId/attachments` 白名單 metadata 與 `GET .../attachments/:attachmentId` 短效檢視。兩者只給目前成員，後者再檢查實際物件並於簽名後重新核對資格／參照；普通 expense／public DTO 與附件寫入能力不變。完整欄位、錯誤、300 秒連結與 no-store 邊界見 [G6a 契約](../../mobile/docs/BACKEND_CONTRACT.md#g6a-私人收據閱讀)。隔離 HTTP／DB 與本機簽名驗證不取代真 R2／裝置下載。

## G6b 私人附件寫入

新增 attachment-requests POST 與原 UUID GET／command POST；舊 expense DTO／body 不變。簽名不接受客戶端 key，參照與終局同交易，取消／到期沿既有 blob 清理。狀態、限額、相容、CORS／真 bucket 待驗見 [G6b 共用契約](../../mobile/docs/BACKEND_CONTRACT.md#g6b-收據附件寫入)。

## M1 本人資料

新增 bearer-only `GET /api/v2/me/profile` 與 `PATCH /api/v2/me/profile`；回應只有 `{ id, username, displayName, email }`，所有回應 no-store／Vary Authorization。PATCH 嚴格接受 `{ displayName }`（trim、1–100 字元），不接受目標使用者、帳號、Email、密碼或偏好欄位。本人資格由裝置 session 決定，虛擬／已刪除使用者不能操作。`lib/accountProfile.ts` 提供共用本人讀取與原子名稱更新；Web `getCurrentUser/updateProfile` 呼叫同一服務／名稱驗證，原 Cookie、密碼與 Email 變更流程不變。

登入／refresh／`GET /me` 的原 user schema 保持不變，不加入私人 Email 或 ledger；一般成員／公開 DTO 不變。新增端點須先部署相容後端，再發布使用它的 App，沒有 v1／舊回應退路。名稱屬線上設定，沒有帳務 receipt／outbox；丟回應由使用者先讀目前資料再決定，讀到目前名稱不等於證明某次請求終局。

## 旅行地圖

`GET /api/v2/me/map?date=YYYY-MM-DD` 回傳 [成員旅行地圖](../../../docs/design/TRAVEL_MAP.md) 的 `travelMapSchema`。日期是裝置當地日，必填且不可重複。以 bearer 身分重新查詢全部仍有成員資格的旅行，和 Web 共用出發判斷、地點查詢。每趟只帶 ID、名稱、起訖日、計畫狀態和地點，目的地的 `days` 為零，行程日依同趟同座標合計。沒有地點仍回傳空陣列供補登。沒有旅行分享碼、完整地址、成員、相片或金額。

## 個人統計

`GET /api/v2/me/spending` 與 [Web 個人報表](../src/lib/personalReport.ts) 共用本人分攤與報價。接受成對的 `startDate`、`endDate`（省略查全部），可帶 `interval` 和 `offsetMinutes`。從登入者讀取顯示幣別，依[共同規格](../../../docs/design/BASE_CURRENCY_CREATION.md#個人顯示幣別)計算日均和去年同期。回傳分類、至多 20 趟旅行、20 項消費及最近 366 個期間，總額涵蓋完整範圍。缺價只可顯示已換算的小計與筆數。

`GET /api/v2/me/spending/expenses` 帶相同日期與偏移，以及摘要的 `ratesAsOf`、`displayCurrency`。可用 `category`、`tripId`、`itemId` 或成對的 `periodStart`、`periodEnd` 縮小範圍。每頁 20 筆，`nextCursor` 供下頁的 `cursor`。變更幣別回 409 `PREFERENCE_CHANGED`，讀取中失去旅行存取權回 409 `RESOURCE_CHANGED`。兩者都要丟棄舊結果，重新讀摘要。兩支皆驗證 bearer 與目前成員權限，禁止快取。

以 `pnpm --filter @travel-budget/web test:mobile-api` 在隔離資料庫比對兩位成員的旅行摘要、項目明細及本人預算。腳本檢查各組 Vitest 結果，任一略過、失敗或未達原有案例數都會中止。

## 個人顯示幣別

本人 bearer `GET/PATCH /api/v2/me/currency-preference` 使用獨立的 `{ preferredCurrency }` 契約，回應 no-store 並依 Authorization 區分。舊帳號缺值時讀為 TWD。PATCH 僅接受後端支援的幣別代碼，拒絕其他欄位，僅更新本人偏好。舊版登入、個人資料、成員和公開 DTO 保持原樣。儲存結果未知時先重新讀取，無帳務收據或離線補送。

`GET /api/v2/me/trip-share-estimates?tripId=…&tripId=…` 依本人偏好讀取[旅行卡片估算](../../../docs/design/MY_TRIPS.md#本人分攤估算)。每次 1 到 50 筆 ID，另可帶一次 `offsetMinutes`（裝置時間減 UTC 的分鐘數，−720 到 840，省略採 UTC），逐批重新驗證成員。僅回傳完整的跨幣項目，每項附原帳本單位與本人小計以比對清單。無權限或缺價的旅行不列出。回傳資料不含待收付、支出或其他人的偏好。

## M2 本人頭像

新增獨立、自身 bearer 的 v2 契約（全部 no-store、Vary Authorization）：

| 端點 | 契約 |
| -------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /me/avatar` | `{ avatarUrl: string                                 | null, revision }`；公開圖片 URL，不含 Email、密碼或 token。 |
| `POST /me/avatar/requests` | 嚴格 `{ action: replace                              | remove, client_request_id, expectedRevision }`；replace 額外必填 contentType、size。回原 UUID 的 pending／committed／rejected。 |
| `GET /me/avatar/requests/:uuid` | 只查詢原 receipt；不存在為 not_found，不推斷未執行。 |
| `POST /me/avatar/requests/:uuid` | `{ action: upload                                    | finish                                                                                                                          | cancel }`；upload 可帶 120 秒 PUT ticket，finish 重驗 HEAD。取消先消耗 UUID，未開始的 remove 不因此被送出。 |

UUID 及白名單／1 byte–4 MiB／JPEG、PNG、WebP 由共用 schema 驗證；server 產生本人 key，不接受 URL、儲存 key、actor 或其他欄位。MongoDB 本人 fence 內原子寫入頭像、revision、終局與清理工作，已提交原 UUID 重播回原結果，不重新套用；同 UUID 不同內容回 IDEMPOTENCY_CONFLICT。衝突 RESOURCE_CHANGED、驗證拒絕、取消 CANCELLED、到期 EXPIRED 保存終局；未知 HTTP／儲存故障保留 pending，不換 UUID。GET 不修改 fence；HEAD 失敗與不存在分開，未上傳回 UPLOAD_INCOMPLETE 可手動續送。Native ticket 以 If-None-Match 防覆寫，412 後仍核對实际 size／type 與原確認值。

replace 等待期限 24 小時，最後五分鐘不再簽發／完成，未完成與已撤換 key 使用 `avatarcleanupjobs` 延後刪除、失敗重試及第二次掃除。清理檢查仍被引用者，退役 tombstone 永不 TTL 刪除，不能再綁回；公開 URL 已交出或被快取不保證立即撤銷。既有 Web 頭像 adapters 共用驗證、本人 fence 與清理，Web ticket 保留原 headers 契約；它仍是原有 RPC，未新增 Web 本機 journal。登入／refresh／me、私人 me/profile 與一般成員 DTO 不變。

部署前由操作人員套用 `20261011090000-avatar-cleanup-jobs.js`（availableAt 索引，down 保留工作）再部署相容後端／worker；本次沒有遠端 migration、R2 或 cron 設定。`test:mobile-api` 驗真 HTTP 讀取／移除／原 UUID，另執行 7 項可丟棄 replica-set 回歸（R2 mocked），包含提交原子性／回滾、並發重播、HEAD、Web 衝突、隔離及清理重試。真 R2、CORS、iOS 選圖與生命週期由 [M2 交接](../../mobile/docs/LOCAL_ACCEPTANCE.md#m2-頭像交接) 驗收。

## M3a 本人密碼

已新增 bearer `POST /api/v2/me/password`，Web 與 Native 共用 `accountPassword.ts`；strict input、額度、結果未知與所有登入撤銷規則集中見 [M3a 契約](../../mobile/docs/BACKEND_CONTRACT.md#m3a-本人修改密碼)。E2 重設同步撤銷 Web cookie；舊使用者／cookie 版本缺值為 0，毋須 migration，也不修改既有 session／member DTO。

`test:mobile-api` 核對真 HTTP 修改／丟回應後手動登入恢復、舊 access／refresh 失效及新密碼登入，另執行 6 項隔離資料庫案例：兩端共用額度、CAS 並行、cookie／所有裝置、舊 cookie／reset、身分與清 cookie 失敗。iOS、Web 操作及儲存故障見 [M3a 交接](../../mobile/docs/LOCAL_ACCEPTANCE.md#m3a-修改密碼交接)，M3b 已接續實作，見下方。

## M3b 本人 Email

`/api/v2/me/email/request|confirm|cancel` 保留原有 POST 格式。原信箱在 Web 核准後，已登入的 App 才能用新信箱驗證碼確認。未核准會回 `EMAIL_APPROVAL_REQUIRED`。詳見 [M3b 契約](../../mobile/docs/BACKEND_CONTRACT.md#m3b-本人變更-email)與[寄信設定](ARCHITECTURE.md#m3b-共用-email-變更)。

`test:mobile-api` 驗證未配置寄件者時拒絕投遞、驗碼、競態與遺失回應後的本人查詢。加上 `--serve --mailbox` 可在隔離信箱核對兩封信。`test:offline-browser --webkit-login` 以不同瀏覽器工作階段驗證原信箱預覽、核准及新信箱確認。[原生驗收](../../mobile/docs/LOCAL_ACCEPTANCE.md#m3b-email-變更交接)另列實機和真實郵件檢查。

## 通知中心

Web 鈴鐺與 [Mobile 通知 API](../../mobile/docs/BACKEND_CONTRACT.md#通知中心)共用 `lib/notificationInbox.ts`。依目前登入者和有效成員關係在同一份快照讀寫，沿用站內通知集合與索引。開啟結果只回傳受限目的地，不接受外部網址，不產生帳務異動或推播。

## M4a 本人通知偏好

新增 GET／PATCH `/api/v2/me/notification-preferences`，本人 bearer、嚴格部分更新及 no-store／Vary Authorization；Web RPC 與 Native 共用服務，通知語言與 Web cookie／Mobile 顯示語言獨立，身分／旅行 DTO 不變。欄位、舊值預設及未知結果恢復見 [M4a 契約](../../mobile/docs/BACKEND_CONTRACT.md#m4a-本人通知偏好)。`test:mobile-api` 增加本人隔離／非法欄位／部分保存與現值核對；真通知及 iOS 操作仍由他人驗收。

## M4b 好友

[好友與旅行邀請](../../../docs/design/FRIENDS.md)的封鎖與發送額度在共用服務執行。封鎖回 404，超限回 429 和 `Retry-After`。帳號搜尋、連結、重送與共同旅行屬 Web 功能，未增加 v2 欄位或端點。

GET／POST `/api/v2/me/friends` 及 POST `/api/v2/me/friends/{friendshipId}` 提供本人關係與邀請／接受／拒絕／收回／移除；兩端共用服務及唯一 pair 狀態機，公開身分投影、bearer／角色隔離及 no-store。未知操作先查目前關係，不自動重送，不授予旅行權限；詳細欄位及錯誤見 [M4b 契約](../../mobile/docs/BACKEND_CONTRACT.md#m4b-好友)。工程案例列於 `test:mobile-api` 的真 HTTP 與六項隔離 DB 回歸；iOS 與真通知仍待他人驗收。

## 2A 行程維護

`GET /v2/trips/:id/itinerary/edit-context`、`POST /v2/trips/:id/itinerary/requests` 及 `GET .../requests/:uuid` 已實作，僅目前管理員。Web actions 抽薄並共用 `itineraryMaintenance.ts`；Native command／receipt 在同一 trip fence 交易完成，讀取為授權 snapshot、不寫 fence。保留票券與刪除關聯／清理工作；App 表單與確認後持久化接 2B／2C，Web 舊 RPC 不新增 journal。欄位、日期／衝突／刪除影響、錯誤、256 KiB 例外及原 UUID 恢復詳見 [唯一契約](../../mobile/docs/BACKEND_CONTRACT.md#2a-行程維護服務與恢復契約)，待驗見 [交接](../../mobile/docs/LOCAL_ACCEPTANCE.md#2a-行程維護交接)。

## BD1 同日活動批次刪除

管理員 `POST /api/v2/trips/:id/itinerary/activity-deletions/preview`、`POST .../activity-deletions` 及 `GET .../activity-deletions/:uuid` 已提供獨立嚴格契約，與 Web cookie actions 共用原子服務；BD2 App 已接入。最多 15 個不同活動、所選 revision／日上下文核對、無副作用預覽／查詢與 actor／UUID 終局、資料最小化及未知結果恢復見 [共同設計](../../../docs/design/ITINERARY_BATCH_DELETE.md#bd1-實作與交接) 與 contracts OpenAPI。沿用 no-store／Vary Authorization，公開分享不增加端點或私人票券資料；單筆維護端點及既有 receipt 保持相容，無 migration。`test:mobile-api` 已加入可丟棄本機 replica-set 與真 HTTP 恢復案例，不取代 Web／iOS 實際操作。

## CD0 跨日資料與相容

v2 行程 read／edit context 與寫入新增可空 `endDayOffset`，編輯 context 宣告 `capabilities.activityEndDayOffset`；省略更新保留、明確 null 清除，沒有新 API 版本。Web 單筆／整日寫入共用相同保留規則。批次預覽只有 `includeEndDayOffset: true` 才輸出新 target 欄位，原 UUID／receipt 不改寫。共同範圍、migration、能力與後續畫面交接見 [唯一規格](../../../docs/design/ITINERARY_PRESENTATION.md#cd0-實作與交接)；本輪沒有開放跨日表單或延續提示。
