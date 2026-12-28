# 手機 App 架構

採 Expo + React Native + Expo Router + TypeScript strict，位於 `travel-budget/apps/mobile`。同一 repository 的 `apps/web` 維護 Web、API 與業務服務；`packages/contracts` 提供共用 HTTP DTO 與 runtime schema。

## 一套後端，兩種前端

登入憑證檢查、旅行列表與摘要、支出清單／明細、結算讀取與新增支出的寫入服務（`createExpenseForActor`，Server Action 與 HTTP 各為 adapter）都已接入此分工；手機的新增畫面透過同一組 HTTP API 寫入，金額分攤由後端預覽，手機只送出預覽的結果。

```mermaid
flowchart LR
  WEB[Next.js Web] --> ACTION[Server Actions adapter]
  APP[Expo iOS / Android] --> API[Next.js HTTP API adapter]
  ACTION --> SERVICE[同一套業務服務]
  API --> SERVICE
  SERVICE --> DB[(同一個 MongoDB)]
  SERVICE --> EXT[R2 / AI / 通知]
```

Server Actions 與 HTTP API 是兩個呼叫入口，均由現有 Next.js 後端提供。權限、分帳、交易、冪等與檔案驗證只維護一套服務。API、資料庫連線與 migrations 由 Web workspace 維護。

## App 行程閱讀

`features/itinerary` 提供單一記憶體 Query、水平逐日選擇與日卡分隔活動 FlatList；薄路由為 `trips/[id]/itinerary`。`TripLayout` 提供行程、旅行摘要、支出及結算。列表主區和旅券標題直達行程，原摘要路徑 `trips/[id]` 由分頁、「更多」及旅後回顧開啟。日卡日期與排序由後端提供，App 不拼接空白日或重新排序；活動結束日期僅由 contracts 共用 date-only 規則推導。選中日以穩定 ID 保留，日遭刪除時回第一個現有日；換日重建列表並回頂端；水平列依實際量測位置顯示選中日，完整選單保留。日卡表頭／備註／工具列與活動清單沿用同一 surface，單筆選單與詳情不另掛遠端 Query。

