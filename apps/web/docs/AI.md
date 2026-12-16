# AI 退場與外部助理轉換指南

Web 內建的三種 AI 匯入功能（行程文字匯入、自然語言記帳、收據掃描）已在 **P23（2026-12-16）** 的程式碼中移除，包括 `/api/ai/*`、`src/lib/ai/*`、`AiImportUsage`、每日額度顯示與 `@ai-sdk/*`、`ai` 專用依賴及相關環境變數設定範例。

## 保留能力與替代流程

- **站內手動輸入**：行程日與活動維護、多幣別記帳與四種分帳不受影響；新增與編輯支出皆可在表單的「更多設定」手動上傳收據。
- **既有資料相容**：既有活動、地點文字及歷史動態牆 `itinerary_imported` 紀錄仍可顯示。伺服器保留 `appliedImportKeys` 以避免重送時新增重複活動；刪除旅行時仍會一併清理遺留的 `aiimportusages` 紀錄。
- **外部 AI 助理（MCP）**：於「我的 → 連接與管理 Meta Muse」取得 MCP 網址，在 Meta Muse 新增連接器並授權（目前支援 Meta Muse，見 [外部 AI 助理串接](plans/EXTERNAL_AI.md#web-內建-ai-匯入退場計畫)）：
  - **行程匯入**：改用 `propose_itinerary`／`propose_itinerary_batch`／`propose_itinerary_edits`（或經授權的直接寫入工具）。
  - **支出文字記帳**：改用 `propose_expense`／`propose_expenses`（或直接寫入工具）。
  - **收據辨識**：由外部助理讀取收據後呼叫 `prepare_attachment_upload` 簽名上傳，再關聯至支出草稿或既有支出。

## 歷史評測存檔

以下為退場前內建 AI 匯入的歷史設計與評測紀錄，僅供追溯，不代表現行系統能力：

- [修正前代表案例與 Qwen／GPT-5 mini 對照](archive/tests/AI_ACCURACY_2026-09-17.md)
- [OpenAI 相容性與五項缺陷修正驗證](archive/tests/AI_FIXES_2026-09-18.md)
- [逐筆證據與統計索引](archive/tests/evidence/AI.md)
- [早期智慧輸入規劃](archive/plans/AI_IMPORT_PLAN.md)、[行程匯入 Phase 0–2 摘要](archive/history/AI_ITINERARY_IMPORT_PHASES_0_2.md)
