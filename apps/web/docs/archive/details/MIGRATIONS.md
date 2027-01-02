# 資料庫遷移（migrate-mongo）

> 為「可重現的 schema / index 變更與資料 backfill」而引入。當前資料模型見 [ARCHITECTURE.md](../../ARCHITECTURE.md) §5。

## 好友邀請

部署前從 `apps/web` 執行 `pnpm migrate:status` 與 `pnpm migrate:up`。[好友邀請索引](../../../migrations/20270102120000-friend-invitations.js)在獨立的 `friendpreferences` 建立連結唯一索引、封鎖清單和已詢問對象索引，在 `friendlimits` 建立限流計數 TTL。既有邀請沿用建立時間，第一次重送才記錄重送時間。回退只移除索引，保留撤銷、封鎖和略過記錄。舊版服務不會執行新限制。

## 地點搜尋快取

在每個環境從 `apps/web` 執行 `pnpm migrate:status` 和 `pnpm migrate:up`。[搜尋到期索引](../../../migrations/20270101195000-place-search-expiry.js) 為 `placesearches.expiresAt` 建立 TTL 索引。每次讀取也會核對期限，不依賴資料庫清理時間。回退只移除這個暫存集合，尚未建立草稿的選點須重新搜尋。已建立的草稿與儲存的活動不受影響。切換地圖服務的方式見[活動地點搜尋](../../../../../docs/design/TRAVEL_MAP.md#活動地點搜尋)。

## 旅行地圖地點識別

[地點遷移](../../../migrations/20270101011000-canonical-places.js) 在 Node.js 24 執行。部署對應 Web 版本時，在各環境從 `apps/web` 執行 `pnpm migrate:status` 與 `pnpm migrate:up`。不連線外部地理服務。目的地、每日地區、活動圖釘的原始欄位保留，分別增加 `place` 或 `placeReview`。輸出只含成功、待確認和回退筆數，不含地點或旅行名稱。若執行期間原資料被改動，重新執行即可。回退只移除這支遷移加註且尚未由新寫入取代的欄位。判定規則見[旅行地圖](../../../../../docs/design/TRAVEL_MAP.md)。

[重新比對地點](../../../migrations/20270101112000-reconcile-map-places.js) 也會處理已執行第一支遷移的環境，對未加註和先前待確認的資料重新比對，並校正舊選點的識別。Web 會員讀取時會做相同判定，無須等整批回填，也不會在讀取時寫入。回退只還原仍符合該次結果的資料，保留後續編輯及人工確認。請依序回退，先還原這次比對，再回退第一支遷移。

## 為什麼需要

平時索引由 Mongoose 的 `autoIndex` 在連線時自動建立（見 [src/lib/mongodb.ts](../../../src/lib/mongodb.ts) 與各 [model](../../../src/models)），對開發很方便，但：

- **不可重現**：索引隨模型程式碼隱性變動，沒有時間點紀錄。
- **不適合正式環境**：正式環境通常會關閉 `autoIndex`（避免冷啟動時的建索引開銷），此時需要明確、可審計的方式套用結構變更。
- **無法做資料 backfill**：欄位改名、回填預設值等需要一次性腳本。

`migrate-mongo` 補上這層：每個變更是一支帶時間戳、版本控管的腳本，套用紀錄存在 `changelog` 集合。

> 注意：目前 `autoIndex` 仍開著，baseline 遷移與它並存（索引名稱對齊、`createIndex` 冪等）。本次只是「加上能力」，沒有改動既有行為。

## 設定

- 設定檔：[migrate-mongo-config.js](../../../migrate-mongo-config.js)（ESM）。連線字串取自環境變數 `MONGODB_URI`，與 app 共用；不硬編碼憑證。資料庫名稱取自連線字串（或以 `MONGODB_DB` 覆寫）。
- 遷移目錄：[migrations/](../../../migrations)。
- 紀錄集合：`changelog`；鎖集合：`changelog_lock`。

## 指令

```bash
pnpm migrate:status              # 列出已套用 / 待套用的遷移
pnpm migrate:up                  # 套用所有待套用遷移
pnpm migrate:down                # 回退最近一支遷移
pnpm migrate:create <name>       # 產生新的遷移腳本（時間戳 + 名稱）
```

執行前需在環境（或 `.env`）設好 `MONGODB_URI`。

## 撰寫遷移

腳本為 ESM，匯出 `up` / `down`（皆收 `db`, `client`）：

```js
/** @param {import('mongodb').Db} db */
export const up = async (db) => {
  await db.collection('expenses').updateMany({ currency: { $exists: false } }, { $set: { currency: 'TWD' } });
};

/** @param {import('mongodb').Db} db */
export const down = async (db) => {
  // 盡量提供可逆操作
};
```

原則：

- **冪等**：腳本可能被重跑，`createIndex` / 條件式 `updateMany` 等本身冪等的操作優先。
- **集合名稱用 Mongoose 的複數小寫**：`User → users`、`Trip → trips`、`Expense → expenses`、`ItineraryDay → itinerarydays`。
- **索引名稱對齊 Mongoose 預設**（如 `members.user_1`），避免與 `autoIndex` 重複建立。
- 盡量寫出可逆的 `down`。

## 現有遷移

O 已完成小型測試庫 before／after 並加入 additive migration；正式套用門檻見
[MONGODB_INDEX_RESULTS.md](../tests/MONGODB_INDEX_RESULTS.md)。先遷移再部署 schema，不依賴 autoIndex；
新 migration 使用 `index_migration_ownership` 保護既有索引，down 不移除非 owned 索引。

| 檔案 | 內容 |
| --- | --- |
| `20261011090000-avatar-cleanup-jobs.js` | 新增本人頭像清理 availableAt 索引、永久退休 key 與工作；ownership 保護既有索引，down 不刪工作。先 migrate 再部署 M2 後端與 worker，未在遠端執行。 |
| `20260916220000-normalize-expense-money.js` | 支出金額與 `splits.shareAmount` 收斂到分，小額尾差按 `normalizeShares` 同一規則分配（規則凍結於腳本，測試對照 `money.ts`）。原值備份於 `expense_money_migration_backups`；更新以原值為條件，不覆蓋並行編輯；大額不平衡、換匯不符、分攤給非成員只記錄不修正。down 只回復仍等於遷移結果者並刪除備份。套用前後讀取結果相同，可隨時執行、不需停寫。 |
| `20260911090000-blob-cleanup-jobs.js` | 建立附件清理工作／永久 key tombstone 及 availableAt 索引；down 保留資料。停寫並排空舊請求，先 migrate 再部署全部 R3 writer／worker。 |
| `20260910090000-trip-cleanup-jobs.js` | 建立持久化旅程清理工作及 availableAt 索引；ownership 保護既有索引，down 保留工作資料。需先 migrate 再部署 R3c。 |
| `20260909130000-itinerary-activity-revision.js` | 只回填缺少 revision 的活動為 0，保留已有版本；down 移除活動 revision。部署需排空舊 writer，順序見 [R 進度](../history/ITINERARY_CONSISTENCY_PROGRESS.md)。 |
| `20260909120000-itinerary-day-revision.js` | 行程日缺少 revision 時回填 0；down 移除欄位。需暫停行程寫入、排空舊請求，遷移後部署全部新 writer 再恢復；詳見 [R2d 部署順序](../history/ITINERARY_CONSISTENCY_PROGRESS.md)。 |
| `20260905093000-core-query-indexes.js` | 新增支出／付款／清單／相片完整排序、digest 時間篩選及帳號 CI unique 索引；先掃描帳號重複，ownership ledger 防止回滾誤刪既有索引。 |
| `20260616075344-baseline-indexes.js` | 明文建立目前所有模型的索引（users / trips / expenses / itinerarydays），作為基準點。冪等，可安全套用於已運行的環境。 |
| `20260618032844-move-location-to-destination.js` | 將既有旅程地點資料搬到目前欄位形狀。 |
| `20260618122537-add-user-map-share-code.js` | 建立使用者地圖分享碼與索引。 |
| `20260629163036-expense-itinerary-days-array.js` | 將支出與行程日關聯轉為陣列形狀。 |
| `20260701050933-expense-tags-array.js` | 建立支出 tags 陣列欄位。 |
| `20260703133143-checklist-kind-and-per-member-done.js` | 更新清單種類與 per-member 完成狀態。 |
| `20260728143000-photo-local-date-and-itinerary-source.js` | 保護既有相片的手動行程日關聯，供新相片依當地拍攝日期自動分類。 |
| `20260730090000-add-personal-stats-expense-index.js` | 建立個人統計日期明細游標分頁使用的 `splits.user + date + _id` 複合索引。 |
| `20260730180000-move-trip-budget-to-legacy.js` | 將舊版 `Trip.budget` 改名為 `legacyBudget` 保存參考；新版個人預算由成員自行寫入 `members[].budget`。 |
