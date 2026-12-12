# 外部 AI 助理串接 Travel Budget

2026-12-12 列為[全專案第一順位](../../../mobile/docs/ROADMAP.md#目前優先)。P1 已有 Web 本機唯讀原型，尚未部署。P2 再接 OAuth 與外部助理，後續才開放草稿和 Web／PWA 確認。原生 App 沿用現有資料讀取。

## P1 本機唯讀原型

[`POST /api/mcp`](../../src/app/api/mcp/route.ts) 支援無狀態 Streamable HTTP 的 JSON 回應、`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。以 [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 為主要協定版本。P1 僅實作這個子集，無 SSE、OAuth、寫入或外部連線。正式環境與未設定授權時回 404。

從根目錄執行 `pnpm --filter @travel-budget/web exec vitest run src/__tests__/mcpRoute.test.ts`，不需連線，使用模擬資料庫測試完整路由。真實資料隔離案例已加入 [replica set 測試](../../../../docs/DEVELOPMENT.md#契約與驗證)，執行 `pnpm --filter @travel-budget/web test:member-db`。真實 MongoDB、HTTP 用戶端與助理連線仍待驗。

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

## 後續使用情境

使用者連接 Travel Budget，登入後只選「會津滑雪」，允許讀取行程、讀取本人預算及建立兩類草稿。之後可以對助理說「幫我把第二天下午排去貓魔滑雪，餐費預算調到新台幣 8,000，其他不動」。

1. 助理取得授權旅行和日期，檢查第二天已有活動與預算幣別。旅行不唯一、日期不明或幣別不同時先釐清。沒有行程管理權時仍可在對話提供建議，亦可單獨處理本人預算。
2. 助理提出行程與預算兩份獨立草稿，回報「待確認」。使用者可在同一個 Web 畫面分別編輯、接受或捨棄。清楚標示行程會讓旅伴看到，預算只影響自己。拒絕一項不影響另一項。
3. 助理下次查詢結果時，按實際提交結果回報。排入行程不代表已訂票，預算調整不產生支出。外部助理可自行規劃，後端接收結構化資料，無須再呼叫站內模型解析。

## 連接方式

P2 將本機協定處理切換至 TypeScript MCP SDK，在原路徑提供 HTTPS [Streamable HTTP](https://modelcontextprotocol.io/specification/latest/basic/transports) 端點。採 Node runtime，跨請求狀態存既有 MongoDB。工具放在 Web 後端，走 [v2 帳本 context](../../src/lib/ledger.ts) 及既有領域服務。保留 Web cookie 與 Mobile bearer 的原始用途。只暴露下列工具，不向助理匯出整份手機 OpenAPI。

| 助理 | 個人測試途徑 | 需確認 |
| --- | --- | --- |
| ChatGPT 的 dot | 在 [ChatGPT Plugins](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) 新增自訂 MCP，完成 [OAuth](https://developers.openai.com/plugins/build/auth)。[dot 可使用既有連線](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs) | 權限可能跨 ChatGPT、Codex 與多個 dot 共用。授權頁顯示實際的用戶端，勿承諾只限某個 dot |
| Grok Bot | [加入未上架的 MCP URL](https://docs.grok.com/grok-bot/computer-and-apps)，使用 [Streamable HTTP 與 OAuth](https://docs.grok.com/grok-bot/mcp) | 先驗純工具與連結，對話卡片為選配 |
| Meta Muse | 依[官方說明](https://www.meta.com/help/superintelligence/1687253048996149/)要求建立 Custom Connector | 驗證自訂 MCP、OAuth 回呼與續期。若只接受 API，才評估共用同一授權和服務的少量 HTTP 端點。[正式目錄送審](https://platform.muse.ai/docs)另案處理 |

## 授權與撤銷

- 採 [MCP 授權規格](https://modelcontextprotocol.io/specification/latest/basic/authorization)。用成熟的 OAuth 2.1 授權伺服器或套件接現有帳號，支援授權碼、PKCE S256、精確回呼 URI、state、受保護資源與授權伺服器探索、綁定 MCP 資源的短效 access token。先驗證兩端支援的 CIMD 用戶端註冊方式。需要持續使用才核發可輪替的 refresh token。
- 登入與同意畫面使用 Web session。後端保存授權紀錄，綁定帳號、OAuth client、勾選的旅行及各旅行權限、到期和撤銷時間。工具僅接受 MCP 專用 token，逐次驗簽或查驗 token、核對 issuer、audience、期限及授權紀錄。身分從憑證取得，拒絕由參數指定本人。
- 每次列舉、呼叫、查草稿及提交都取授權範圍與當下旅行角色的交集。換旅行或擴權須重新同意。Web「已連接的助理」顯示授權和最後使用時間，可撤銷連線，阻止後續讀取、續期與未確認草稿提交。撤銷無法收回已傳到第三方的內容。
- 依帳號與用戶端限流，限制查詢日期範圍與草稿大小。紀錄工具、授權識別碼、時間與結果，不記 token、原始對話、預算金額或訂位資料。所有旅行文字當作資料處理，不得改變工具權限。

## 最小工具契約（提案）

| 工具 | 需要的權限 | 行為 |
| --- | --- | --- |
| `list_trips` | `trips:read` | 只列已授權且仍屬成員的旅行 ID、名稱、日期、基準幣別及可用操作 |
| `get_itinerary` | `itinerary:read` | 指定旅行、日期範圍，回傳日和活動 ID、標題、時間、跨日、地點名稱與版本。排除日說明、備註、訂位碼、票券與分享碼 |
| `get_my_budget` | `budget:read` | [readBudget](../../src/lib/budgetRead.ts) 的本人總額、分類、分攤進度、剩餘、幣別及版本。未設定與零分開 |
| `propose_itinerary` | `itinerary:read` 與 `itinerary:draft`，限管理員 | 按日期新增活動，或按活動 ID 與版本修改時間等指定欄位。首版不提供刪除或整日取代 |
| `propose_my_budget` | `budget:read` 與 `budget:draft` | 只傳希望變更的總額或分類、基準幣別與讀取版本，伺服器合併後顯示差異 |
| `get_draft_status` | 原草稿所需授權 | 依本人、連線、旅行與草稿 ID 查詢待確認、已套用、部分成功、已捨棄、過期、衝突或結果待查 |

兩個提案工具會保存草稿，標為寫入。嚴格驗證輸入，回傳 `draftId`、`status`、`reviewUrl`、`expiresAt` 及差異摘要。其餘標為唯讀。助手沒有確認工具。若要從訂房郵件自動帶入活動，由助理另行取得郵件權限，只傳必要欄位。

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
2. 審核連結只負責定位。Web 驗證登入本人，GET 不寫入，確認須防跨站請求並綁定當前草稿版本與使用者看過的內容，拒絕僅憑助理送出 `confirmed: true`。確認時以原子條件更新鎖定內容與每項操作 UUID，避免重複點擊。正式交易內重驗角色、授權有效性和資源版本，必要時擴充共用交易檢查。
3. 新增多日行程沿用[匯入預覽](../../src/lib/ai/itineraryImportPreview.ts)與[按日追加流程](../../src/actions/itineraryImport.actions.ts)，保留 operationId 與逐日結果。新增前補驗旅行日期、當日版本或預期尚不存在、容量與重疊警示。修改既有活動用 [writeItinerary](../../src/lib/itineraryWrite.ts)，由服務端保留未開放欄位，包含訂位碼及附件。預算沿用本人 HMAC revision 與 `budget.set`。任一衝突都要重讀並重新確認，禁止靜默覆寫。
4. 回應遺失先以原 UUID 查操作收據，確認不存在才重送相同內容。逐日匯入沿用同一 operationId 和日期去重，顯示成功與失敗的日期。不可把不同交易合稱一次原子成功。

## 開發順序與驗收

1. **P1 唯讀原型**。以測試帳號驗證三項查詢。未授權與不存在的旅行回應一致。確認無訂位碼、附件及他人預算外洩。
2. **P2 OAuth**。以兩個測試帳號、兩趟旅行驗證授權、續期與撤銷，完成正式環境開放前的限流及稽核。
3. **P3 個人預算**。完成草稿、Web 審核與恢復。驗證只改一類、非 TWD 帳本、未確認不落帳、跨帳號連結無效、過期、雙擊、App 同時修改及回應遺失。
4. **P4 行程**。先新增再改期，測試跨日、同日容量、日期變更、管理員降權、私密欄位保留及多天部分失敗。在測試用 replica set 驗證並行交易，確認兩端重新讀取後一致。
5. **P5 跨平台驗收**。用 dot、Grok Bot 與 Muse 分別核對連線、資料範圍、工具呼叫及確認結果。

如需原生 App 審核，再於 `packages/contracts` 定義版本化 HTTP 契約並產生及驗證 OpenAPI。記支出另設草稿與分帳預覽。團體共同預算需要另定所有權與計算規則。
