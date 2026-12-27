# Changelog

只記錄變更要點；版本以各應用的 `package.json` 為準，提交紀錄見 Git。

## Unreleased

### 2026-12-27 Web 地圖與切頁等待提示

- 地圖按實際資料顯示載入步驟。連續等待 5 秒即可在線上手動重新載入，不因進入下一步重算。
- 返回「我的旅行」立即顯示旅行卡骨架。切換分頁時以底色和進度線提示，縮短行程骨架以減少空白旅程載入後的版面收縮。

### 2026-12-27 Web 行程、統計與地圖載入體驗

- 行程與跨旅行統計首次開啟即顯示對應骨架。統計背景更新保留摘要，行程分頁等待提示移到文字下方，避免放大字級時重疊。
- 旅行卡預留外幣估算和待收付的位置。支出快篩改用兩側按鈕取代整列遮罩，保留滑動與鍵盤操作。
- 旅行地圖同步載入程式與資料，顯示目前步驟，線上等候 10 秒可手動重新載入。離線時僅在缺少快取時補充說明。

### 2026-12-27 Web 旅行載入與記帳體驗

- 首次開啟支出時立即顯示篩選列與明細骨架，背景更新保留原列表。旅行頁首預留操作和分頁位置，減少摘要載入時的位移。
- 旅行卡片預留分攤與待收付兩列，窄螢幕把快捷按鈕移到金額下方。通知提示避開螢幕安全區，一般關閉時原地淡出。
- 確認成員資格後優先讀取分帳名冊，資料未齊可先輸入，核對完成才能送出。新增支出時，本機儲存並更新明細和本人分攤後才關閉表單。

### 2026-12-27 Web 登入與 MCP 併發重試

- 修正 WebKit 登入、註冊和登出時提早換頁造成的 `Load failed`。Web 使用同源 `POST /session`，登出即隱藏私人畫面，登入後保留離線重開所需的完整頁面。
- 修正反向代理預設連接埠的同源判斷。註冊後若密碼已重設或 Cookie 寫入失敗，保留帳號並提示重新登入。保留邀請與 OAuth 回跳，補測 WebKit 跨帳號離線隔離。
- 修正 MCP 併發重送誤報版本衝突或限流的問題。取回已存結果前重新驗權並比對內容與寫入模式，撤銷授權後不再交付新簽發的附件上傳網址。

### 2026-12-27 套件安全修補與相容性

- 更新 Node.js 24、pnpm、Web 框架、圖片處理與測試工具。Web、Mobile 和 Contracts 統一 Zod 並保留分鐘格式的時間戳。
- MongoDB 交易重試共用期限，提交另設時限。修正舊版 MCP 的退團與降權檢查、支出重送授權及無效邀請紀錄的帳本隔離。
- 修補 Expo 指紋與 SVG 的 11 筆公告。遮蔽 Vercel 監測與來源標頭的敏感路徑，PWA 排除監測腳本、清理登入轉址與前一帳號的頁面快取。

### 2026-12-26 Web 手機瀏覽器體驗

