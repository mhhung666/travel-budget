# 外部 AI 助理串接 Travel Budget

2026-12-12 列為[全專案第一順位](../../../mobile/docs/ROADMAP.md#目前優先)。Web 已實作本機唯讀原型、預先登記用戶端的 OAuth 旅行授權、個人預算與行程草稿，尚未部署或實測外部助理。原生 App 沿用現有資料讀取。

## P4 行程草稿

1. 依下方隔離環境設定建立 OAuth 與[行程草稿索引](../../migrations/20261213020000-mcp-itinerary-drafts.js)。助理請求 `trips:read itinerary:read itinerary:draft`，管理員逐趟勾選行程讀取和草稿。舊連線須重新授權。
2. 用 `get_itinerary` 讀取旅行起迄日、當日與活動版本，再呼叫 `propose_itinerary`。一次最多 14 個不同日期、120 個活動，每日含原有活動最多 15 個。旅行必須有開始日期，沒有結束日期時傳 `expectedEndDate: null`。
3. 授權本人從 `reviewUrl` 或「設定 → 已連接的 AI 助理」進入 Web 審核。可編輯新增活動的名稱、地點和時間，既有活動只調整時間。逐日確認或捨棄，確認後該日變更對旅伴可見。以當地時鐘提示可能重疊，送出時若與已排活動或當日提案重疊，須調整或勾選確認。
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

每個日期只能選一種操作。`append` 可新增多個活動，已有行程時須提供 `expectedDay` 的 ID 與版本並省略 `dayTitle`。`reschedule` 僅可調整一個活動在原日期的起迄時間。結束時鐘早於開始時必須明確指定相差日數，系統不推測隔日。不支援移動開始日期、刪除、整日覆蓋或傳入備註、訂位碼和附件。

## P3 個人預算草稿

1. 依下方隔離環境設定建立 OAuth 與[草稿索引](../../migrations/20261213010000-mcp-budget-drafts.js)。助理請求 `trips:read budget:read budget:draft`。使用者逐趟勾選預算讀取後，可另外勾選草稿權限。舊連線需重新授權，P1 本機模式維持唯讀。
2. 助理先用 `get_my_budget` 取得 `ledger.baseCurrency` 與 `revision`，再依[工具契約](#工具契約)呼叫 `propose_my_budget`。可改 `setTotal`、`setCategories` 或兩者。每個分類只能出現一次，未列項目保留，不接受刪除、零元、超過兩位小數、跨幣別或無變動的提案。
3. 本人開啟 `reviewUrl` 或從「設定 → 已連接的 AI 助理」查看最近 50 筆待審草稿。核對旅行、助理、幣別及差異，可修改提案金額後確認或捨棄。僅本人預算會變動，不新增支出。草稿有效期為 24 小時與授權剩餘時間兩者中較短者。撤銷、變更密碼、退團後無法再審核。
4. 同一連線用 `get_draft_status` 傳入 `tripId` 和 `draftId` 查詢結果。只有 `applied` 代表已更新。其餘為 `pending`、`discarded`、`expired` 或 `conflict`。若 Web 或 App 先改過預算，須重讀後重新提案。回應遺失時重新開啟原連結即可查看同一筆結果。

草稿只保存本人的預算快照與提案。草稿的不可變版本以伺服器產生的操作 UUID 識別。本人確認時在同一筆旅行交易重驗 OAuth 授權、成員與帳本，沿用 `budget.set` 的版本檢查和收據，與草稿終態一起提交。重複提交讀取已保存的結果。草稿建立 31 天後由 TTL 清理，涵蓋最長 30 天的授權。測試命令見下方「協定與驗證」。

## P2 OAuth 旅行授權與撤銷

使用者在助理端發起連線，登入 Travel Budget 後核對助理、回呼網域及本人帳號，勾選 1 至 20 趟旅行。每趟分享基本資料，可分別加選行程與本人預算，預設都不勾選。拒絕不產生授權。到「設定 → 已連接的 AI 助理」查看每次授權、最後使用及到期時間，撤銷會停止該連線後續讀取和續期。已傳給第三方的資料無法收回。換旅行或擴權須重新同意，舊連線可分別撤銷。

### 隔離環境設定

1. 確認 Web 指向測試用 MongoDB replica set，執行 `pnpm --filter @travel-budget/web migrate:up` 建立[授權查詢與 TTL 索引](../../migrations/20261212100000-mcp-oauth-grants.js)。此命令會套用所有待執行的遷移。到期與撤銷判斷不依賴背景清理。
2. 依下例設定 Web 環境變數並重新啟動。使用實際對外 HTTPS origin 及助理提供的精確回呼 URI，開發環境才允許 loopback HTTP。每個 ID 專屬一個用戶端，不能轉給其他助理。公開用戶端免密鑰，機密用戶端另填 `secretHash`，值為高熵隨機密鑰的 SHA-256 小寫 hex，用戶端使用 Basic 或表單驗證。不要提交真實憑證。

   ```dotenv
   APP_URL=https://budget.example
   MCP_OAUTH_CLIENTS=[{"id":"demo","name":"Demo Assistant","redirectUris":["https://assistant.example/callback"]}]
   ```

3. 助理填入 `https://budget.example/api/mcp` 和登記的 client ID。未帶權杖的 POST 回 401，指向 `/.well-known/oauth-protected-resource/api/mcp`，授權伺服器資訊在 `/.well-known/oauth-authorization-server`。留空 `MCP_OAUTH_CLIENTS` 即停用 OAuth。非空時停用 P1 憑證，設定無效時拒絕服務。

### 協定與驗證

- `GET /oauth/authorize` 使用 `response_type=code`、`client_id`、`redirect_uri`、隨機 `state`、`code_challenge_method=S256`、`code_challenge` 及指向完整 MCP URL 的 `resource`。空白分隔的 `scope` 預設為 `trips:read`，可追加 `itinerary:read`、`itinerary:draft`（需同時請求 `itinerary:read`，限管理員）、`budget:read`、`budget:draft`（需同時請求 `budget:read`）、`offline_access`。同意畫面有效 10 分鐘。用戶端須驗證回呼的 `state` 和 `iss`。
- `POST /oauth/token` 以 URL 編碼表單傳送用戶端身分、相同的 `resource`、`grant_type=authorization_code`、`redirect_uri`、`code_verifier` 和 2 分鐘內有效的一次性 `code`。實際權限以回傳的 `scope` 和 `list_trips` 各旅行權限為準。MCP 使用 Bearer access token，最長 15 分鐘。
- 只有請求且另行勾選離線存取才核發 refresh token。續期傳送用戶端身分、`resource`、`grant_type=refresh_token` 和 `refresh_token`。每次輪替立即取代前一組，最長自首次交換起 30 天。避免並行兌換，重用仍在效期內的舊憑證會撤銷同一連線。用戶端可向 `POST /oauth/revoke` 以表單提交用戶端身分與 `token` 撤銷。
- 執行 `pnpm --filter @travel-budget/web exec vitest run src/__tests__/mcp` 驗證表單、授權流程和路由。依[隔離資料庫說明](../../../../docs/DEVELOPMENT.md#契約與驗證)執行 `pnpm --filter @travel-budget/web test:member-db`，驗證並行兌換、跨帳號撤銷及退團後的資料隔離。對外開放前仍需真實助理回呼與續期驗收。

## P1 本機唯讀原型

[`POST /api/mcp`](../../src/app/api/mcp/route.ts) 支援無狀態 Streamable HTTP 的 JSON 回應、`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。以 [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 為主要協定版本。P1 僅實作這個子集，無 SSE、OAuth、寫入或外部連線。正式環境與未設定授權時回 404。

使用此模式時請留空 `MCP_OAUTH_CLIENTS`。測試命令見上方「協定與驗證」。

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

使用者連接 Travel Budget，登入後只選「會津滑雪」，允許讀取行程、讀取本人預算及建立兩類草稿。之後可以對助理說「幫我把第二天下午排去貓魔滑雪，餐費預算調到新台幣 8,000，其他不動」。

1. 助理取得授權旅行和日期，檢查第二天已有活動與預算幣別。旅行不唯一、日期不明或幣別不同時先釐清。沒有行程管理權時仍可在對話提供建議，亦可單獨處理本人預算。
2. 助理提出行程與預算兩份獨立草稿，回報「待確認」。使用者可從 Web 設定分別開啟、編輯、接受或捨棄。清楚標示行程會讓旅伴看到，預算只影響自己。拒絕一項不影響另一項。
3. 助理下次查詢結果時，按實際提交結果回報。排入行程不代表已訂票，預算調整不產生支出。外部助理可自行規劃，後端接收結構化資料，無須再呼叫站內模型解析。

## 連接方式

P2 沿用 P1 的 [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports) JSON 子集。採 Node runtime，跨請求狀態存既有 MongoDB。工具走 Web 後端 [v2 帳本 context](../../src/lib/ledger.ts) 及既有領域服務。Web cookie 與 Mobile bearer 不能呼叫 MCP。仍待驗證官方 TypeScript MCP SDK 及各助理的用戶端登記方式。

| 助理 | 個人測試途徑 | 需確認 |
| --- | --- | --- |
| ChatGPT 的 dot | 在 [ChatGPT Plugins](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) 新增自訂 MCP，完成 [OAuth](https://developers.openai.com/plugins/build/auth)。[dot 可使用既有連線](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs) | 權限可能跨 ChatGPT、Codex 與多個 dot 共用。授權頁顯示實際的用戶端，勿承諾只限某個 dot |
| Grok Bot | [加入未上架的 MCP URL](https://docs.grok.com/grok-bot/computer-and-apps)，使用 [Streamable HTTP 與 OAuth](https://docs.grok.com/grok-bot/mcp) | 先驗純工具與連結，對話卡片為選配 |
| Meta Muse | 依[官方說明](https://www.meta.com/help/superintelligence/1687253048996149/)要求建立 Custom Connector | 驗證自訂 MCP、OAuth 回呼與續期。若只接受 API，才評估共用同一授權和服務的少量 HTTP 端點。[正式目錄送審](https://platform.muse.ai/docs)另案處理 |

## 授權與撤銷

- 依 [MCP 授權規格](https://modelcontextprotocol.io/specification/latest/basic/authorization)採預先登記模式，尚未提供 CIMD 或動態註冊。Web 以 `jose` 簽驗專用授權碼和權杖，分別衍生簽章金鑰，資料庫不保存原始憑證。
- 登入與同意畫面使用 Web session。後端保存授權紀錄，綁定帳號、OAuth client、勾選的旅行及各旅行權限、到期和撤銷時間。工具僅接受 MCP 專用 token，逐次驗簽或查驗 token、核對 issuer、audience、期限及授權紀錄。身分從憑證取得，拒絕由參數指定本人。
- 每次讀取檢查帳號驗證版本與目前的旅行成員資格，變更密碼後舊權杖失效。草稿查詢與提交重驗授權。
- 每分鐘限制同意 20 次／帳號、換發與撤銷合計 300 次／用戶端、MCP 120 次及新預算、行程提案各 20 次／帳號與用戶端。紀錄工具、授權識別碼、時間與結果，不記 token、原始對話、預算金額或訂位資料。所有旅行文字當作資料處理，不得改變工具權限。

## 工具契約

| 工具 | 需要的權限 | 行為 |
| --- | --- | --- |
| `list_trips` | `trips:read` | 只列已授權且仍屬成員的旅行 ID、名稱、日期、基準幣別及可用操作 |
| `get_itinerary` | `itinerary:read` | 指定旅行、日期範圍，回傳日和活動 ID、標題、時間、跨日、地點名稱與版本。排除日說明、備註、訂位碼、票券與分享碼 |
| `get_my_budget` | `budget:read` | [readBudget](../../src/lib/budgetRead.ts) 的本人總額、分類、分攤進度、剩餘、幣別及版本。未設定與零分開 |
| `propose_itinerary` | `itinerary:read` 與 `itinerary:draft`，限管理員 | 按日期新增活動，或按活動 ID 與版本調整原日期的起迄時間。首版不提供刪除或整日取代 |
| `propose_my_budget` | `budget:read` 與 `budget:draft` | 只傳希望變更的總額或分類、基準幣別與讀取版本，伺服器合併後顯示差異 |
| `get_draft_status` | 原草稿所需授權 | 依本人、連線、旅行與草稿 ID 查詢行程逐日結果或本人預算草稿狀態，不回傳審核時編輯的內容 |

行程與預算提案工具會保存草稿，標為寫入。嚴格驗證輸入，回傳 `draftId`、`status`、`reviewUrl`、`expiresAt` 及差異摘要。其餘已實作的工具標為唯讀。助理沒有確認工具。若要從訂房郵件自動帶入活動，由助理另行取得郵件權限，只傳必要欄位。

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
3. 新增多日行程沿用[匯入預覽](../../src/lib/ai/itineraryImportPreview.ts)與[按日追加流程](../../src/lib/ai/itineraryImportDay.ts)，保留 operationId 與逐日結果。新增前檢查旅行日期、當日版本或預期尚不存在、容量與重疊警示。修改既有活動用 [writeItinerary](../../src/lib/itineraryWrite.ts)，由服務端保留未開放欄位，包含訂位碼及附件。預算沿用本人 HMAC revision 與 `budget.set`。任一衝突都要重讀並重新確認，禁止靜默覆寫。
4. 行程依日期分開提交，每日的變更和審核結果在同一交易寫入。追加以 operationId 和日期去重，調整時間使用各日專屬 UUID 與活動寫入收據。若回應遺失，重新開啟原連結查詢當日結果。

## 開發順序與驗收

1. **P1 唯讀原型**。以測試帳號驗證三項查詢。未授權與不存在的旅行回應一致。確認無訂位碼、附件及他人預算外洩。
2. **P2 OAuth**。以兩個測試帳號、兩趟旅行驗證授權、續期與撤銷，完成正式環境開放前的限流及稽核。
3. **P3 個人預算**。已實作草稿、Web 審核與恢復。模擬資料測試涵蓋單一分類、JPY、跨帳號、過期、版本衝突及回應遺失。已加入 replica set 並行確認測試，待實跑。
4. **P4 行程**。已實作新增活動與原日調時。模擬測試涵蓋跨日、容量、版本衝突、降權、私密欄位與逐日結果。已加入 replica set 並行確認測試，待實跑與跨端驗收。
5. **P5 跨平台驗收**。用 dot、Grok Bot 與 Muse 分別核對連線、資料範圍、工具呼叫及確認結果。

如需原生 App 審核，再於 `packages/contracts` 定義版本化 HTTP 契約並產生及驗證 OpenAPI。記支出另設草稿與分帳預覽。團體共同預算需要另定所有權與計算規則。