[從活動記帳](../../../docs/design/README.md#從活動記帳)只把旅行、日與活動 ID 帶到原新增支出路由。依成員行程解析預填內容，沿用每趟旅行的 SQLite 草稿與既有確認流程。新增、修改及刪除支出後同步刷新行程 Query。

行程 Query 使用 requestAs、AbortSignal 與 catalog 撤權世代守衛，403／404 納入 catalog 既有持久拒絕；畫面在 session／catalog／HTTP 拒絕任一成立時卸載私人閱讀器，晚到結果不能解除隱藏。沒有新 provider、SQLite 表、背景同步或票券儲存；本文／備註以原生可選取 Text 顯示，全部文字可換行。

`ActivityContinuations` 在閱讀器共用 contracts 純投影，不進 FlatList 活動資料或批次頁；唯讀全螢幕 Modal 以來源日／活動 ID 解讀最新 Query，與原列共用 `ActivityDetails`。Modal 內建立自己的 `SafeAreaProvider`，四邊安全區包住含標題、內容及關閉按鈕的 ScrollView，依原生彈窗邊界更新，不套用固定狀態列高度或啟動快照。關閉恢復原觸發項焦點及列表位置；來源消失清除詳情，換帳號／撤權沿閱讀器卸載。沒有新 Query、路由或持久化；四語來源摘要以 ICU 格式化。

共用 UI、導覽及行程文字透過 `components/Text` 訂閱系統字級；iOS 熱切換時只替換底層原生文字節點，促使重新量測。控制項、選日／FlatList、詳情 Modal、表單及 provider 不以字級重建；原生 ref、文字樣式與無障礙屬性仍往下傳，不限制縮放。已在 iOS 模擬器複驗字級切換，涵蓋範圍見 [CD4 驗收進度](../../../docs/design/ITINERARY_PRESENTATION.md#cd4-驗收進度)。

## App 行程日維護與恢復

`features/itinerary/ItineraryEditorScreen` 共用 2B／2C 的確認、未保存提醒、登入／catalog 守衛與提交狀態；`DayEditorScreen`／`ActivityEditorScreen` 提供各自欄位、快照與確認摘要，薄路由為 `trips/[id]/itinerary/day`／`activity`。按環境／帳號／登入世代／旅行／日／活動／模式重建；未確認輸入與已檢視 command 僅頁面記憶體，不因 refocus 重置。`dayForm`／`activityForm` 用共用 schema 驗證並組 command，最終授權、日期／版本／容量與關聯效果仍由 2A 後端決定。CD2 的 `ActivityTimeFields` 將日期選項與未確認輸入留在原表單記憶體，`activityForm` 只在能力成立時將有界日差放入確認 body；缺能力停用新欄位並以省略保留原值。`presentation.activityTiming` 依 API 來源日日期呼叫 contracts 的純 date-only 規則，供閱讀／詳情／衝突／批次摘要共用；不引入 Web 原始碼或時區引擎。活動只比對目標 revision；其他活動修改不觸發整日衝突，所屬日標題／日期變動仍要求重新確認。

閱讀器只在上層觀察一次現有旅行摘要的管理員角色，將權限／連線傳入日及活動操作；列不掛額外遠端查詢。活動表單保存未改地點的翻譯／國家 metadata，票券由既有後端保留，App 不讀取或送出票券 key。
2B 擴充既有 `pending_mutation` 的 `itinerary.write` JSON envelope，沿用 schema 11，沒有新增 provider、資料庫、表或帳務幣別。body／HTTP receipt 都直接驗證共用 itinerary schema；本機結果包裝僅為 E 操作畫面提供一致的 tripId／狀態，不改 wire 契約或虛構 ledger。原 UUID、body、同旅行 C／E 互斥與帳號 429 由既有 TripEntry 協調；查詢使用旅行內原 requests endpoint，終局核對 UUID／旅行／operation／已知日及活動 ID／刪除狀態，committed 清除 body，rejected 保留以供明確續改。

編輯資訊讀取同樣套用持久等待、登入／catalog 世代及每次 fetch 守衛；403 FORBIDDEN 表示降權、不寫整趟旅行 tombstone，404 NOT_FOUND 才走既有撤權保存。E 已知 429 即使落盤失敗也保留本次記憶體絕對期限，下一次操作先修復保存，不延長原期限；只有成功落盤才保證重啟保存該期限。行程提交成功使同旅行讀取失效；原 E 啟動／前景／重連恢復只查詢，POST 重試必須明確操作。規則與待驗集中 [契約](BACKEND_CONTRACT.md#2a-行程維護服務與恢復契約) 與 [2B](LOCAL_ACCEPTANCE.md#2b-app-行程日維護交接)／[2C 交接](LOCAL_ACCEPTANCE.md#2c-app-活動維護交接)。

## App 活動批次刪除

`features/itinerary/ActivityBatchScreen` 由閱讀器進入獨立 stack 路由 `trips/[id]/itinerary/batch-delete`；FlatList 與底部操作列由 ScreenFrame 管理安全區，不在每列掛遠端查詢。選取按環境／帳號／登入世代／旅行／來源重建，使用同一管理員 edit-context 的 ID／revision，未確認標籤與內容僅記憶體。批次 preview 的 missing／changed 與日上下文核對後才能確認，`NOT_FOUND` 不當作撤權；全旅行拒絕仍由既有 context／閱讀守衛遮蔽。

`pending_mutation` 新增 JSON operation `activities.delete`，沿用 schema 11 與 TripEntry 的 beforeSend、登入／catalog 世代、同旅行 C／E 原子保留和帳號絕對 429；不修改舊 `itinerary.write` body 或結果。新 receipt 用 contracts 的獨立 runtime schema，另核對日／活動完整集合及 count；沒有帳務 ledger，不進帳務單位驗證。拒絕保留固定 body 供明確恢復選取，已提交清除 body；provider 同時使該旅行讀取失效。啟動恢復僅查原結果，原內容 POST 重試仍由 E 引擎在明確操作後查詢再送；`OperationsScreen` 提供批次名稱、終局提示、原 UUID 及被拒續改入口。沒有新 provider、資料表、DB migration 或後端契約變更。

## B3：Mobile 帳本與舊資料恢復

線上旅行／帳務讀取與新確認操作使用 v2，HTTP 必須驗證共用 v2 schema 的 ledger；缺單位、子資料單位不一致或服務未就緒都阻擋，不 fallback v1。B5c-1 起 `api.environment` 是原已驗證 v1 環境識別（設定 `/api/v2` 也正規化為同一字串），`transport()` 從同 origin 送出 v2；B5d-1 起所有請求（含 auth 與恢復）只走 v2，共用登入世代、refresh、beforeSend 與 SQLite／429 scope。`api/recovery.ts` 只判定 v1 舊紀錄已退役：仍解碼、不改標，但不再送出或補查。遠端 Query key 尾端加 v2，本機 key 不變。名冊觀察器與 catalog 保留原撤權世代規則。

`api/contracts.ts` 只組合共用 schema：選用的 optional ledger 型別允許讀舊本機 TWD 快照；live v2 一律要求 ledger。`api/ledger.ts` 的缺欄位 TWD 退路只供上述已知 v1／舊快照與尚未載入的畫面。所有閱讀、原幣判斷、均分預覽／編輯、還款及匯率設定使用實際基準；JPY 也保留兩位精度，結算與尾差仍由後端決定。每日參考值走旅行 v2 endpoint，並核對回傳基準。

SQLite schema 9 以同一交易在 C／E envelope 加 api_version、base_currency、money_scale；舊列外標 v1／TWD／2，不改 frozen JSON、UUID、順序、denied 或 429。新草稿 raw JSON 保存 ledger／apiVersion，catalog 保存帶 ledger 的選項；舊 raw JSON 不重寫，只能按 TWD 續填，續填與目前選項單位不同時保留並阻擋確認。新 C／E 保存 v2 body 與來源單位；加入前未知基準的 E envelope 以 null 保留未知，查回原 receipt 才取得單位，不預設為 TWD，恢復查原 endpoint、原 UUID，不能跟隨新設定重建 body。C 新版重試先查 receipt，錯誤或不同單位不清紀錄；已損壞的 pending 解析阻擋，不再略過讓新 UUID 可送。

SQLite schema 10（B5c-2）在 D `expense_queue` 加 api_version：升級前的列標 v1，之後入列為 v2。options、預覽、prepare 與交 C 的 pending envelope 都用該列保存的版本，prepare 以 SQLite 現值為準，版本或 body 不符就拒絕，不改標舊列、不補算金額。D 仍只接受 TWD 基準＋TWD 原幣＋均分。B5d-1 起只建立 v2 的 C／D／E 紀錄（SQLite insert／prepare 也拒絕 v1），舊 v1 列不送出、不補查：C pending 與已 prepare 的 D 只能由使用者在待處理／佇列畫面明確捨棄（同交易移除 C 列與 D 列、草稿留 tombstone，結果仍未知）；未 prepare 的 D 轉為需確認（reason `retired`），可移回草稿重新確認或捨棄；E pending 只能捨棄，已完成的 v1 結果照常顯示。schema 不變。

v2 C 的業務驗證拒絕由後端交易保存 receipt，含 `VALIDATION_ERROR`；原 UUID 補查取得終局後，SQLite 原子解除 pending 並恢復 handed-off 草稿的原始輸入／新 revision，使用者重讀名冊及重新預覽後才能新確認。重啟只查詢；一般 400、`not_found` 或補查失敗仍保留原 UUID，不猜測未提交，也不直接換 UUID 解除阻塞。

D 新舊 queued／prepared 均維持 TWD／匯率 1／均分；非 TWD 帳本與外幣只能保存草稿，入列／prepare／同步各自檢查。非 TWD 建立依後端 capabilities 顯示選擇，後端固定開放、未部署，沒有環境變數開關；既有能力欄位固定 true，App 不自行決定支援清單。iPhone＋iPad 操作由他人驗收，Android 僅保留工程相容；B4 未完成，完整裝置與閱讀器不在此結案。

BC2a 的 `features/tripEntry/currencySelection.ts` 只處理候選、四語／英文顯示與搜尋排序，與 Web 共用靜態測試 fixture，沒有跨應用原始碼引用。`BaseCurrencyField` 受控接收基準、能力候選與面板開關；搜尋文字只留元件記憶體，不進 body／SQLite。原表單與 E 引擎保持掛載，Modal 僅有本機顯示／焦點／鍵盤操作，不新增查詢或 provider；BC2b 表單按環境／帳號／登入世代重建，能力 key 含原登入世代；requestAs 的 beforeSend／回應後與所有晚到回呼檢查原 owner。按鈕／回呼共用能力與本機 journal 守衛，送出同步 ref／已保存凍結防重；pending 只讀原 payload，查詢與重試仍交 E 引擎，不由能力清單重建 body。

## 目錄與依賴

```text
src/
  app/                 Expo Router 路由；匿名帳號頁與 (app) 的線上分頁／私有動作／受限本機頁
  features/
    auth/              登入、恢復登入與安全路由；匿名註冊／Email 驗證碼重設
    navigation/        全域／旅行分頁、我的、選旅行與本機記帳入口
    trips/             旅行列表、摘要與查詢 hooks
    travelMap/         私人地圖、原生手勢、重遊與年度明信片
    expenses/          支出清單、明細、游標查詢與列資料轉換；新增／維護支出拆分為畫面殼層、
                       狀態控制器（useNewExpenseEntryController／useEditExpenseController）與表單區段
    localDrafts/       受限本機入口、最小旅行快照與持久化撤權
    settlement/        結算畫面、查詢與本人視角排序
  providers/           Query、SafeArea、Auth 及網路／前景同步
  api/                 HTTP client、runtime DTO 驗證、session manager
  storage/             環境隔離的 SecureStore 憑證／本機身分；草稿、旅行快照與待確認支出的 SQLite 紀錄
  components/          共用按鈕、頁面、iOS 鍵盤輔助列（keyboardAccessory）、提示與指標
  i18n/                依 5 個領域目錄拆分的四語訊息（catalogs/* 匯整於 messages.ts）、ICU 快取格式化與語系 adapter
  theme/               深淺語意色彩、字級／行高、間距、圓角與尺寸 tokens
docs/                  現況、規範、契約與規劃
  decisions/           架構決策紀錄
assets/                目前保留 Expo 模板圖示
```

路由為 `trips/[id]`（摘要）、`trips/[id]/expenses`（清單）、`trips/[id]/expenses/new`（新增）、`trips/[id]/expenses/[expenseId]`（明細）與 `trips/[id]/settlement`；`features/expenses`、`settlement` 各放畫面、查詢選項與可單元測試的純函式。

`AppProviders` 留在根 `_layout`，登入、QueryClient、草稿、C／D 與 E 引擎不因切分頁／表單而重建。`(app)` 的 Stack 同時容納 `(tabs)`、私有 `trips` 動作、`record` 選擇器及 `(local)`；`Stack.Protected` 只在 signedIn 時提供前三者，local 只進本機頁。全域及旅行分頁共用 `selectTab`。Expo Router 底欄依 route key 呼叫 `navigateToTab`，版面內選單以 `navigation.navigate` 切換。再次點「我的旅行」可從旅行內回原清單。「本機記帳」、「記一筆」與「個人統計」開在分頁上層，阻擋連點，返回保留原列表。旅行分頁切換明確傳入父層目前的 `id`：未造訪的 sibling route 尚無 params，不可只沿用目標 route.params，否則支出／名冊／結算會查詢 `/trips/undefined/...` 並誤顯示撤權。全域分頁不傳旅行參數。選擇器以 replace 交給既有新增／本機草稿，取消可 pop 回原分頁；成功進旅行使用 dismissTo 沿用原分頁。網址維持原路徑，新增 `/me`、`/record` 與 `/work`。

`components/frame.tsx` 按容器分配安全區域：全域列負責底部、旅行頁首負責頂部，FlatList 直接使用 ScreenFrame，不外包 ScrollView。`components/screen.tsx` 管理共用頁首與 FormPage 的鍵盤避讓，表單在分頁外仍沿用 feature 的 usePreventRemove 與 D 保存；命名旅行上下文與整個旅行空間受既有 catalog／HTTP 撤權限制，長名稱留在可捲動內容中。

U3d-1 的 `ExpenseFormParts` 只組合共用 Card／Section 及付款人、選取人數與可展開選擇器；展開狀態只存在元件記憶體，不進 SQLite、preview key 或 E body。成員失效／驗證錯誤要求選擇器展開，警告／移除操作由上層放在外面；`SplitFields` 的模式與逐人輸入也在外，不隨收合卸載。新增仍由 DraftEditor 保存／previewReducer 失效；編輯仍由 maintenance prepareEdit 核對新 context／revision，確認區顯示完整舊／新份額。金額與適用匯率的 iOS accessory、說明 Next 到日期及原 FormPage 鍵盤避讓不變；沒有新 provider、請求、持久化欄位或金額算法。

U3d-2 只調整結算／還款、預算、收據及本機恢復頁的資訊層次：結算按既有 ID 分出本人相關／其他建議，收合不讀取或改帳；預算只將未超支分類進度放入既有 Disclosure，必要警告、新舊確認及全部編輯欄位仍在外。共用 RecoveryCard 改緊湊區內間距；本機入口沿同一可見性／待處理計數，收據恢復顯示原 UUID 與結果。未新增 provider、HTTP／SQLite 欄位或清理時機，Payment／Budget／ReceiptWriter／C／D／E 的 beforeSend、revision、固定 UUID 及共用期限保持原流程。

U3b-1 的 `ScrollChromeProvider` 只組合全域／旅行導覽的 React 節點；Page 將 `ScrollChrome` 放入原 ScrollView，旅行／支出列表放入原 FlatList header。字級倍率達 1.5 或量測標籤不能容納時，用有安全區與 ScrollView 的 Modal 選單取代固定列；安全區沿上層繼承，固定頁首只消耗頂部、固定底列只消耗底部。沒有新增業務 provider、外包列表的 ScrollView、路由 key 或資料持久化；同層選取仍由 `selectTab` 傳入父 trip ID。正常頁首的上下文選單也可讀完整名稱，撤權後立即拿掉上下文名稱／邀請，不改 catalog 重讀保護。

U3b-2 的 `EntryGroup` 只呈現同 surface／分隔線的次入口，每列單一無障礙控制、至少 56 點且全文換行；概覽仍由呼叫端傳目前 trip ID，不另判斷管理權限。旅行列表與「我的」共用 `LocalWorkLink`／`useLocalWorkCounts`，收起零項、不掩蓋載入／儲存錯誤；沿用既有引擎的帳號／環境 Query key 與 SQLite 讀取，不新增遠端請求、預算快照或持久化狀態。

U3c-1 的 `ExpenseListItem` 在既有 FlatList cell 內放 date-only 標題，再呈現單一 `ExpenseRow` 按鈕；兩份列表都以展平／去重後的相鄰日期判斷組首／組尾，不外包 scroller、不新增查詢或日總額。列元件只量測扣除內距與圖示後的容器，依字級／寬度切橫排或直排，沿既有基準幣別格式與上層成員索引。一般 Query 分頁與搜尋 reader 的 filters／summary／revision、權限守衛及生命週期不變；頁內協調見下方 G4b／U3c-2。

支出清單使用 TanStack Query 的游標式無限查詢；下拉更新一起重讀名冊，支出只保留並重讀最新一頁，較舊頁面按需再載入。所有私人查詢的 key 以 `[API 環境, 帳號, 資源, 旅行…]` 開頭，換帳號不會讀到同一筆快取，登出仍會清除全部。 成員標籤在畫面上層建索引，閱讀頁共用 expense-options 的帳號／環境／旅行 key，observer 設定 refetchOnMount false，列與標籤不掛載查詢；TripChrome／表單仍重新核對選項。建立／編輯／還款 context 與最新衝突 context 各建索引，規則及歷史名冊限制見 [FEATURES 成員識別](FEATURES.md#成員識別)。

依賴方向：`app → features → api / storage / i18n / theme`。API 與 storage 不得反向 import 畫面或路由；route 不直接呼叫 fetch，也不計算業務交易。跨 feature 使用明確的公開 export，避免引用彼此內部元件。

共用 UI 使用 `theme/tokens.ts` 與 `components/ui.tsx`；`components/icons.tsx` 以原生 View 輪廓／ActivityIndicator 實作裝飾圖示，不新增字型或平台依賴。Action 的明確 `variant` 優先於舊 `secondary`；Notice 的 `tone` 決定視覺語意，`announce` 決定通知強度，可用 `announceText` 提供簡短摘要。一般說明預設不通知，warning／danger 預設 polite；自動保存與秒數倒數明確停用通知。iOS 按訊息／強度變更通知 VoiceOver，Android／Web 使用 live region；Card 不合併子控制項的朗讀焦點。TextField 的 ref、事件與鍵盤 props 由呼叫端提供，元件管理聚焦／錯誤輪廓，頁面仍負責業務驗證與完成入口。

`api` 負責 transport、headers、timeout、錯誤映射；feature hooks 負責 query key 與快取失效。表單輸入由 `DraftEditor` 管理並持久化，遠端狀態交給 Query；沒有跨頁需求時不增加全域狀態框架。

## M1 本人資料

`features/profile/ProfileEditor` 是頁面內的線上控制器；`/profile` 在 signedIn stack，按環境／帳號／登入世代重建，沒有新根 provider、SQLite 或 Query 持久化。`GET/PATCH /api/v2/me/profile` 用獨立私人契約，`/me` 與登入／refresh 的 user DTO 不變。未確認名稱與 Email 只留頁面記憶體，名稱保存前共用 schema 驗證；beforeSend 每次檢查目前登入、連線／前景，雙擊合併、晚到回應不跨登入世代。結果不明凍結保存，明確 GET 後才允許使用者決定；GET 不是原寫入的 receipt，不宣稱證明某次請求成功或失敗。

`SessionManager.updateUser` 只更新當前帳號的非敏感 user，憑證／身分快照經原 storage queue 原子保存。refresh 保留同世代較新的本人資料，憑證輪替與姓名保存互相等待時不寫回舊 token；本機保存失敗不撤銷未變動的憑證，顯示名稱仍在記憶體更新並可單獨重試。重試取當前 session 身分，不以舊頁面快照覆蓋較新名字。成功落盤才保證離線重啟的名稱；線上重新登入／refresh／本人讀取可取最新資料。偏好維持裝置範圍，關於拆 `/about`，本機 C／D／E／附件路徑與資料保持原流程。

## 資料能力與後續工作

| 類型         | 目標責任                                              | 實作時機                   |
| ------------ | ----------------------------------------------------- | -------------------------- |
| 遠端快取     | TanStack Query；key 包含帳號、環境與資源範圍          | 已實作（僅記憶體）         |
| 登入憑證     | access token 記憶體；refresh token SecureStore        | 已實作                     |
| 待確認支出   | SQLite 紀錄（`expo-sqlite`），獨立於可清除的快取      | 已實作（階段 C）           |
| 支出草稿     | 原始表單、修訂保存與原子交接；不保存預覽              | 已實作（D1）               |
| 離線草稿入口 | 最小旅行／成員選項快照、受限本機身分、冷啟動續填      | 已實作（D2）               |
| 待送支出     | 均分意圖、多筆佇列與前景同步；OS 背景排程另排         | 已實作（D3）               |
| 原生生命週期 | AppState／網路 adapter 接 Query focus／online manager | 已實作                     |
| 檔案         | App 私有目錄、穩定 upload ID、begin／finish 協議      | 收據／頭像已實作；相簿另排 |
| 通知         | 原生裝置 token 與後端裝置註冊                         | 核心流程穩定後             |

Query 預設不重試；私人資源的讀取經 `keepAccessDenial`：收到存取拒絕（401／403／404）後，該拒絕保持為查詢的錯誤，暫時性失敗不會讓隱藏的快取重新出現，直到成功讀取。其他請求發現的拒絕（例如新增支出的預覽被拒）以 `recordAccessDenial` 記為該資源查詢的錯誤，效果相同。HTTP 在 401 時由 session manager 合併 refresh、最多重送一次。429 尊重 Retry-After；其餘錯誤由使用者明確重試。登入／登出先取消並清除私人查詢，key 包含 API 環境與帳號。Token 不進 Query cache；refresh 持久化完成後才公開登入狀態。`SessionManager.requestAs(userId, …)` 只在該帳號仍是目前登入者時送出，換帳號或登出後在送出前就失敗，不會用另一個帳號的 token 送出前一個帳號的請求。

前景／網路 adapter 在啟動時同步目前 AppState，回到前景時重新讀取連線狀態；較舊的非同步網路讀取不得覆蓋較新的事件或讀取結果。Query 沿用 30 秒新鮮期，回前景／重新連線會更新已過期的觀察中查詢，離線暫停的首次讀取可在連線恢復後繼續。

憑證輪替後若安全儲存失敗，session manager 清除舊 session 與私人快取，並嘗試撤銷新憑證。非同步恢復、refresh、登出及儲存清除都檢查登入世代，避免舊請求覆蓋後續登入；請求的回應不論是資料或錯誤（包括看似確定的 400、404、5xx 與斷線），登入世代已更換就一律以 `CANCELLED` 結束，不會被當成新登入的答覆。同一世代的 refresh／登出各自合併併發請求。

## 新增支出與不確定結果

線上新增是一個與畫面無關的引擎（`features/expenses/entry.ts` 的 `ExpenseEntry`），由 `ExpenseEntryProvider` 在 App 層建立一次；畫面只呼叫它並顯示結果，離開畫面不會取消或清除已送出的請求。

```mermaid
flowchart LR
  FORM[新增畫面：驗證、預覽、確認] -->|凍結內容＋新 UUID| ENGINE[ExpenseEntry]
  ENGINE -->|1 先存入| DB[(SQLite 待確認紀錄)]
  ENGINE -->|2 requestAs 帳號| API[POST /trips/:id/expenses]
  API -->|200| DONE[移除紀錄、重讀清單與結算]
  API -->|明確 4xx 拒絕| EDIT[移除紀錄、回到編輯]
  API -->|逾時／斷線／5xx／回應遺失| LOOKUP[GET expense-requests/:uuid]
  LOOKUP -->|committed| DONE
  LOOKUP -->|not_found／失敗| KEEP[保留紀錄：只能查詢或以原內容重試]
```

- **先存後送**：紀錄含環境（API 位址）、帳號、旅行、UUID、凍結的請求內容與狀態（`sending`／`unconfirmed`），不含 token。寫入失敗就不送出 HTTP。表以 `(environment, account_id, client_request_id)` 為主鍵，所有讀寫都帶環境與帳號，不同帳號或環境互不可見。App 重啟後仍在，登出、換帳號與清除查詢快取都不會刪除它。
- **只有明確的伺服器答覆才結案**：200（含重播）或查詢得到 `committed` 才移除紀錄並顯示已儲存；寫入前的明確拒絕（來自 API 本身的 400／413／415 等）才移除並回到編輯。401／403／404／429 與所有逾時、斷線、5xx、無法解析的回應都不證明沒寫入（先前的嘗試可能已提交），紀錄保留。非 API 本身的 4xx（例如閘道的網頁）同樣不被信任。refresh 的 HTTP／傳輸錯誤另標記來源，只暫停並保留紀錄，不套用支出端點的拒絕規則；晚到錯誤先檢查登入世代。409 一律查明原請求，不換 UUID。
- **不確定期間鎖定**：只能查詢結果，或以同一個 UUID 與同一份內容重試（後端以 receipt 去重，不會重複記帳）；同一旅行在紀錄確認前不能新增其他支出，避免把可能已存的支出重新輸入。同一個請求的查詢與重試依序執行。
- **恢復**：App 啟動、回前景與恢復連線時，對目前帳號的所有紀錄查詢結果（只讀，不自動重送）；本機移除失敗時不再送出，下次讀取再移除。
- **帳號隔離**：引擎的每個請求經 `requestAs`；晚到的舊帳號回應（成功或錯誤皆然，包括 400）一律以 `CANCELLED` 結束，只讓該帳號的紀錄維持待確認，不影響新帳號，也不刪除紀錄；同帳號再次登入後以查詢找回。

Web 預覽沒有登入也沒有資料庫，打包時改用 `pendingExpenseDatabase.web.ts`，不引入 `expo-sqlite` 的 wasm 版本。SQLite 邏輯寫在小型介面之後（`storage/pendingExpenses.ts`），測試以 Node 內建 SQLite 執行同一份 SQL。

## 草稿保存與交接（D1）

`DraftEditor` 管理原始輸入、保存狀態與續填／捨棄。保存工作不依賴畫面掛載；同一環境／帳號／旅行的所有 editor 共用序列，重新進入會先等前一畫面的存檔。`expense_draft` 主鍵為 `(environment, account_id, trip_id)`，每筆含草稿 UUID、修訂號、原始輸入、更新時間與狀態。只更新同一草稿世代的較新修訂；捨棄／成功留下不含輸入的 tombstone，晚到存檔不能復活草稿。序列與 UI 修訂檢查避免舊存檔回應把最新狀態標成已保存。保存失敗保留記憶體輸入並提供重試。

資料庫仍為 `travel-budget-pending.db`；`storage/expenseDatabase.ts` 集中管理交易與版本升級，新增草稿表但保留原 C pending 表。共用連線的全部讀寫序列執行，C 的前景查詢不會混進 D1 的交易。草稿確認時 `PendingExpenseStore.insert(record, draftRef)` 在單一交易核對草稿 UUID／修訂、建立 pending 的凍結內容，再標記來源為 `handed-off`。交易失敗不送出；提交後原草稿保持鎖定，即使當機或清理失敗也不能用新 UUID 重送。明確拒絕時 `remove(..., 'rejected')` 同時恢復原始輸入並移除 pending；成功時同時清空草稿輸入與移除 pending。結果不明仍由 C 的原請求負責。

新增入口按環境／帳號／旅行重新掛載，避免前一帳號的 UI 狀態殘留。每次進入先重新以 `requestAs` 讀取旅行選項，成功後才顯示本機草稿；已知撤權持續隱藏，直到成功讀取。續填只還原原始輸入，任何修改取消舊預覽。預覽前再刷新成員／分類，失效選項需明確修正，取得新的後端分攤並經使用者確認才交給 C。已授權的開啟表單離線時仍可存檔；斷線取消舊預覽，恢復連線後須重取。受限離線入口見 D2。

## 受限離線入口（D2）

`SessionManager` 的 `local` 狀態只有本機帳號身分，沒有 session／access token。SecureStore 將 refresh token 與線上確認過的 user 原子保存在同一環境 slot；token 外層格式與 user 分開驗證；本機 user 不符合目前 schema 時忽略身分，保留有效 token 供線上刷新，不能因此進入本機模式。舊格式 token 仍可線上更新，但不能推測本機帳號。只有 restore 的 NETWORK／TIMEOUT 可降入本機模式，401 清除身分，安全儲存失敗與其他伺服器錯誤仍顯示登入錯誤。`(app)` 的線上分頁與私有動作只接受 signedIn；`(local)` 的 `/drafts` 與 `/drafts/[id]` 接受 signedIn／local。本機表單共用 D1 editor，禁止離線 HTTP 預覽／提交；可按 D3 契約明確確認均分規則並加入待送佇列。`requestAs` 仍須有效 session，未確認草稿不因網路恢復自動送出。同步與 C 的自動結果查詢只在 signedIn／前景／連線時執行。

資料庫版本 3 新增 `draft_trip`，保留 D1／C 表與原始輸入。只保存旅行名稱、成員／分類選項、更新時間與拒絕標記，不保存帳務數字或整份 Query cache。`DraftCatalog` 觀察 Query 的實際成功讀取並以共用 SQLite 序列保存；手動寫入 Query cache 不算授權。旅行摘要預載成員選項，只有名稱的快照可顯示入口但不能建立草稿。快照保存失敗不阻擋既有線上帳務，提供本機保存失敗提示。

旅行層級的 403／404（單筆支出不存在除外）及預覽拒絕同步阻擋本機顯示，再保存清空名稱／選項的 tombstone。拒絕持久化失敗仍保持本次執行隱藏，讀列表前重試；只有拒絕標記成功落盤才承諾跨重啟保護。只有在最近一次撤權後開始的成員選項請求成功讀取與保存，才解除拒絕。`DraftCatalog` 在 Query fetch 開始時記錄環境／帳號／旅行的撤權世代；開始時間未被觀察或跨越後續撤權的成功回應不寫入快照，較舊的成功保存也不能清除之後的拒絕。原始草稿不被刪除，權限恢復後可重新確認。所有本機查詢使用帳號／環境 key、networkMode always，換帳號重新掛載 editor，Query 清除不刪除草稿／快照／pending。

## 確認後的待送佇列（D3）

`features/expenseQueue/sync.ts` 的 `ExpenseQueue` 共用 App 層引擎與生命週期；登入路由及本機路由皆可進 `/queue`。`storage/expenseQueue.ts` 保存每筆均分意圖，資料庫版本 4 新增 `expense_queue`；版本 5 加入列內 `rate_limit_until`，版本 6 新增按帳號／環境保存的 `expense_rate_limit` 並遷移各範圍最大期限，保留 C／D1／D2 與既有佇列資料。所有表共用序列／交易；查詢快取清除不影響佇列。確認草稿與原世代 tombstone 在同一交易，避免同一草稿重複加入，下一次開啟可建立新草稿。未送出項目移回草稿時產生新的草稿世代；舊 editor 保存不得覆蓋。準備送出與 C pending 原子交接，C 結案也原子清理佇列／pending。原始輸入及成員 ID 順序只存本機，不含 token／成員姓名／整份預覽；凍結後的 HTTP body 保存在 pending。

同步先重讀選項並比對整份 ID 順序，再取後端預覽；跨撤權世代的回應不能交接，非同步交接完成後再檢查撤權，並將同一世代與前景／連線檢查經 C 傳到 HTTP transport，每次 fetch 前同步執行，涵蓋 C 序列等待、SQLite 讀取／狀態保存及 refresh 後重送；撤權後保留 UUID／凍結內容並停止新的 POST。準備後只能查回／同 UUID 重試；失去授權保留原紀錄，refresh 錯誤不當成支出拒絕。C 在 POST／查詢收到 429 時立即持久化 `next_at`，涵蓋手動操作、自動恢復及 POST 失敗後的查詢；後續較短等待不覆蓋已存期限。429 在同一交易保存列內等待與獨立帳號／環境期限；佇列同步及 C 新增、手動查詢／重試、自動恢復皆讀取共用期限，捨棄、移回草稿或 receipt 結案不會解除等待，非佇列 C 的 429 也會保存。共用 SQLite 連線在讀取期限與限速交易提交後更新帳號／環境的記憶體期限；C 在每次 fetch 前同步檢查最新期限，涵蓋 SQLite 等待後的 POST、receipt 查詢與 refresh 重送，避免非同步讀取後新增的限速被略過。交易回滾不發布期限，本機攔截攜帶原始毫秒截止時間，C 與 D 都保存原值，不套用新 429 的至少 30 秒等待，也不因秒數進位而延長期限。每輪同步先檢查限速，再決定是否跳過衝突旅行；`reason = conflict` 不會將限速降成旅行內等待。版本 4 的衝突紀錄無法區分舊等待來源，升級保守將既有 `next_at` 同時保留為限速期限，到期後仍可只跳過該旅行。409 在查詢原 receipt 前先落盤，後續撤權、登入或限速錯誤不清除衝突；C 查詢／手動重試也遵守冷卻；App 前景以 30 秒 tick、回前景及網路恢復繼續，每個帳號環境只執行一個佇列 run，同一 pending 的 lookup／retry 仍由 C 序列。409 尚查不到 receipt，以及同旅行 C 未結案導致交接受阻，皆保存至少 30 秒等待，只跳過該旅行並繼續其他旅行；重啟後同樣遵守等待，409 保留原 UUID／凍結內容且不自動 POST。其他暫時性故障及其冷卻仍停止本輪。未入佇列的草稿從不自動提交，非佇列 C 紀錄只查詢。完整狀態、確認／分攤與失敗語意見 [D3 契約](BACKEND_CONTRACT.md#d3-離線確認與分攤契約)。尚無 OS 背景工作。

## 共用與平台界線

手機與後端以 `workspace:*` 引用 `@travel-budget/contracts`，schema 單一來源為 `packages/contracts/src/`（經 `src/index.ts` 統一匯出），OpenAPI 為 `packages/contracts/openapi.json`。`src/api/contracts.ts` 是薄 adapter，重新匯出共用 DTO 並保留憑證非空的用戶端驗證，不另維護 DTO 定義；常用幣別清單與帳本金額格式化（`formatLedgerAmount`）亦共用此套件。從 repository 根目錄執行 `pnpm contracts:generate` 更新產物，`pnpm contracts:check` 檢查同步。

共用契約只依賴純 TypeScript／Zod，不含 Node.js、React、Next.js、MongoDB 或 server SDK。Mobile 不引用 `apps/web` 原始碼。兩端共用行程日期與延續提示的純函式。金額與分攤由後端計算，各端保留自己的翻譯、UI 與儲存實作。

React Native 畫面不能直接沿用 Radix、DOM、Leaflet 或 Next provider。照片選取、推播、SecureStore 與 SQLite 採平台 adapter；公開分享頁與 Web PWA 繼續留在網站。Web 預覽只是開發便利入口。

pnpm workspace 統一安裝與 lockfile；App 各自保留 React／Expo 相容組合、產品版本與發布流程。根目錄 package 是 private coordinator，沒有產品版本。整併與邊界見 [repository 決策](../../../docs/decisions/0001-monorepo.md)。Expo 自動偵測 workspace 並設定 Metro，無須額外的 monorepo resolver 設定。

官方依據：[Expo Router 安裝與入口](https://docs.expo.dev/router/installation/)、[Expo monorepo 支援](https://docs.expo.dev/guides/monorepos/)、[TanStack Query React Native 整合](https://tanstack.com/query/latest/docs/framework/react/react-native)。

## 旅行入口（E1）

`features/tripEntry` 的線上表單、操作恢復引擎與邀請頁接獨立 E HTTP；`storage/mutations.ts` 在同一 DB schema 7 新增 `pending_mutation`，按環境／帳號／UUID 保存確認內容，交易升級保留 C／D。未確認表單只留畫面記憶體，導航以未儲存提醒保護；已確認者不可改／捨棄，只有終局 receipt 結案；成功清除 payload，E3／E4 拒絕保留輸入供新確認。啟動／前景／連線事件只查，不自動 POST。`expense_rate_limit` 仍是 C／D／E 共用帳號期限，同步鏡像守住最後一次 fetch；額外登入世代守住 SQLite 等待後 A→B→A。E1 無 tripId 時按操作種類防重，E3／E4 以同一 SQLite 序列／原子 pending 檢查協調 C／D／E 同旅行的確認與交接。

邀請頁用當次畫面狀態，沒有 Query 或 SQLite 快取；帳號／登入世代、請求世代與撤權 token 核對後才顯示或複製／分享。加入回應不保存 D 快照，導向後的 landing／expense-options 才重新授權。後端 `tripEntry.ts` 是 Web／HTTP 共用旅行交易服務，receipt 與站內副作用同交易，外部寄送於提交後處理。

## E2 匿名帳號入口

`(account)` 只允許 signedOut 進入；`AccountScreen` 使用 `AccountFlow` 管理註冊／寄碼／驗碼狀態，透過同一 `ApiClient` 發匿名請求，不經 SessionManager 的憑證或 refresh。共用輸入 schema 驗證正規化與 UTF-8 bytes，確認密碼只留 UI；離開／登入切換取消回應並清空輸入，晚到結果不能導向新流程。成功只以帳號／成功提示導回登入頁。

密碼、碼與未確認表單沒有 SQLite／Query／preferences 持久化；不走 E1 操作表或 C／D 佇列，不自動重試。收到 429 保留當次畫面的絕對等待期限並倒數，ApiClient 同時限制匿名端點；後端 keyed-hash 限流為權威，重開不能繞過。

## E3 支出維護

`expenses/maintenance.ts` 處理白名單差異、context／preview／再核對版本；`EditExpenseScreen` 的表單只存當次畫面，明確確認交給既有 `TripEntry` 引擎，與 D editor 分開。`pending_mutation` schema 8 增加 trip_id，C insert／D prepare／E insert 在同 DB 交易互查鎖；原請求恢復仍可執行。scope 的登入世代與每旅行撤權 token 在非同步等待前捕捉、每次 fetch 前核對，共用帳號期限不隨結案或提示移除消失。

E3 成功只存最小 receipt 結果並刷新資源，刪除明細不再重讀；終局拒絕保留本人非敏感輸入供明確重開，重開先授權及讀最新 context，可切回基本資料再人工確認。衝突核對採前一 context 為基線，只保留實際修改的欄位，其餘更新為最新內容，取消舊預覽並要求重新確認。結果不明不能換 body／UUID／捨棄，生命週期只查。四語、語意色彩、safe area、鍵盤與無障礙標籤沿用共用 UI；裝置驗收另行交接。

## E4 還款

`settlement/paymentForm.ts` 只驗證輸入並核對後端建議，不複製結算算法；`PaymentScreen` 共用登記／撤銷的線上表單，明確核對最新 context 後才交 `TripEntry` 保存。`payment.create`／`payment.delete` 沿用 schema 8 E 操作表、帳號／環境期限、C／D／E 同旅行互斥與登入／撤權守衛，無額外 schema 升級或原生依賴。

已確認請求凍結，啟動／前景／重連只查 receipt；終局拒絕保留原輸入，重開先讀授權 context，新確認才有新 UUID。查詢快照不保存還款 context，撤權立即隱藏私人資料。成功刷新既有結算／landing／列表，只讀失敗不推翻寫入；方向／金額不依 receipt 歷史快照樂觀覆蓋目前資料。後端服務與完整錯誤規則見 [E4 契約](BACKEND_CONTRACT.md#e4-登記與撤銷還款)。

## U2a 顯示層

`i18n/format.ts` 提供純金額／匯率／date-only 顯示，`useDisplayFormat` 依 App 四語傳入 locale；旅行卡片／概覽與支出閱讀共用，原始表單值與後端 money 規則不變。`expenses/ExpenseRow` 與 `rows.expenseMemberLabel` 只整理目前可見 DTO，使用 ID 識別本人及同名，null 參照與可選虛擬旗標明示狀態，沒有額外成員查詢或帳務快取。後端旗標只加入授權讀取的白名單，不改 Web／public DTO 或既有 receipt。

## G1a 旅行管理

`features/trips/TripSettingsScreen.tsx` 由私有 settings 路由依環境／帳號／旅行重新掛載；`settingsForm.ts` 只準備實際修改欄位及衝突重新套用。HTTP／contracts 與 Web 共用 `tripManagement.ts`；管理員資料及個人封存分開 revision，日期沿用相片重綁。確認後擴充既有 TripEntry／mutationPayload 的 trip.update／trip.archive，不另建引擎或 DB；pending 的同旅行鎖延續 C／D／E。`managementRefresh.ts` 在提交成功後只讀刷新相關 Query 與 D 名稱／選項快照，擷取登入／catalog 世代並同步檢查 429 期限；失敗不改已提交結果，429 落盤。地點只傳白名單真實座標，首片不增加地理搜尋依賴。

## G1b 成員管理

`TripMembersScreen` 由環境／帳號／旅行／恢復來源重新掛載，線上讀全名冊、核對 revision 後確認建立／更名；未確認輸入不落盤。沿用 TripEntry／mutationPayload 的 member.create／member.rename 與 schema 8 操作表，pending 互斥、固定 UUID、429 及撤權世代不另造機制。管理員拒絕不當作失去成員資格，原結果仍可查；對象不再虛擬需取消更名。成功只讀刷新沿用 managementRefresh，取消舊 options 請求後發布授權新名冊至共用 label Query 與 D 快照，避免晚到舊資料覆蓋現名／旗標。結算歷史旗標由後端原參照提供，public 結算仍使用原白名單；契約見 [G1b](BACKEND_CONTRACT.md#g1b-成員與虛擬成員)。

## G1c 存取管理

`TripAccessScreen` 掛在名冊管理入口，依環境／帳號／旅行重新掛載，讀 context／重新選擇／明確確認，再交同一 TripEntry 的 trip.access 操作。角色與移除只讀刷新；成功退出／刪除先隱藏記憶體入口，等待已排入 catalog 的舊快照保存完成後，SQLite `complete` 與 draft_trip denied 同交易提交，再取消旅行讀取並刷新列表。原結果恢復只對 leave／delete 意圖放行帳號範圍的 receipt，從不放行隱藏旅行的寫入；成功後操作列表不再導航至舊旅行，其他撤權資料仍隱藏。即使丟回應、退出後重啟或本機結案失敗，都保留原 UUID。認領入口只讀授權 URL，由使用者複製／系統分享到既有 Web 認領流程。契約及限制見 [G1c](BACKEND_CONTRACT.md#g1c-權限與危險操作)。

## G2a 幣別設定

`TripCurrencyScreen` 的 route 按環境／帳號／旅行／恢復來源隔離。畫面一次讀最新設定，用回傳的 supportedCurrencies 搜尋與建立欄位，不在每列掛查詢。未確認輸入不落盤；參考匯率明確讀取，與設定內容分開，失敗保留輸入且不產生假匯率。`currencyForm` 保留完整數值與可 round-trip 的科學記號，不用 parseFloat 部分解析或格式化四捨五入。

確認後新增 `trip.currency` payload，仍使用 schema 8 的 pending_mutation／同旅行協調／共用帳號 429，無新資料表；Web／HTTP 回傳原 revision result，E 引擎處理原 UUID 查詢與重送。拒絕保存原 settings 供 scoped 畫面重讀後恢復，403 admin loss 先查 receipt，不清除有效成員快取。成功用既有 refreshManagedTrip 更新授權快取；不改草稿、C pending 或 D 佇列內容。契約見 [G2a](BACKEND_CONTRACT.md#g2a-旅行幣別與參考匯率)。

## G2b 原幣新增與固定匯率

expense-options 在同一次旅行讀取補常用／預設設定與後端支援清單。新增使用完整原幣額與匯率預覽，後端仍 computeSplits→roundMoney→既有 createExpenseForActor／receipt，不新增手機換算演算法或改供應商。草稿保存可選 currency／rateText／rateSource／rateDate；缺欄位的既有 JSON 維持 TWD／1，schema 8 無 DDL／重寫。confirmedFields 驗回應原幣／精確匯率、成員與帳本基準幣別的分攤加總，再原子交接 C；sameExpense 比對固定原額／幣別／匯率與每份分。

表單的參考／預覽讀取共用 SQLite 帳號限速與登入／catalog 世代；確認 guard 經 ExpenseEntry.submit 傳入原內容 retry，每次 transport（含 refresh 重送）重新核對。429 保存失敗保持本表單期限並提示，後續先重試落盤；重啟保護仍以成功保存為前提。D 入列與 prepare／同步另檢查 TWD／1，外幣草稿不會被解讀成 TWD 意圖。讀取設定或参考值不改已存在原始輸入或 frozen body。

## G3b-1 進階新增資料流

`SplitFields` 共用模式／逐人文字輸入；`splitInput.ts` 僅做文字與共用契約驗證、ID 對應，不計算分攤。草稿 JSON 增加可選 `splitMode` 與 `splitValues`（amount／percent／shares 各自以成員 ID 保存文字）；缺模式按均分讀取，SQLite schema 10 不重寫舊 JSON。選項快照保留可選 splitPreviewModes／splitCreateModes，線上預覽前刷新兩項能力；缺寫入能力不接受進階預覽／確認。

預覽 key 含模式及逐人輸入，表單每次編輯取消請求／清除預覽；v2 runtime schema 核對雙單位份額，確認按回傳 ID 重排 split.values。C 原子交接、pending decoder、receipt 與原 UUID 直接保存相容契約的完整 body；不修改舊 body、序列或限速期限。D 共用 `isTwdQueueDraft` 增加均分限制，SQLite prepare 同時檢查當前列與確認 body，非均分只能還原草稿。手機編輯見下方 G3b-2；G2c 保留舊均分相容路徑。

## G2c 外幣編輯

E3 edit-context 在同一授權交易帶回旅程幣別選項與可選 recalculate 能力；equal 保持舊 App 的 TWD 範圍。後端將已存各人的帳本基準份額與原額／歷史匯率的 computeSplits 比對，合法且相同才允許重算；基本更新仍只 $set 明確 metadata。PATCH 新形狀成對帶 currency／exchange_rate，省略兩欄仍為舊 TWD／1 body；凍結操作及 receipt 指紋不補預設或遷移。

maintenance 純函式以歷史原額／幣別／String(rate) 初始化，讀 context → 原幣預覽 → 再讀 context；版本變動回衝突，不接受新 revision 自動寫入。畫面以輸入世代阻擋改值／斷線後晚到的預覽。衝突核對保留明確編輯，rate／currency 成對保留；E 引擎按原 UUID 及內容持久化／恢復，沿用資料庫 schema 8。編輯讀取共用 expenseReadGuard：429 保存失敗先重試落盤，普通預覽檢查 catalog 可見性，明確載入 context 可重新授權，但仍核對登入與撤權世代。

## G3b-2 進階編輯資料流

`maintenance.ts` 的 EditFields 保存可選的新 splitMode／逐模式 ID 文字；`editFields` 不猜歷史模式，未知成員以未解析選取保留。`EditExpenseScreen` 明確進入 split 模式再選分攤方式，共用 SplitFields。prepareEdit 在預覽前後讀 context，核對 revision、單位及編輯／預覽能力；editChanges 驗證完整 v2 預覽，按回傳 ID 對齊 values，產生既有 `mode: split` 契約。基本資料與舊 equal 路徑保持相容。

進階衝突 rebase 保留整份帳務意圖，基本欄位仍只攜帶相對前一基準的修改；任何更動／離線／背景推進輸入世代，晚到預覽及確認守衛等待不能沿用失效結果。E 引擎與 schema 10 原樣保存完整操作，原 UUID／receipt／共用 429 不變；只有終局拒絕後才由來源操作的 body 還原新表單，不從歷史支出猜模式，不建立離線編輯草稿。能力及使用者行為見 [FEATURES](FEATURES.md#g3b-2-進階支出編輯)。

## G4a 個人預算

`BudgetScreen` 路由依環境／帳號／旅行／恢復來源重新掛載，線上讀本人 budget context，不新增 Query／SQLite 私人讀取快照。`budgetForm` 保留原始文字、嚴格驗證及衝突差異，不計算花費；進度來自後端完整支出的 Web 共用計算。核對／確認捕捉輸入世代，SQLite 等待、背景、斷線與晚到回應不能恢復失效確認。

`budget.set` 加入現有 TripEntry／mutationPayload 與 OperationsScreen；保存原 revision／UUID／完整替換 body，沿既有 schema 10、共用 429、同旅行互斥與原結果恢復。終局拒絕保留原輸入供明確重開；成功只讀刷新 landing／旅行列表，不以舊 receipt 樂觀覆蓋預算。後端入口與隱私規則見 [G4a 契約](BACKEND_CONTRACT.md#g4a-個人預算)。

## G4b 搜尋與分析

U3c-2 的 `ExpenseBrowseProvider` 在既有根 providers 內維護一份按環境／帳號／登入世代建立的 registry，旅行各有 `ExpenseBrowseSession`／`ExpenseSearchReader`。`ExpensesScreen` 維持一份 FlatList，無條件用原 Query，非空已套用條件或開分析才切 reader；欄位與 applied filters 分開，`ExpenseSearchControls` 只呈現工具／同回應分析。名冊由既有上層 hook 提供，列不新增查詢。舊 `ExpenseSearchScreen` 只開啟該旅行工具並 `dismissTo` 原列表。

返回／同旅行分頁不無條件 refetch 或丟頁；記憶體保存條件、頁與可恢復 offset。`refreshTripData` 同時通知對應 scope／trip registry 及失效 Query；搜尋停止追加、重讀原條件第一頁，讀取成功且失效世代仍相符才結案並回頂／提示。暫時失敗保留快照與 dirty，不形成自動重試迴圈；離焦／背景取消，前景僅續讀焦點中的未完成／失效搜尋。註冊清理支援 StrictMode effect replay；換登入世代／帳號／環境清除舊結果，catalog 隱藏也清掉條件與 offset，授權恢復不帶回舊搜尋。程序重啟回預設，不新增 Query 私人搜尋快取、SQLite 表或搜尋歷史。

每次讀取先通過 `expenseReadGuard`，SQLite 後與 transport／refresh 重送前檢查登入、catalog 世代、前景／網路及持久共用等待。實際 429 保存原到期時間，保存失敗不能繞過；本機攔截不延長期限。舊回應以 generation 忽略；授權拒絕清結果，之後暫時故障不使私人資料重現。分頁只合併同 revision／單位，衝突保留上次結果並要求刷新，不拼接不同時點的總計與列表。後端契約與效能界線見 [G4b](BACKEND_CONTRACT.md#g4b-搜尋與分析)。

## G5 裝置偏好

根層 `PreferencesProvider` 在 Auth／草稿／C／E providers 外初始化一次 `PreferenceStore`；完成讀取（成功或失敗）才掛載畫面，避免先顯示錯誤語言。語言／外觀更新只通知訂閱，不以偏好或帳號作為 provider key。`useAppLocale` 結合已保存的選擇與 Expo `useLocales`；`usePalette`、`AppAppearance` 共用解析後的主題。ThemeProvider／StatusBar 與語意色彩一致，原生 Appearance 手動覆寫在回到 system 時以 `unspecified` 解除。

Store 將讀取、寫入、重設序列化；寫入成功才發布新選擇，失敗保留上一個持久值。初讀失敗不允許普通選擇覆蓋尚未讀到的設定，須重試讀取或明確重設。格式只允許 version／language／appearance，不保存帳號或業務資訊。獨立 SQLite／Web adapter 與保存界線見 [儲存說明](../src/storage/README.md)，畫面與限制見 [G5](FEATURES.md#g5-語言與外觀偏好)。

## G6a 收據閱讀

明細進入薄路由 `expenses/[expenseId]/receipts`，依環境／帳號／登入世代／旅行／支出重建 `ReceiptsScreen`。`ReceiptReader` 的清單、預簽名連結與載入狀態僅在本頁；每次開啟重取 URL，驗證 metadata／ledger／到期時間，guard 在 SQLite 等待後、transport refresh 重送前與回應後再次執行。實際 429 保存帳號共用原期限，失敗必須先補保存，本機攔截不延長；沒有新的帳務 UUID 或寫入。

離頁／背景取消未完成請求並清除 URL／清單，回前景重讀；授權拒絕清內容，切帳號或舊請求不能顯示／開啟晚到的連結。圖片到期清除，圖片回呼綁定當次 ticket 物件，即使兩次簽名同字串也不能由舊失敗清掉新圖片。React Native Image 不帶 bearer、要求 reload；PDF／外部圖片只在明確操作後把 URL 交給 Linking，不做本機檔案保存。儲存回應 no-store 與已交出 URL 的撤銷限制見 [G6a 契約](BACKEND_CONTRACT.md#g6a-私人收據閱讀)。

## G6b 附件確認與恢復

ReceiptWriteScreen／ReceiptWriter 先存後送；receiptWrites.ts 使用獨立 travel-budget-receipt-writes.db，每帳號／環境／支出一筆原 UUID、不可改輸入、檔名、取消意圖與終局。SQLite 失敗不送；重試先查詢，PUT 丟回應先 finish／HEAD，未上傳才重取連結。取消先落盤，完成先落盤再清檔；清理失敗保留紀錄。既有 C／D／E schema 不變；HTTP／refresh replay 與原生 PUT 共用存取世代及限速防線。

receiptFiles 用 Expo picker／manipulator／filesystem：圖片最長邊 2400、JPEG quality 0.85，PDF 原檔，1 byte–8 MiB。檔案複製到 App 私有 document 子目錄，SQLite 只存隨機檔名，不存 URL／憑證。清理 picker 副本只限 App cache；未確認離頁刪檔，已確認不因離頁／登出／換帳號丟失，只讓原帳號恢復。無參照且超過 24 小時的本機孤兒於進入管理頁清理。PUT 限前景且有逾時／取消，不提供 OS 背景同步或照片庫寫入。

「我的 → 本機工作 → 待確認附件」可回原操作，即使支出已刪除；列表與點擊依 `catalog.isVisible` 即時隱藏已撤權旅行並阻擋導航，仍須成員資格，撤權不繞過授權。本機待確認檔案不是閱讀快取，不承諾備份排除或卸載後恢復；原生生命週期見 LOCAL_ACCEPTANCE。

## M2 頭像與確認工作

`useAccountAvatar` 於我的／個人資料上層共用 Query，key 包含環境、本人及登入世代，不在每列掛查詢。頭像是公開 URL，沒有 bearer 圖片 header，不擴充登入／refresh／成員身分或私人 Email 契約。`AvatarScreen` 僅 signedIn，按帳號／世代重建；`AvatarWriter` 的每次 HTTP／refresh replay／原生 PUT 重驗登入、前景及連線，晚到回應不跨帳號更新 Query。

`avatarWrites` 使用獨立 `travel-budget-avatar-writes.db`，每個帳號／環境一筆不可變 input、UUID、隨機檔名、單向 cancel 與終局；C／D／E／收據資料不變。確認落盤前零請求，重啟只查詢，手動重試先 finish／HEAD、缺檔才取新 ticket 並 PUT，取消未開始的移除也不先執行移除。終局先保存再刪本機檔案，清理失敗保留紀錄。未確認選圖只留頁面記憶體／App 私有檔案，離頁刪除；換帳號碰到落盤中交接時保留已確認檔案。無參照超過 24 小時的本機孤兒於開啟頭像頁清理，未解決確認檔案不清。

`avatarFiles` 使用既有 Expo picker／manipulator／filesystem，不新增依賴或照片庫寫入；壓縮後檔案保存在 App document 子目錄。Native PUT 為前景、120 秒逾時，含 If-None-Match，412 後仍由後端核對 HEAD。沒有 OS 背景同步，不承諾卸載後恢復、備份排除或登出立即抹除；實際 HEIC／方向、權限、SecureStore／SQLite 與 VoiceOver 留他人驗收。

`AvatarCropper` 在選圖與確認上傳之間提供本機 Modal；調整與完整預覽的全螢幕 Modal 各自放入 SafeAreaProvider，重新量測狀態列／底部安全區，不沿用頁面已消耗的安全區。PanResponder 在容器量測後建立，以來源中心座標／縮放計算拖曳與 pinch，不依固定螢幕寬度。`avatarCrop` 共用邊界與整數裁切矩形，viewport 改變只重新投影；`avatarFiles` 先將來源轉成最多 2048 的 JPEG，使用轉換後實際尺寸，裁切再縮到最多 512。完成僅交回未確認檔案，取消保留上一份選擇；來源／成品以不同 UUID 檔名隔離，原始來源不覆寫，只有確認後的成品進既有 AvatarWriter／SQLite。頁面離開或登入世代改變不接收晚到結果，來源與未交接成品清理；遮罩、手勢、HEIC 實際方向與 VoiceOver 尚需原生驗收。

## M3a 密碼生命週期

`PasswordChanger` 捕捉本人／登入世代，只線上前景送出一次 v2 `/me/password`；SessionManager 的 opt-out 在帳號密碼／Email 寫入禁止 401 refresh／重送，其他 API 語意保留。表單秘密只留 controller 記憶體，每次嘗試與卸載清除；結果不明只能明確轉登入，不建 receipt／SQLite。`endCredentialSession(version, outcome)` 依登入世代清除本機憑證及私人 query，保留草稿、待送資料和附件。登入頁從當次登出狀態接收帳號及結果提示，交由既有路由守衛導向。提示只在記憶體中，不由網址指定。成功與明確再登入允許返回守衛退出，取消未送出輸入不寫 HTTP。

## M3b Email 生命週期

`EmailChanger`／`EmailScreen` 是 signedIn Stack 的線上頁面，以環境／本人／登入世代建立；沒有新根 provider、持久化或私人 Email query。controller 分開 sendUntil／verifyUntil，所有入口檢查前景、連線、世代、busy、未知及期限，不靠按鈕控制限流；原信箱尚未核准、錯碼或投遞拒絕各有提示，未知鎖寫入，只允許明確本人讀取，沒有重播。嘗試後清碼，卸載清碼／新信箱／私人 profile；晚到結果不更新其他帳號。個人資料使用 focus 重讀，原 editor 保留未保存名稱，避免返回顯示舊信箱。後端及重啟語意見 [M3b 契約](BACKEND_CONTRACT.md#m3b-本人變更-email)。

## 顯示幣別

「我的」只在登入後提供 [顯示幣別](../../../docs/design/BASE_CURRENCY_CREATION.md#個人顯示幣別)。表單依環境、帳號與登入世代重建。CurrencyPreferenceEditor 透過 SessionManager.requestAs 讀寫[本人偏好](BACKEND_CONTRACT.md#本人顯示幣別)，每次送出前檢查連線與 App 前景狀態。選擇後立即儲存，期間避免重複送出。結果不明先重讀，切換帳號後忽略舊回應。只留表單記憶體，不存入裝置偏好、SQLite 或離線佇列。

建立旅行的[顯示幣別捷徑](../../../docs/design/BASE_CURRENCY_CREATION.md#建立與搜尋)以獨立查詢讀取，限本次登入與表單生命週期，不阻擋手選或建立。只有按下捷徑才會改動帳本幣別欄位。

## M4a 通知偏好

`NotificationEditor` 用 SessionManager.requestAs、登入世代與發送前 online／AppState guard 讀寫本人 v2 偏好；NotificationsScreen 依環境／帳號／登入世代重建表單。設定只留記憶體，不使用裝置 PreferencesStore、私人 Query cache、憑證或支出 outbox。控制器序列化讀寫及雙擊，部分更新只送改動欄位；未知結果禁止再送，成功重讀接受目前設定且不等同原操作 receipt。取消／登出不刪其他已確認工作。兩端 writer 及舊資料預設見 [M4a 契約](BACKEND_CONTRACT.md#m4a-本人通知偏好)。

## M4b 好友

`FriendsManager` 透過 SessionManager.requestAs、登入世代及 online／前景 guard 讀寫 v2 關係；FriendsScreen 依環境／帳號／世代／來源重建。私人清單只留頁面記憶體，不進 Query、SQLite、憑證或帳務 journal。未知寫入不重送，成功重讀只承認目前狀態；成功寫入後列表刷新失敗單獨標示且阻止重送。

旅行成員頁只對其他真人提供入口；讀取及送出前各重讀名冊，捕捉 catalog 撤權世代，發送前及回應後重核可見性。撤權後不顯示邀請來源名冊／姓名，已有本人好友關係仍按好友契約可讀。來源只是原生入口，後端沿用 Web 已知目標 ID 的規則；好友沒有旅行權限。狀態機與欄位見 [M4b 契約](BACKEND_CONTRACT.md#m4b-好友)。

## 旅行地圖

登入後的 `/map` 使用[成員地圖契約](BACKEND_CONTRACT.md#旅行地圖)與 `@travel-budget/companion` 的圖資、投影、地點分組、年度和明信片。使用 `react-native-svg` 繪製，地區譯名隨 App 提供，更新 Node 的 ICU 資料後可在 `apps/mobile` 執行 `node scripts/generate-map-labels.mjs` 重新產生。明信片只在使用者選擇分享後寫入暫存 PNG。Android 選取接收程式後保留五分鐘再嘗試移除，避免對方讀取時檔案已失效。

## T1 旅行列表資料

T2 首頁與 T3a 候選使用 `tripListQuery`／`useTripList`，候選透過 `useTripCandidates` 指定 unarchived／quick-add；原無參數 useTrips 已移除。key 延續 trips 前綴並增加 archive／sort，環境、帳號、本地日期及 v2 仍隔離；requestAs 保護原帳號、signal 取消請求，不落盤。缺全量 metadata 或模式／日期不符拒絕讀取，不能以第一頁猜計數／唯一性。後端仍全量讀取並批次驗證／摘要，Web 列表與 quick-add 共用排序 helper；詳細規則見 [T1 契約](BACKEND_CONTRACT.md#t1-旅行列表篩選與排序)。

## T2 列表與共用封存

[我的旅行](../../../docs/design/MY_TRIPS.md)使用固定品牌列與單一 FlatList。時鐘獨立更新，旅券只讀一趟。更多面板依最新列表項目更新，目標消失時關閉，送出中的封存保留至結果確認。使用者選擇複製才由 `requestInvitation` 讀取，寫入剪貼簿前再次檢查畫面、登入、前景與旅行權限世代。邀請資料不進查詢快取或本機草稿。

TripsScreen 採 T1 的 unarchived／archived + list；tripListRows 僅分組／去重及計數遮罩，不重算排序或帳務。記憶體分頁與更多視窗綁定環境／帳號／登入世代；列表名冊及 catalog 原機制不變，hasDenied 只查目前 scope 的既有 deny，不修改／解除權限。

PersonalArchive 的頁內 ArchiveFlow 共用 fresh settings／archiveRevision、確認 UI、原 E engine.confirm 及恢復路由。設定與列表不各自寫 HTTP；未確認 context 只在記憶體，確認後由原 SQLite 保存 UUID。run 同步防雙擊，beforeSend 檢查登入世代、前景、連線、access capture、可見性和共用限速；卸載／晚到回應不更新新帳號。衝突要求重新讀取並明確確認，未知鎖定轉原操作；已提交與資料刷新失敗分開。

tripListCache 在取消讀取後只保留第一頁，保留存取拒絕、其他環境／帳號；成功寫入的 refreshTripData 沿 trips 前綴失效全部模式，managementRefresh 同時失效 settings。首頁回前景／重連與下拉也重設；不增加全頁背景抓取、SQLite 欄位或新 provider。完整行為與限制見 [FEATURES](FEATURES.md#t2-旅行首頁與個人封存)。

## T3a 候選與最小本機狀態

SelectTripScreen 保留 FlatList／明確 replace 與取消歷史；tripCandidates 只對後端順序去重／遮罩，TripCandidateRow 用共用日期函式，完整名稱／階段不截斷且含無障礙標籤，不呈現財務摘要。線上登入才啟用候選查詢；離線／local 身分只讀本機。點擊重核目前登入世代、帳號、連線與 catalog access generation，T3b 自動導航條件見下方，沒有自動帳務提交。已封存首頁連結由首頁 focus 消耗參數，已掛載首頁也能切頁。

schema 11 在 draft_trip 新增 nullable archived：null 為舊／未知，升級不重寫任何 frozen input、UUID、deny、pending 或 429。catalog 僅接成功且已驗證的讀取、直接 settings／landing 或終局 receipt；拒絕清空此狀態，metadata／名稱永不解除 deny。封存 receipt 與狀態在 mutations.complete 同交易，完成前排空舊 catalog 寫入並使早先讀取失效；成功 callback 只通知重讀。catalog 分開保存 archive read 世代、拒絕世代及載入更多時保留的頁面，載入後頁不重播舊頁狀態，完整重讀即使結構共用相同頁面仍更新；晚到的舊資料不能覆蓋已確認封存。離線不存日期或推算旅行階段，三組仍可明確進原草稿；帳號／環境／旅行隔離與原恢復鏈不變。

## T3b 選擇、偏好與草稿切換

SelectTripScreen 按環境／帳號／登入世代重掛，候選每次進入重新讀取，只有掛載後的新鮮完整 metadata、前景線上與 catalog 可見性才採 directTripId。已驗證旅行內入口直接進原表單，options 仍須 fresh 成功；失權只在沒有未結案寫入且 options 驗證已結束時退回 manual 候選；fresh options 成功但 catalog 尚在保存不提前跳轉，保留原權限恢復流程。manual=1 只關閉自動選擇，selection 標記只區分是否記偏好，不授予權限或修改帳務。全域入口維持 replace 與原取消歷史；切換只帶原旅行 ID／本機模式供取消返回，不搬動表單內容、不更新偏好，同一次開啟同步防重複。

上次使用保存於獨立本機 preferences DB（由 `preferenceDatabase.ts` 單例開啟並啟用 `WAL`／`busy_timeout = 5000`，與裝置偏好共用同一連線及 `databaseTask` 佇列）的 last_expense_trip 表，只有 environment／account_id／trip_id，不改 schema 11 或既有請求／草稿。SQL 排隊後重核世代與 access，讀取晚到、卸載／換帳號不套用；格式損壞／儲存失敗略過偏好。候選 query key 加入偏好 ID，HTTP preferred_trip_id 與 metadata echo 相符才使用。後端復用 rankQuickAddTrips 在全授權列表內排序後分頁；沒有逐卡查詢或本機複製日期排序算法。

切換由既有 DraftEditor.flush 保存原旅行的輸入、ID／revision；保存後再次核對帳號、世代、撤權與最新 revision，再 replace 到明確候選。對話框取消不導航，保存／版本失敗不離開；表單保存期間沿原 busy 鎖定輸入及送出，並不呼叫 preview／POST 或產生另一支出 UUID。待確認操作不因上下文失權而被跳過，C／D／E 的結果查詢與共用限速維持原流程。