- 依 [Muse 複測](../apps/web/docs/archive/history/UX_IMPROVEMENTS.md#muse-窄版評估與驗收)統一旅行卡高度，改名後同步更新標題與列表。切頁保留內容，結算首次載入有骨架，手機可將旅行按鈕移到底部。
- 預載分帳名冊，記帳後更新列表與分攤，連續新增不再誤報金額更新失敗。改善預算上限、同名旅伴與分帳差額提示，修正一分支出可全填零的問題。
- 合併離線與重試提示，改善深色與停用狀態、失效連結、日期和跨日確認。縮短清單建立流程，長筆記與支出說明可展開，精簡單人分析與結算。

### 2026-12-25 Web 與 Mobile 票券夾

- [P31 鐵路、景點與餐廳](design/ITINERARY_PRESENTATION.md#p31-鐵路景點與餐廳)支援分類卡片、手填訂單、Muse 公開資料審核與離線出示。舊版 App 可繼續讀取代碼與附件。
- [P32 航班追蹤與提醒評估](design/ITINERARY_PRESENTATION.md#p32-航班追蹤與提醒評估)核對出發時間與時區限制。仍採按需查詢，未啟用背景追蹤或異動推播。
- Mobile 依 Expo 相容性檢查更新同一 SDK 的六項修補版依賴。

### 2026-12-20 Web 與 Mobile 分類票券

- [票券夾](design/ITINERARY_PRESENTATION.md#p29-分類票券與-p30-資料補充)依機票、飯店和租車顯示時間與地點。圖片及 PDF 收進出示入口，明細可隨票券加密離線保存。
- 管理員可在 Web 填寫明細，或請 [Muse 查詢公開資料](../apps/web/docs/plans/EXTERNAL_AI.md#p30-票券資料補充)後逐欄確認。航班狀態以查詢時間為準，沒有背景追蹤。

### 2026-12-19 Web 助理票券與確認碼

- [Muse 行程工具](../apps/web/docs/plans/EXTERNAL_AI.md#p28-行程票券與訂位確認碼)可另行授權填寫確認碼、查看票券清單及核對上傳回執。既有連線不會自動取得新權限，助理讀不到確認碼原文或票券檔案。
- 可在 Web 比對新舊票券，確認後一次移除或更換指定票券。一般上傳仍採追加，既有備註與票券不自動更動。
- Muse 六項驗收通過。本機另確認原樣重送可取回相同回執，不會重複掛票或建立第二份換票草稿。

### 2026-12-19 Web 旅行匯出

- [行程 PDF](design/ITINERARY_PRESENTATION.md#web-行程匯出)改用時間欄、活動圖示與每日書籤，換頁時重複當日標題。PDF、CSV、Markdown 和 JSON 都可選日期，活動備註與訂位確認碼預設不匯出。
- 支出依篩選結果匯出，CSV 和 Markdown 標示分攤日及關聯活動。結算分列轉帳建議與已登記轉帳，匯出檔不含票券或收據附件。

### 2026-12-18 旅行內的 AI 草稿

- Web 在「每日行程」顯示本人這趟旅行的[待審 AI 草稿](../apps/web/docs/plans/EXTERNAL_AI.md#待審草稿與到期時間)，可直接審核，返回旅行時更新資料。
- 行程、助理設定與審核頁依裝置時區顯示到期時間。草稿到期後從行程提示移除，連結不存入離線快取。

### 2026-12-18 旅行地圖

- Web 和 App 的[旅行地圖](design/TRAVEL_MAP.md)採用本地 Natural Earth 底圖，分開足跡與計畫。從地點可回看歷次旅行，同名地區只標一次。
- Web 保留航線、相片和選用的街道詳圖。新分享連結可預覽、限定年份和獨立撤銷，只顯示概略位置，PWA 不用離線快取。
- App 透過[成員地圖 API](../apps/web/docs/MOBILE_API.md#旅行地圖)讀取仍參與的旅行。Web 和 App 都能逐年播放或匯出年度明信片，不會自動公開。

### 2026-12-18 我的旅行跨端對齊

- App [我的旅行](design/MY_TRIPS.md#共同資訊與操作)對齊手機 Web 的品牌列、旅券、旅行卡和空白頁。卡片開行程，「更多」可開旅行摘要、複製邀請及封存。
- App 底部新增本機記帳與個人統計，旅中分攤與每日可用分別開支出、預算。修正 Android 的星期與成員數、Web 旅後金額換行。
- 以隔離資料完成 Chrome、iOS 及 Android 模擬器的[一般操作驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#t2-旅行首頁與封存交接)。真機與獨立使用者測試待驗。

### 2026-12-18 Mobile 開發環境

- App 升級至 Expo SDK 58 並調整分頁導覽，支援同版 Expo Go。Web 與 App 各自使用相容的 React 型別。

### 2026-12-18 Web 與 Muse 的行程及帳務

- Muse 可選擇讀取每人分攤，區分行程日分配與整筆支出，記帳工具沿用 Web 的七類與 29 個捷徑。[工具契約](../apps/web/docs/plans/EXTERNAL_AI.md#工具契約)
- Muse 可在同團行程與支出權限內查詢、連結或解除活動，活動連結和跨日分攤各自獨立。行程支援交通預留、跨日出發提示、審核與復原。
- Muse 可依當地時間查詢下一站、今日分攤、每日可用預算與旅後回顧。沿用 48 項工具與原授權，新增欄位待 Muse 實測。

### 2026-12-18 旅途操作

- Web 與 App 同步調升主版本，支援[免註冊試玩](design/README.md#免註冊體驗)。[下一站旅券](design/MY_TRIPS.md#下一站旅券)依旅行日期顯示倒數、下一站、活動記帳、今日分攤與旅後入口。[一日時間軸](design/ITINERARY_PRESENTATION.md#一日時間軸與交通時間)依自填交通時間提示出發與緩衝。
- [票券夾](design/ITINERARY_PRESENTATION.md#票券夾)可出示訂位碼、圖片與 PDF，選用七天加密保存。Web 離線提示不再遮住導覽，離線時無法即時撤權。自建 App 支援原生 PDF、[提前通知、桌面小工具與 iOS 即時動態](design/README.md#裝置今日提醒)。
- [旅途記帳](design/README.md#旅途記帳)支援四則運算、釘選常用項目與記帳後的個人預算試算。[旅程回顧](design/MY_TRIPS.md#旅程回顧)分開呈現分攤與待收付，修正 Web 從行程進結算時缺少還款版本的問題。

### 2026-12-18 旅行記帳與個人報表

- Web 與 App 採用墨綠旅券圖示。快速記帳新增 23 個旅行項目，共 29 個可編輯捷徑，沿用原七類及分帳設定。
- App 新增個人統計，與 Web 共用日均、去年同期和項目明細。修正跨日、匯率缺漏與早期分攤漏計，權限變動時捨棄過期結果。
- 兩端顯示每日可用預算、用量提醒與期末推估，外幣估算不影響結算。修正大字級操作並補上跨帳號驗收。

### 2026-12-17 個人顯示幣別

- Web 與 Mobile「我的」共用顯示幣別設定。後端新增共用歷史匯率，保留舊帳本與分攤。部署前需執行 Web `migrate:up` 建立報價索引。
- Web [個人統計與年度回顧](design/BASE_CURRENCY_CREATION.md#個人顯示幣別)按顯示幣別合計跨旅行分攤，保留原帳本明細並標示待換算金額。修正小額占比、離線重載、大字版面與圖卡匯出。
- Web 與 Mobile [旅行卡片](design/MY_TRIPS.md#本人分攤估算)補上個人分攤估算，待收付沿用帳本幣別。新旅行可一鍵選用顯示幣別。

### 2026-12-17 開發規則整併

- 根目錄與 Web 統一使用 `AGENTS.md`，保留各平台補充規則，並同步更新文件連結、格式檢查與 CI。

### 2026-12-17 Web 與 Mobile 跨平台操作

- 修正 App 英文記帳後的錯誤、活動定位、大字級金額換行及編輯支出與還款預覽的返回文字。新增[跨平台驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#p5-跨平台流程)共用旅行與原生測試。
- Web 修正窄版與大字級遮擋，按 Esc 關閉記帳會回到原按鈕。斷線再連線保留輸入，結算重試會重新核對成員資格。
- 瀏覽器與 iOS、Android 模擬器已驗同一趟旅行。真機與實際讀屏朗讀仍待驗證。

### 2026-12-17 Web 與 Mobile 通知中心

- App 新增[通知中心](design/README.md#通知中心)與未讀數，可開啟單則或一次標為已讀，狀態與 Web 同步。原生推播未納入。
- 兩端重新核對旅行成員資格，失去權限時隱藏內容並阻止跳轉。全部已讀會保留清單載入後抵達的通知。

### 2026-12-17 Mobile 隔離測試環境

- [本機驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#保留環境供裝置操作)使用 `EXPO_NO_DOTENV=1` 時，Metro 也會排除本機環境檔，避免測試 API 被已存網址覆蓋。

### 2026-12-17 Web 與 Mobile 今日旅行模式

- [今日旅行](design/README.md#今日旅行模式)整合當日行程、下一個活動、全團花費、本人預算餘額與記帳入口，依當地日期更新。
- 可查看即將使用的訂位與票券。App 顯示代號並提示前往網頁版檢視附件，不傳送檔案位置。
- 修正 App 午夜換日時，行程已更新、花費卻仍顯示前一天的短暫落差。

### 2026-12-17 Web 與 Mobile 行程和支出雙向關聯

- 支出可[連回活動](design/README.md#從活動記帳)，支援指定、更換與解除關聯，保留原始帳務與行程日分攤。
- 日卡顯示當日合計，活動分列全團花費與本人分攤。隔離資料庫已驗並行修改、重送、跨旅行與撤權情境。
- App 依後端支援的功能說明可編輯欄位，儲存後顯示活動關聯的變更。

### 2026-12-17：Web 與 Mobile 開發路線

- 整理[五項產品改善建議](../apps/mobile/docs/ROADMAP.md#產品改善)，標示快速記帳驗收進度，列出行程與支出雙向關聯的交付順序及驗收條件。

### 2026-12-17：Web 與 Mobile 快速記帳

- [常用支出捷徑](design/README.md#快速記帳)一鍵帶入名稱與分類，支援同一旅行連續新增。Web 顯示前筆暫存資訊，App 可直接預覽均分並確認。
- 改善草稿續填與重複送出防護。瀏覽器與隔離資料庫已驗證，原生鍵盤及真機操作待驗。

### 2026-12-17：Web 與 Mobile 從行程活動記帳

- 活動列可[預填支出、查看全團合計與明細](design/README.md#從活動記帳)，保留既有草稿與歷史帳務。修正 Web 快速連續新增時預填資料被清除的問題。
- 刪除活動會同步解除關聯，保留支出與分帳。跨端資料庫測試通過，原生裝置操作待驗。

### 2026-12-16：Web Muse 自動續期

- Muse 每次成功換發 Refresh Token（含背景續期）都會重新起算 90 天，設定頁顯示目前到期時間。
- 已開啟自動續期的舊連線在原期限內成功換發後自動適用。短期連線仍為 15 分鐘。

### 2026-12-16：整理 Web MCP 與跨端驗收文件

- 統一 Muse 連接教學，將實測結果、隔離測試與待驗項目集中到 [MCP 驗收清單](../apps/web/docs/plans/EXTERNAL_AI.md#p22-統一驗收)。
- 更新 [AI 匯入轉換指南](../apps/web/docs/AI.md)與 Mobile 路線，修復舊版行程匯入驗收紀錄的連結。

### 2026-12-16：Web 簡化 Meta Muse 連接與授權（P24）

- [連接教學](../apps/web/docs/plans/EXTERNAL_AI.md#功能權限快速設定)可一鍵複製含網址和日期時間命名建議的請求，貼到 Muse 對話並點選連接卡片。
- 新連線涵蓋所有現在與未來的旅行，預設只分享基本資料。「全部授權」可全選再逐項取消，更新原連線與自動續期分開確認。
- Muse 實測工具清單從審核 24 項升至 48 項，再降至唯讀 9 項，等待升級時首次查詢正常。Web 換發成功後標示原連線，顯示當地時間，撤銷前可核對建立和最後使用時間。

### 2026-12-16：Web 移除內建 AI 匯入（P23）

- 依 [P23 退場說明](../apps/web/docs/plans/EXTERNAL_AI.md#web-內建-ai-匯入退場計畫)移除 Web 內建 AI 行程匯入、自然語言記帳、收據掃描、每日額度卡、`/api/ai/*`、`src/lib/ai/*`、`AiImportUsage` 與 `@ai-sdk/gateway`、`@ai-sdk/openai`、`ai` 依賴及 `AI_*` 環境變數。
- 於「設定 → 已連接的 AI 助理」新增外部 MCP 轉換說明與端點指引，並在新增支出表單「更多設定」恢復手動收據上傳；既有歷史資料（`itinerary_imported` 動態紀錄、`appliedImportKeys`）與 48 項 MCP 工具、草稿審核及直接寫入維持不變。
- 修正 MCP 重送舊行程草稿或直接寫入時因欄位順序不同而遭拒的問題。[隔離資料庫補跑 697 項](../apps/web/docs/plans/EXTERNAL_AI.md#隔離資料庫驗收)全部通過。Muse 三種匯入流程與跨端實機驗收仍待完成。

### 2026-12-16：Web Muse 自動取得 Client ID

- 新增 [Muse 動態註冊](../apps/web/docs/plans/EXTERNAL_AI.md#助理自動取得-client-id)，支援自動取得公開編號 `muse`。限原有兩個回呼，保留手填與既有連線，不需新增環境變數。
- [Muse 正式站驗收](../apps/web/docs/plans/EXTERNAL_AI.md#2026-12-16-驗證結果)通過。留空 Client ID 與 Client Secret 即可完成授權，唯讀查詢和閒置約 18 分鐘後的自動續期均成功。

### 2026-12-16：Web Muse 授權頁改版

- [授權頁](../apps/web/docs/plans/EXTERNAL_AI.md#功能權限快速設定)可搜尋旅行，批次套用只讀取、先審核或全部授權。直接寫入等操作須逐項確認，編輯時顯示受影響的待審草稿數。
- 同名連線可依短識別碼辨識。撤銷前先確認，成功後自動更新清單，失敗時可重試。已補自動測試，人工驗收暫緩。

### 2026-12-16：Web MCP P22 驗收

- [Muse 實測](../apps/web/docs/plans/EXTERNAL_AI.md#2026-12-16-驗證結果)通過約 11.5 小時隔夜續期、隨手記逐級降權及 PDF 票券上傳、直接寫入與草稿建立。三項人工驗收暫緩。
- 新增降權後連續換發權杖的自動測試，確認隨手記權限未恢復。Muse 在禁止狀態下的續期仍缺實機結果。
- 修正清單及隨手記重複確認或直接寫入重送時誤報衝突。新增 15 項[隔離資料庫測試](../apps/web/docs/plans/EXTERNAL_AI.md#隔離資料庫驗收)，涵蓋批次重試、雙成員權限、回滾、復原及 Web 與 Mobile v2 讀取一致性。

### 2026-12-15：Web MCP 用戶端與續期

- [Web MCP 僅支援 Meta Muse](../apps/web/docs/plans/EXTERNAL_AI.md#p211-oauth-用戶端設定)，保留原本兩個回呼。移除其他助理登記及 Gemini 專用設定，舊用戶端無法存取或續期。
- 移除 ChatGPT 專用附件匯入，完整工具清單調整為 48 項，保留 Muse 簽名上傳。
- 新增續期分段耗時與執行區域，縮小限流和輪替寫入後回傳的資料，並行簽發兩種權杖。保留重放撤銷規則，暖機後延遲待部署量測。

### 2026-12-15：Web MCP 連線與工具診斷

- 新增 [OAuth 續期、撤銷與工具拒絕原因](../apps/web/docs/plans/EXTERNAL_AI.md#oauth-與工具呼叫診斷)，可依連線追蹤權杖版本、批次失敗與耗時，維持原有授權規則。
- 模擬三條 Muse 連線跨 84 分鐘續期與舊憑證重用，驗證撤銷隔離與日誌隱私。

### 2026-12-15：Web MCP P22 驗收

- [P22 Muse 實測](../apps/web/docs/plans/EXTERNAL_AI.md#2026-12-15-驗證結果)累計通過全部 48 項工具，涵蓋批次寫入與收據上傳。已確認全部撤銷後原連線回 401。
- p22e 三次閒置續期成功，最長約 5 小時。後續結果見 [12/16 驗收](../apps/web/docs/plans/EXTERNAL_AI.md#2026-12-16-驗證結果)。

### 2026-12-15：Web MCP 連線設定待辦

- 新增[助理自動取得 Client ID](../apps/web/docs/plans/EXTERNAL_AI.md#助理自動取得-client-id)待辦，列出 Muse 免手填、授權驗收及舊連線相容條件。
- 擴充 [Web 授權頁規劃](../apps/web/docs/plans/EXTERNAL_AI.md#功能權限快速設定)，涵蓋撤銷確認與清單更新、多趟共用權限方案及逐項微調，尚未變更正式頁面。

### 2026-12-15：Web OAuth 用戶端設定遷移（P21.1）

- Web 預設從 [clients.ts](../apps/web/src/lib/mcp/oauth/clients.ts) 載入預先登記的公開助理，沿用 `APP_URL`，不需額外開關或 JSON 清單。無效設定或機密用戶端缺少有效雜湊時，MCP 入口回 `503`。
- 補測 OAuth 探索與 Muse 兩組回呼的授權、續期及撤銷。實機驗收見 P22。

### 2026-12-15：MCP 功能與權限盤點

- 逐項盤點 Web、49 項 MCP 工具、32 項可選權限、OAuth 同意頁與四語系文案，於 [EXTERNAL_AI.md](../apps/web/docs/plans/EXTERNAL_AI.md#p21-功能與權限盤點) 補齊保留在 Web 的功能清單與完整工具契約。
- Web 回歸測試逐項核對工具名稱與註記，驗證一般成員角色、既有勾選、舊連線不擴權、重新授權、部分降權後的草稿存取與撤銷。跨助理實機與隔離資料庫驗收留待 P22。

### 2026-12-15：MCP 旅行清單與隨手記

- Web 新增分開授權的 [旅行清單與隨手記 MCP 工具](../apps/web/docs/plans/EXTERNAL_AI.md#p20-旅行清單與隨手記)（`checklists:read/draft/write`、`notes:read/draft/write`）及 Web 審核頁與操作紀錄篩選。
- 清單與隨手記支援分頁讀取，隨手記照片不回傳且原樣保留。打包只勾選本人，待辦與購物保留原完成者，改派給同名旅伴時顯示 ID 尾碼。
- 新增草稿索引遷移 `20261215010000-mcp-checklist-note-drafts.js`，跨助理實機與遷移驗收留待 P22。

### 2026-12-15：MCP 支出關聯行程日

- Web MCP 支出查詢（`list_expenses` 含 `itineraryDayId` 篩選、`get_expense`）、單筆與批次新增及修改（`basic`／`split`）支援[關聯、改選與解除行程日](../apps/web/docs/plans/EXTERNAL_AI.md#p19-支出關聯行程日)，省略保留原關聯、空陣列解除，並於提案前與寫入交易內拒絕跨旅行或已刪除日期。
- Web 草稿審核鎖定提案中的行程日，並依實際順序顯示。調換順序會影響每日尾差分配，可從操作紀錄復原。多日關聯不重複計入總額，也不改變分帳。實機驗收留待 P22。

### 2026-12-15：MCP 行程與支出修改復原

- 本人可從 Web [操作紀錄](../apps/web/docs/plans/EXTERNAL_AI.md#p18-擴充復原)復原行程時間、同日文字與既有支出修改，包含付款人、匯率及分帳。備註與地圖座標不在明細中顯示。
- 復原前重查授權、角色、資料版本和原始分攤。拒絕衝突或資料不完整的復原，並避免重複套用。跨助理與隔離資料庫驗收留待 P22。

### 2026-12-14：MCP 批次支出與多日行程

- Web 支援[一次新增最多 10 筆分帳支出或追加 10 天行程](../apps/web/docs/plans/EXTERNAL_AI.md#p17-批次支出與多日行程)，沿用現有草稿、直接寫入與附件授權。
- 每筆都有獨立結果和重試識別碼，部分失敗可單獨重送。跨助理與隔離資料庫驗收留待 P22。

### 2026-12-14：MCP 後續開發與跨電腦交接

- 整理 [P17–P23 開發順序](../apps/web/docs/plans/EXTERNAL_AI.md#目前待辦清單)、接手步驟與完成條件。先做批次分帳支出，功能完成後統一驗收，再安排 Web 內建 AI 匯入退場。

### 2026-12-14：MCP 匯入 ChatGPT 對話附件

- Web 新增 ChatGPT 原生附件匯入（後續已移除），收據照片和行程票券沿用既有附件授權、草稿與直接寫入流程。
- 限制下載來源並驗證檔案，重送沿用同一張票券。ChatGPT／Dot 與 R2 實機驗收留待功能完成後統一進行。

### 2026-12-14：MCP 操作紀錄明細與復原

- Web [助理操作紀錄](../apps/web/docs/plans/EXTERNAL_AI.md#p15-操作紀錄明細與復原)可依連線、旅行和功能篩選，顯示新操作實際套用的變更與復原時間。
- 本人可復原個人預算、虛擬旅伴改名和僅修改旅行名稱或描述的操作。授權、角色或資料版本不符時會擋下復原，並行復原待隔離資料庫驗收。

### 2026-12-14：MCP 收據與行程附件上傳

- Web 新增[收據與附件上傳](../apps/web/docs/plans/EXTERNAL_AI.md#p14-收據與附件上傳)（`expenses:attach`、`itinerary:attach` 獨立授權與 `prepare_attachment_upload` 簽名 `PUT` 票券），支援新增支出、既有支出補附收據及行程活動票券附件的草稿審核預覽與直接寫入。
- 後端核對檔案大小、型別與檔頭，在同一筆交易建立草稿並保留附件，避免並行重送造成重複引用。僅待審核的附件提供預覽，未使用的檔案由排程回收。
- 新增 `mcpattachmentuploads` 索引遷移與單元／UI 測試；真實助理（Muse Sentinel／Grok Bot）實際對 R2 `PUT` 行為與遷移套用待環境驗收。

### 2026-12-14：MCP 建立旅行與編輯基本資料

- Web 可分別授權[建立旅行與編輯基本資料](../apps/web/docs/plans/EXTERNAL_AI.md#p13-建立旅行與編輯基本資料)，支援草稿審核與直接寫入。建立限全旅行連線，編輯限管理員。
- 新增旅行草稿查詢與清理索引。舊連線須重新授權，並行交易與真實助理仍待驗收。
- [MCP 待辦清單](../apps/web/docs/plans/EXTERNAL_AI.md#目前待辦清單)彙整上線前檢查、跨助理驗收與後續開發候選項目。

### 2026-12-14：MCP 連線權限調整

- Web 編輯既有全旅行連線時保留已同意的直接寫入勾選。擴大權限須驗證本人密碼，超出原授權時由助理發起 OAuth 確認。
- 降權立即生效。等待重新授權期間可以取消，取消或逾時均不會恢復已移除的權限。

### 2026-12-13：MCP 支出修改、分帳調整與刪除

- Web 新增[支出修改、分帳調整與刪除](../apps/web/docs/plans/EXTERNAL_AI.md#p11-支出修改分帳調整與刪除)，支援草稿與直接寫入。修改和刪除需分別授權，舊連線維持原權限。
- 審核頁顯示原始支出與分攤，刪除須勾選確認。補上降權、外幣分攤、版本衝突及重送測試。

### 2026-12-13：MCP 行程批次編輯與刪除

- Web 新增[整批草稿與直接編輯](../apps/web/docs/plans/EXTERNAL_AI.md#p10-行程批次編輯與刪除)，支援活動與每日標題、跨日移動、同時刻及未排時間活動排序。任一日期版本衝突時整批取消。
- 進階編輯與刪除須由管理員另行授權。跨日移動保留票券，刪除不影響帳務。新增權限、重送與批次審核測試。

### 2026-12-13：外部 AI 助理直接寫入與操作紀錄

- Web 可逐項授權 MCP 助理[直接寫入](../apps/web/docs/plans/EXTERNAL_AI.md#p9-直接寫入與操作紀錄)行程、個人預算、支出分帳、還款與虛擬成員。舊連線不會自動擴權。
- Web 設定顯示最近 20 筆已處理操作，區分直接寫入與人工審核。同一請求重送可查回原結果。
- 記錄 Web 內建 AI 匯入的[退場計畫](../apps/web/docs/plans/EXTERNAL_AI.md#web-內建-ai-匯入退場計畫)，目前入口仍保留。

### 2026-12-13：外部 AI 助理全旅行授權

- Web 新增[全旅行授權與權限管理](../apps/web/docs/plans/EXTERNAL_AI.md#p8-全旅行授權與權限管理)，支援每個連線套用一組功能權限到目前和未來的旅行。既有連線須由本人確認才會切換。
- 在原 OAuth 同意範圍內可調整讀取和草稿權限，下次請求生效。新增退團、管理員降權、並行修改和草稿審核測試。

### 2026-12-13：外部 AI 助理虛擬成員草稿

- Web 管理員可逐趟授權助理[提議新增虛擬成員或改名](../apps/web/docs/plans/EXTERNAL_AI.md#p7-虛擬成員新增與改名)。本人可在 Web 編輯名稱、確認或捨棄。既有連線須重新授權。
- 確認時沿用成員交易，改名保留成員 ID 與分帳紀錄。新增草稿索引及授權、重送和衝突測試，隔離資料庫與真實助理仍待驗收。

### 2026-12-13：外部 AI 助理分帳與還款

- Web 新增逐趟授權的[成員、支出及結算查詢](../apps/web/docs/plans/EXTERNAL_AI.md#p6-支出分帳與還款)，既有連線須重新同意才有新權限。旅行清單提供本人角色，工具錯誤附說明。
- 支出草稿支援外幣及四種分攤。還款草稿只登記已付款項。授權本人在 Web 編輯、確認或捨棄，沿用既有帳務交易及收據。
- 新增草稿索引、授權與分帳測試。真實資料庫交易和外部助理新工具仍待驗收。

### 2026-12-13：外部 AI 助理行程與個人預算草稿

- Web 新增[行程草稿](../apps/web/docs/plans/EXTERNAL_AI.md#p4-行程草稿)。旅行管理員可逐日編輯、確認新增活動或調整時間，遇到重疊會提示，版本衝突時保留原行程。

- Web 新增逐趟授權的[預算草稿與狀態查詢](../apps/web/docs/plans/EXTERNAL_AI.md#p3-個人預算草稿)，本人可從助理連結或設定頁編輯、確認或捨棄。舊連線維持原權限。
- 確認時重驗授權和預算版本，預算、收據與結果同交易提交。新增隔離及重試測試，真實資料庫與外部助理連線待驗。

### 2026-12-12：外部 AI 助理唯讀 MCP 與 OAuth 旅行授權

- Web 新增[唯讀 MCP 與 OAuth](../apps/web/docs/plans/EXTERNAL_AI.md)，使用者可逐趟授權已登記的助理查詢旅行、行程及本人預算，在設定查看與撤銷連線。
- 加入短效權杖、選用的離線續期、重用偵測、限流、到期索引及授權隔離測試。預設停用。

### 2026-12-09：修復參考匯率載入失敗

- Web 與 Mobile 共用後端略過 Frankfurter 回傳的非支援資產，避免加密資產代碼導致整批匯率失效。新增混合報價與無可用外幣的回歸測試。

### 2026-12-01：P2-B 大型表單／頁面拆分與 Mobile 多語系模組化

- Mobile 多語系與大型表單重構：將 `i18n/messages.ts` 拆分為 `i18n/catalogs/*` 五個領域模組並維持公開匯出與 Node 24 載入相容，抽取共用 `icu.ts` 快取格式化與 `iosKeyboardAccessory` iOS 數字／驗證碼鍵盤輔助列，並將 `NewExpenseScreen` 與 `EditExpenseScreen` 拆分為獨立控制器 Hook 與表單區段模組。
- Web 旅行落地頁拆解：將 `trips/[id]/page.tsx` 的查詢衍生狀態、焦點還原與單日／活動／成就匯入協調抽離至 `useItineraryPageController`，並將九組檢視與確認對話框收斂至 `ItineraryPageDialogs`，保持既有行為不變。

### 2026-12-01：P1-C 共用契約模組化、客戶端邊界防線與遺留死碼清理

- Contracts 領域拆分與跨端金額共用：將 `packages/contracts/src/` 拆分為 8 個領域子模組並維持 `src/index.ts` 匯出與 `openapi.json` 完全相容；抽取兩端共用的 `COMMON_CURRENCY_CODES`、`CURRENCY_SYMBOLS` 與 `formatLedgerAmount`（修正 Web 子分位負數印出 `-NT$0` 的問題），並新增 `packages/contracts` 平台無關邊界與純函式測試納入 `pnpm test:run`。
- Web 邊界保護與死碼移除：於 `apps/web/eslint.config.mjs` 及單元測試加入 `src/components`、`src/hooks` 與 `'use client'` 模組禁止匯入伺服端 SDK／資料庫服務的防線，並清理無呼叫者的舊版 `src/types/api` REST DTO 與已退役 `/api/auth/*`、`/api/trips/*` 路由常數。

### 2026-11-30：P1-B Web 寫入日誌瘦身與 Mobile SQLite／收據可見性修復

- Web 確認寫入日誌：`confirmedWebWrites` 全新 UUID 初次送出省去多餘的 `getLedgerMutation`／`lookupWebActivityDeletion` 預查往返（恢復與重送維持先查收據），載入時僅對 `pending` 紀錄執行完整 Zod 驗證，並對未受旅行保留參照的已結案項目依 7 天期限與 50 筆上限自動修剪。
- Mobile SQLite 與收據撤權隔離：新增 `preferenceDatabase.ts` 統一管理 `travel-budget-preferences.db` 單例連線、啟用 `WAL` 與 `busy_timeout = 5000` 並將 `device_preferences` 與 `last_expense_trip` 納入同一 `databaseTask` 佇列序列化；`PendingReceipts` 補上 `catalog.isVisible` 撤權過濾與導頁守衛。

### 2026-11-30：P1-A 後端查詢減負、Session 快取與唯讀快照收斂

- Web 認證與連線池：`proxy` 先比對需導向路由再查詢使用者 Session，`getSession` 以 `React.cache` 去重同次請求的重複驗證，並為 Mongoose 連線設定 `maxPoolSize: 10` 與 `maxIdleTimeMS: 60_000`。
- Web／Mobile 授權與帳本探針收斂：`requireTripMember` 合併為單次投影查詢，非帳務領域及隨後立即進入快照交易的端點略過重複 `validateLedgerChildren` 掃描，並消除旅行落地頁重複的子集合驗證。
- 唯讀收據與認領快照：`readTripMutation`、`readWebSettingsReceipt` 與虛擬成員認領連結讀取改走唯讀 snapshot 交易，不再於讀取時遞增父旅行 `expenseDeliveryFence`。

### 2026-11-30：P0 安全、索引、契約與工具鏈修復

- Contracts：將 OpenAPI 操作預設改為需 `bearerAuth`（僅 `/v2/auth/*` 顯式匿名），修正活動批次刪除預覽與執行端點誤標為免驗證的規格，並顯式標註收據指令輸入 schema 與補上權限回歸測試。
- Workspace／Web：將 Web 的 TypeScript 移回開發依賴並對齊 `~6.0.3` 與 Prettier `^3.9.9`，把 `scripts/*.test.mjs` 納入 `test:run`，將 `.claude/settings.local.json` 加入忽略清單與取消追蹤，並對齊 Mobile 七項 Expo SDK 57 同版修補套件以通過 CI 相容性檢查。
- Web 安全與配額：為 Web `login` 補上來源與帳號滑動時窗限流、Mobile 登入限流納入可信來源 IP 並支援 `x-vercel-forwarded-for`、登出時清除 Service Worker `'r2-images'` 快取，以及在下載 R2 收據檔案前先檢查並預扣 AI 配額（讀取失敗自動釋放）。
- Web 索引、刪除與排程：補建 `expenses`／`payments` 的 `{ trip, baseCurrency }` 複合索引與 `receiptwrites`、`avatarwrites`、`itinerarymutationrequests` 集合及過期掃描索引遷移，旅程刪除連動清除行程與收據寫入紀錄，並為 `expense-digest` 排程補上 `timingSafeEqual` 與單一異常旅程隔離；同步更新跨端架構與契約文件，尚未執行遠端資料庫遷移或部署。

### 2026-11-20：整併 Web／Mobile 支出維護交易

- 支出修改與刪除共用交易內的請求重播、結果保存及活動紀錄；刪除支出、留言及排程清理未引用附件走同一條路徑。
- 保留兩端的既有 UUID 指紋與版本檢查，新增舊 Web 請求重播及 Web 修改與 Mobile 刪除競爭的回歸案例。

### 2026-11-20：修正 Mobile API 的 OpenAPI 說明

- 帳號與帳務端點分別宣告適用的錯誤回應，保留各操作的分頁、權限與重試說明，並校正支出與還款使用的旅行基準幣別。
- 新增針對發布產物的回歸測試，涵蓋通知偏好、帳號衝突、郵件投遞失敗及支出預覽與列表。

### 2026-11-20：整理 Web／Mobile 產品與開發文件

- 新增 [跨端產品設計](design/README.md)，按使用者任務對照 Web／PWA 與原生 App，串起四份功能專規、平台差異與驗收證據。
- 重整兩端功能與 v2 API 說明，校正旅行卡預算、行程編輯、帳本單位及離線送出條件；舊 Web 設計標明適用範圍。
- 全專案變更摘要移至 `docs/changelog.md`，同步更新文件索引與開發規範。

### 2026-11-20：Web AI 行程匯入

- 修正僅有起降時刻的航班被拆成兩天或預選錯誤日期；預覽依實際旅程日期判斷越界與追加。明確跨日及未提供日期的兩份草稿均已實際匯入、確認並查回。[驗收紀錄](design/ITINERARY_PRESENTATION.md#web-ai-草稿匯入退場前紀錄)

### 2026-11-19：交易測試與開發文件整理

- Web 成員資料庫測試統一本機與 CI 入口，納入同日活動批次刪除、冪等重送與失敗回滾案例。
- 精簡新旅行幣別與 Mobile 路線文件，修正已移除的建立開關說明，集中 CD4、BC3 與 B4 的驗收入口。

### 2026-11-19：跨日活動驗收修正與收尾進度

- Web 改善窄版跨日表單與刪除確認的按鈕順序、焦點及日期；線上重載會重讀行程，修正已刪活動再次出現及行程 PDF 文字重疊。
- App 修正 iOS 動態字級裁字、詳情與選單遮住狀態列，以及寫入查回成功後仍顯示舊錯誤；同步更新 Expo 相容修補版本。
- 完成 Web 四語鍵盤、iPhone 旋轉及 iPad 全寬／分割表單與確認驗收。詳見 [CD4 驗收進度](design/ITINERARY_PRESENTATION.md#cd4-驗收進度)。

### 2026-11-07：跨日活動審查修正

- Web 活動表單遇日期基準刷新須重新確認，避免日期欄與提交結果不一致；保留草稿並維持非法日期阻擋。
- App 延續活動詳情補回純文字地點；兩端延續提示統一同時刻與缺時刻排序，新增 7 項回歸。完整測試、check、Web 建置、Expo 相容性與三平台匯出通過；裝置驗收仍待完成。

### 2026-11-07：行程時間與窄版排版修正

- Web／App 活動列改用實際時間及 `00:20 +1` 日差，未填時間不佔空欄、不顯示假的結束狀態；移除重複日期段落，完整日期保留於詳情／確認與無障礙資訊。
- Web 日卡設定固定於標頭右側，活動「結束於」改用共用選單樣式；單一開始時間按時間點呈現，不改資料／跨日設定或原 UUID。
- 新增 18 項點時間、缺時間、正負日差與選單回歸，完整測試、check／build、Expo 相容性及三平台匯出通過；工程結果及實際畫面待驗見 [共同規格](design/ITINERARY_PRESENTATION.md)。

### 2026-11-06：兩端跨日延續提示

- CD3 共用既有日期卡的正向跨日投影，Web／公開與 App 顯示來源及抵達／結束；未知／負日差不猜測，提示不計數、不加入多選或匯出。
- Web 返回並聚焦原列，App 開啟原活動唯讀詳情且保留返回位置；來源更新／失效、四語 ICU、焦點、帳號與撤權隔離沿原閱讀流程，無新 API／migration／持久化。
- 新增 52 項回歸，工程結果與待驗集中 [共同交接](design/ITINERARY_PRESENTATION.md#cd3-兩端延續提示實作與交接)；獨立審查、實際畫面／裝置與 CD4 待執行，未部署。

### 2026-11-06：App 跨日活動與行程版面

- CD2 對齊水平選日、日卡設定／備註、活動工具列與分隔清單；單筆編輯／刪除集中「⋯」，保留完整原生詳情與獨立多選頁。
- App 日期編輯、閱讀／衝突／批次確認統一起訖摘要；依後端能力開放，舊資料不猜測、新舊 UUID／body 與帳號隔離保持，沒有新 migration 或依賴。
- 新增 47 項回歸，工程檢查結果及限制見 [共同交接](design/ITINERARY_PRESENTATION.md#cd2-app-實作與交接)；獨立審查與 iPhone／iPad 實際驗收待執行，CD3／CD4 未開始，未部署。

### 2026-11-06：Web 跨日活動顯示與編輯

- CD1 表單、成員／公開活動列及批次確認統一起訖日期，支援當日、翌日、較早日期與無日期的 Day N；未知不猜測，保留原 UUID 恢復與權限／票券規則。
- AI 加入來源日期證據與可編輯預覽；CSV 改按原活動列出起訖，Markdown／PDF 同步摘要及未知狀態，不重複活動。
- 新增 27 項回歸，全套測試、check／build、frozen install 與三平台匯出通過；獨立審查、Web／PWA 實際操作及 CD2–CD4 待續，未部署或執行遠端 migration，見 [共同交接](design/ITINERARY_PRESENTATION.md#cd1-web-實作與交接)。

### 2026-11-06：行程跨日共用後端與版面規劃

- 建立 [共用規劃](design/ITINERARY_PRESENTATION.md)，統一 Web／App 版面與跨日語意；CD0 新增有界可空日差、共用日期規則、v2 能力及相容預覽，舊 App／整日更新保留原值，UUID／歷史 receipt 不改寫。
- 新增缺欄補 null 的可重跑 migration 及 60 項兩端／恢復／隔離交易回歸；完整測試、frozen install、check／build、Expo／三平台匯出與本機真 HTTP／DB 通過；Web 讀取快取更新仍保留 outbox，不猜測舊活動日期，未執行遠端 migration。
- CD1–CD4 畫面、延續提示與聯合驗收未開始；既有 BD3 暫緩與裝置待驗保留。工程結果集中於共同設計，獨立審查另行執行。

### 2026-11-06：Web 日卡排版與命名

- 依 [共同設計](design/ITINERARY_BATCH_DELETE.md#日卡排版與命名2026-11-06) 將整天操作改為「本日設定」，新增／選取活動集中工具列；空備註捷徑直接聚焦編輯器，單筆選單顯示活動名稱，四語區分每日行程與活動，整天刪除確認說明關聯影響。
- 日卡與選單支援窄版、大字級與長名稱；取消多選／Esc 回原入口。44 項相關測試、Web 型別／lint／格式及 48 組隔離元件排版通過；後端／恢復協定未變；文件同步完成狀態、移除已修正的溢出待辦，下一步為 App 對齊與真機／閱讀器驗收。

### 2026-11-06：BD1／BD2 行程活動多選刪除

- Web／共用後端：管理員同日最多 15 項、影響確認、版本／日期衝突與失效選取；整批刪除及 UUID 收據同交易，保留日／支出／相片／成就並只清理無引用票券。Web 凍結請求與恢復、資源消失及取消歷史跳轉修正已通過獨立程式審查；實際畫面待驗。
- Mobile：同日整列多選、差異再次確認、失效選取及未提交離開提醒；沿用 TripEntry／SQLite 固定 UUID、同旅行保留與帳號 429，重啟只查原結果，被拒可恢復選取。沒有新後端契約或 DB migration；對齊現有 Expo SDK 建議 patch。
- 新增 37 項 App 故障與恢復回歸；Web／Mobile 全套、根 check／build、frozen install、Expo 相容性、三平台匯出與隔離真 HTTP／DB 通過，工程結果與待驗集中於 [共同設計](design/ITINERARY_BATCH_DELETE.md)。BD2 獨立程式審查與工程複驗通過（未重跑隔離 HTTP／DB）；iPhone／iPad／閱讀器待驗，Android 延後。BD3 跨日暫緩、整日多選保留候選，不阻擋本輪結案；文件集中列出 CI、Web／iOS 操作與真網路恢復的收尾條件，部署另排。

### 2026-11-03：旅行卡片簡化

- Web／App：依 [共同設計](design/MY_TRIPS.md#卡片簡化2026-11-03) 實作雙欄分攤／待收付、14 圓角、精簡階段／ISO 幣別與單列快捷，移除列表本人預算；零餘額與非零小額保留正確語意，整卡導覽、封存及恢復不變。
- 兩端實卡與靜態 skeleton 共用版面，依卡內空間／字級重排；App 保留背景卡片、尾端分頁占位及本機工作入口。審查補齊 iOS 載入播報；新增 30 項回歸，全套測試、根 check／build、Expo 相容性及三平台匯出通過。Web 元件 256 組版面、獨立操作與自動可及性檢查通過；完整登入流程、Safari／原生裝置、閱讀器與使用者驗證仍待驗。

### 2026-11-03

- Web／API：2A 抽出共用行程維護服務，新增管理員編輯資訊、六種操作及固定 UUID 結果查詢；沿用版本衝突、日期／容量、票券保留與原子關聯清理。活動表單已接 2C。
- 審查修正相片重綁批次寫入漏套交易剩餘期限，新增可重現的逾時回歸；Web／Mobile 全套測試、隔離行程與交易 462 項、根 check／build、Expo 相容性及三平台匯出通過。未做 App 操作、部署或遠端設定。
- Mobile：2B 行程日維護已通過獨立程式審查；2C 新增管理員活動新增／編輯／刪除、四語時間／類型／地點／備註／訂位碼、單活動版本衝突及票券保留。日／活動共用未保存提醒、確認後 SQLite 固定 UUID 與恢復；本輪新增 60 項回歸，Mobile 1,947 項＋工具 48 項、check／契約／Expo 相容性／三平台匯出通過；2C 獨立程式審查與自動複驗通過，iOS 操作待驗，未部署。

### 2026-11-02

- Mobile／API：新增 App 行程閱讀與成員 v2 契約，沿用 Web 行程／日期／活動排序；支援逐日切換、活動詳情／地點／備註、四語與既有撤權／帳號隔離。首版日說明保留 Markdown 原文，票券、編輯及完整離線另排；ROADMAP 收尾 BC2 並修正非 TWD 已開放狀態，iOS／跨端操作待他人驗收。
- Web／Mobile：旅行卡片的主 Link／Pressable 覆蓋完整外框，更多、記一筆與結算保留獨立操作及鍵盤焦點；Web 停用 iOS 長按浮層，列表／skeleton 恢復桌面三欄。共同設計表格的 CI 格式失敗已修正。
- 工程：獨立程式審查、Web 2,597 項、Mobile 1,819 項＋工具 48 項、新行程隔離 MongoDB 3 項、frozen install、根 check／build、Expo 相容性及三平台匯出通過；新行程整合測試納入 CI，完整套件略過 649 項環境案例，其中新行程 3 項已另跑通過。先前卡片 Chromium／WebKit 證據保留於共同設計；本輪未操作裝置或部署。

### 2026-10-22

- Mobile：修正複驗發現的 Expo 相容性失敗，對齊 Expo／constants／linking／network／router 五項同 SDK patch 與根 lockfile；保留 React／React Native 版本，pnpm 新增的發布等待期例外限於確切套件版本。開發規範補充交付時重跑相容性檢查。
- 工程：獨立複驗確認 Expo 相容性 P2 已排除；Expo 相容性、frozen install、根 check／build、三平台匯出、Web 2,588 項與 Mobile 1,797 項＋工具 48 項通過，646 項環境案例略過。Web 匯率的既有 13 組 Chromium／PWA／MongoDB 複驗結論保留；Web 修正隨提交升 patch，Mobile 僅依賴維護不升版。Safari／iOS 仍待驗，未部署。

### 2026-10-21

- Web：修復高精度匯率被瀏覽器步進驗證擋下的問題，記帳與自訂匯率接受完整數值，保留既有金額／分攤及原 UUID 恢復。新增 19 項回歸，涵蓋新增、描述編輯、展開／收合、刷新、草稿與無效值；不改 App、契約或歷史資料。
- 工程：Web 2,588 項、Mobile 1,797 項＋工具 48 項、根 check／Web build 通過；646 項環境案例略過。隔離 Chromium／PWA／MongoDB 自動化核對高精度提交與丟回應恢復無重複；Safari／iOS 仍交驗收者，未部署。旅行基準變更維持暫緩，見[共同設計](design/BASE_CURRENCY_CREATION.md#優先修復高精度匯率阻擋記帳提交)。

### 2026-10-14

- 文件：盤點旅行設定變更基準幣別的資料、匯率、分攤／還款及跨端恢復影響；建議先開放未產生帳務的旅行，再另規劃完整轉換，見[共同設計](design/BASE_CURRENCY_CREATION.md#後續評估在旅行設定變更基準幣別)。僅評估，未實作。
- Mobile：修復 CI 的 Expo 相容性檢查失敗，對齊 Expo／crypto／router／splash-screen 四項 patch 與根 lockfile，保留 SDK 與 React Native 版本。
- Web：移除帳本測試的未使用 import，清除 CI lint 警告。Frozen install、Expo 相容性、根 check／build、三平台匯出及 Web 2,569 項／Mobile 1,797 項＋工具 48 項通過；646 項 DB 環境案例略過。

### 2026-10-13

- Mobile：BC2a 搜尋 Modal 與 BC2b 能力／離開提醒／本機 pending 守衛完成，基準撤回保留選值、表單隔離登入世代；既有 E 原 body／UUID 恢復與正式 gate 保留。
- Mobile 全部 1,794 項＋工具 48 項、check／三平台匯出通過。BC2a 已提交、BC2b 已提交；iPhone／iPad／VoiceOver 與 BC3 跨端待驗，Expo 既有四項 patch 更新提示未處理。現況見[共同規格](design/BASE_CURRENCY_CREATION.md#bc2b-表單狀態與原操作恢復)。

- BC3：使用者確認已驗收，依最新指示移除非 TWD 環境變數、建立分支與隔離工具雙模式，固定開放；既有能力欄位固定 true、歷史 receipt 原終局保留。Web 2,569 項＋隔離交易 33 項、根 check／Web build 通過；真 HTTP 工具受既有開發伺服器占用未重跑。本輪已提交／未部署。保留既有 Web／iPhone／iPad 三幣新建與首次 .01、雙向畫面讀回及 iPhone USD 丟回應恢復局部通過；修正 fixture 日期與 Mobile 還款撤銷漏傳幣別，B4 三幣新增／部分還款／撤銷與跨端局部讀回一致。Mobile 1,797 項＋工具 48 項、check／三平台匯出通過；USD 建立 429 原 UUID 期限後恢復局部通過，完整畫面／故障／B4 逐項證據仍待補，F 不變，見[驗收入口](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#bc3-建立到首次記帳交接)。

### 2026-10-12

- Web／Mobile：完成 T1–T3b 列表篩選／分組、個人封存、線上／離線候選及全量快捷記帳；UX-T1／T2 統一頁首、分頁、卡片與確認互動，保留原 UUID、權限及草稿恢復。
- Web／Mobile：完成 M4a 通知偏好與 M4b 好友，共用本人／關係服務及 v2 契約。上述功能工程檢查通過、已提交／未部署，iOS、閱讀器、真通知及 UX-T3 使用者驗證仍待驗。
- Web：BC1 搜尋單選、能力／草稿與窄版整合已完成，建立結果不明依 journal 凍結、原 UUID 恢復與終局解鎖，保留帳號隔離／429 與選配好友邊界。BC1a／b／c 已提交，均未部署；工程與隔離交易通過，實際畫面／PWA 待驗，正式 gate 不變。共同規格與切片安排見[基準幣別建立](design/BASE_CURRENCY_CREATION.md)。

### 2026-10-11

- Mobile：完成 M1 本人名稱／偏好／關於、M2 頭像與手勢裁切、M3a 密碼／M3b Email，沿用共用後端、帳號隔離與各操作恢復。E2 匿名配額風險仍待 F2 處理。
- Mobile U3d：新增／編輯、結算／還款、預算／收據／本機工作按內容與主次操作整理，完整保留必要警告、分攤確認與原 UUID／等待期限。
- 上述工程、隔離故障與必要檢查已交付並提交／未部署；iPhone／iPad、VoiceOver、頭像真 R2／手勢及實際郵件待驗，詳見 [操作清單](../apps/mobile/docs/LOCAL_ACCEPTANCE.md) 與 [已完成摘要](../apps/mobile/docs/archive/README.md)。

### 2026-10-10

- Mobile：已提交 G5 四語／外觀偏好、裝置保存與關於入口，以及旅行分頁保留父層 ID 修正；check／三平台匯出與回歸通過，未部署。原生與客服／隱私入口待驗／待定，見 [G5 交接](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#g5-語言與外觀交接)。
- G6（Web／Mobile／contracts）：已提交私人收據閱讀、選圖／拍照／PDF、確認上傳／移除、原 UUID／SQLite 恢復與逾期孤兒清理；短效連結、conditional PUT 防覆寫，附件交易不改金額／分攤。工程檢查已通過、未部署；真 R2／原生待驗見 [G6a](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#g6a-私人收據閱讀交接) 與 [G6b](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#g6b-附件寫入交接)。
- U3（Mobile／Web）：U3b／U3c-1 已提交；U3c-2 頁內搜尋／分析、原條件與位置保留、寫入後雙來源失效及舊入口相容已提交，修正 1,000 筆搜尋 getMore／CSOT、保留完整授權快照。Mobile 1,501 項＋工具 48 項、Web／期限回歸、check／contracts／隔離 HTTP／三平台匯出／Web build 通過；iOS／VoiceOver 交接見 [U3c-2](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#u3c-2-頁內搜尋與分析交接)；表單已接續完成 U3d-1，R2／裝置待驗仍保留。

### 2026-10-09

- G4（Web／Mobile／contracts）：G4a 個人預算已提交；G4b 搜尋／日期／分類／付款人篩選及全量分析已接入並提交。共用 Web 計算及授權快照，支援分頁變更重讀、撤權清除與共用限速；工程／隔離 DB／HTTP 驗證及裝置待驗見 [G4b 交接](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#g4b-搜尋與分析交接)，跨旅行分析、非 TWD 新建及原生驗收仍另排。
- G3（Web／Mobile／contracts）：四模式預覽與交易內確認、手機新增／草稿及明確進階編輯已接入；歷史模式不推測，新舊份額可核對，衝突重預覽、拒絕重開與 C／E 原 UUID 恢復，D 仍限 TWD 均分。Mobile 1,358 項＋工具 48 項、check／三平台匯出與隔離 HTTP 通過；獨立審查、裝置及非 TWD 開放仍待後續，見 [G3 現況](../apps/mobile/docs/FEATURES.md#g3b-2-進階支出編輯)。
- B5（Web／Mobile／contracts）：新操作與公開入口統一 v2，退役舊路徑並修正非 TWD 參考匯率／AI context；舊紀錄不重送，保留歷史隔離及明確捨棄／草稿恢復。獨立審查、工程／隔離 DB／HTTP／PWA 驗證已通過，原生待驗見 [B 交接](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#b-基準幣別驗收b1b2b3-實作交接)。

### 2026-10-08

- B5（Web／Mobile／contracts）：完成退役盤點、共用 auth／會員／公開入口及 action wrapper。B5c-1 新請求預設 v2，保留原環境憑證／SQLite 分區與舊操作版本；Mobile 1,215 項＋工具 43 項、Mobile check／contracts／三平台匯出複驗通過。v2 流量斷言已修正，收據計數後續修正與原生限制見 [B 交接](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#b-基準幣別驗收b1b2b3-實作交接)。
- Mobile U1／U2：完成頁面與表單整理，修正恢復等待、原幣代碼、可見筆數、名冊同名短碼與負零，保留原 UUID／期限／撤權；相應 patch 與工程檢查已完成。iOS 字級／閱讀器、歷史名冊限制及延期整理見 [U 交接](../apps/mobile/docs/archive/ACCEPTANCE.md#u-靜態審查修正交接2026-10-08)，Android 延後。
- G1／G2／B1–B4（Web／Mobile）：完成旅行管理、外幣均分與固定基準／v2，保留舊 TWD／v1／UUID 恢復；補隔離驗收工具，修正終局拒絕收據、AI 授權、列表批次驗證及 CI 格式／MongoDB 建表競態，184 項重點回歸通過並提交兩應用 patch。跨端操作待驗見 [B 交接](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#b-基準幣別驗收b1b2b3-實作交接)；非 TWD 建立關閉，G3／G4／F 延後，未部署。

### 2026-10-07

- Mobile CI：依 Expo 相容性檢查更新五個套件的 patch 與根 lockfile，修正檢查回報相依過期；frozen install、workspace 檢查／測試、Web build 與三平台匯出通過。未重新執行原生裝置驗收，未調整產品版本或部署。
- Mobile U0～U1b：交付 iOS／Web 對照與共用深淺色元件，新增全域／旅行分頁、我的、選旅行與本機記帳入口；表單獨立、保留根登入／草稿／佇列引擎及原 UUID 流程。U1a／U1b 提交各調升 Mobile patch；U1b 新增 18 個案例，Mobile 771 項測試、check 與三平台匯出通過。iOS 原生字級／手勢／閱讀器與 Maestro 導覽更新由其他人驗收，Android 延後，資訊重排接續 U1c／U2。
- Mobile 文件：依 E1–E4 最新驗收更新狀態、合併完成摘要至 archive，精簡 roadmap 並排定 U Web／Mobile 體驗對齊與 F 原生建置、帳號恢復／刪除及真機試用；細化 U0 對照／設計決策、U1 共用元件／導覽與 U2 五組核心流程的交付及驗收，於試用包前完成。未重跑歷史驗收或實作 F。

### 2026-10-06～2026-10-07

- E1／E2：修正多成員加入通知重複鍵及重設碼保護／重寄，新增 localhost 收件匣供原生驗收；Email 配額被耗盡的限制仍見 [E2 契約](../apps/mobile/docs/BACKEND_CONTRACT.md#e2-註冊與-email-驗證碼重設)。
- E3／E4／Web：完成手機支出維護與還款，修正衝突保留輸入、第三人登記通知及同名成員結算身分／預填；Android 離開警告改為短標題與完整訊息，增加原生操作 ID 與 SQLite 故障工具。
- 驗收：兩平台程序中斷、限速、身分隔離與基本顯示完整矩陣通過，四語完整 16 組警告／危險確認亦通過；Mobile 723／Web 2,054 項與檢查、匯出及 Web build 通過。真機、完整閱讀器與外部郵件仍待驗；本次提交包含兩應用 patch 調版，未部署，見 [本機驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md)。

### 2026-10-05～2026-10-06

- Web／workspace：補齊 React PDF、next-themes、cmdk 與 React Leaflet／core 的 React 型別依賴，修復 53 個型別錯誤；frozen install、根 check、Web 正式 build、Mobile 三平台匯出與 Expo 相容性通過。
- Mobile：完成 C 返回／鍵盤與無障礙修正及 D1–D3 草稿、離線入口和均分佇列；409／原 C 待確認只阻擋同旅行，429 獨立按帳號／環境持久化，捨棄與重啟不解除等待。修正 SQLite 等待期間新增限速仍送出的競態，在 POST／receipt／refresh 重送前同步攔截；本機身分 schema 不相容仍可用有效 token 線上刷新，最大字級成員選項改用固定圓角。
- Mobile 驗收：修正本機攔截把 120 秒期限延長至 149 秒的 P2，C／D 沿用原始毫秒期限；599 個測試、check、三平台匯出與 Expo 相容性通過。兩平台補驗長名稱最大字級深淺色／選取、身分格式刷新與離線隔離，以及 22 個原生跨旅行／共用限速／重啟／競態案例，核對每 UUID 僅一筆 expense／receipt。D 僅剩 VoiceOver 實際忙碌朗讀、完整手勢與 C 手動恢復，以及 TalkBack 人工驗收；真機／development build 另列 F，見 [本機驗收](../apps/mobile/docs/LOCAL_ACCEPTANCE.md#尚未完成的驗收)。依使用者決定，剩餘驗收全部暫緩，不阻擋合併 master 與進入 E；未驗不計通過，對外測試前補齊，產品尚未發布。

### 2026-10-04

- Web／Mobile：B 共用新增服務與 API、UUID 相容／冪等及金額上限修正通過複驗；Web 2,006、Mobile 135、交易整合 174、額外邊界 5 個案例與 HTTP 驗收通過，根 check／build 仍受既有 Web 型別錯誤阻擋。
- Mobile：完成 C 線上新增支出、後端分攤預覽與 SQLite 待確認恢復；修正預覽撤權、晚到回應與 lint，區分 refresh 與支出錯誤，refresh 失敗保留待確認紀錄、跨登入世代回報取消，避免誤清紀錄後重複記帳。Mobile 393 個測試、原 5 個獨立案例、check、三平台匯出與 iOS 登入失效恢復流程通過。
- 文件／測試：精簡 Mobile roadmap，排定 C 收尾與 D 草稿／離線開發，已完成成果與歷史驗收合併至 archive；補上 refresh 重送成功回應晚於換帳號的回歸測試。

### 2026-10-03

- Mobile：修正網路／前景狀態競態；登入與旅行的生命週期、HTTP 故障、四語、大字體／外觀、iOS 鍵盤及 JWT 自然到期通過模擬器驗收，補上線上記帳分階段規劃。
- Mobile／Web：支出分頁、明細與結算唯讀 API／畫面（含撤權快取修正）通過獨立驗收；新增線上記帳後端：成員資料、均分預覽、冪等新增與結果查詢 API 及共用契約，Web 與 HTTP 共用同一個新增支出服務，Web 因此也拒絕不存在的日期、重複成員與超出安全範圍的金額。手機新增畫面、離線、真機與 development build 尚未完成。
- Web／測試：新增 replica set 整合測試與 CI 工作（併發重複、重播、刪除與失去資格、回滾），隔離驗收環境改為單節點 replica set，B 待獨立驗收；修正相簿去重測試的併發順序假設；本機 check／build 仍受乾淨 HEAD 相同的 53 個既有型別錯誤阻擋。

### 2026-10-02

- Mobile／測試：補上登入撤銷與 session 到期的原生驗收及隔離控制通道；iOS、Android 模擬器通過，弱網與完整真機驗收仍待完成。
- 文件：統一變更紀錄，合併四輪 UX 紀錄，精簡歷史報告與已完成規劃；開發規則要求每次更新本檔，只記重點。

## 歷史摘要

此前里程碑見 [Web 歷史摘要](../apps/web/docs/archive/history/CHANGELOG.md)；該檔不再追加。
