# AI 退場與外部助理轉換指南

Web 內建的三種 AI 匯入功能（行程文字匯入、自然語言記帳、收據掃描）已在 **P23（2026-12-16）** 的程式碼中移除，包括 `/api/ai/*`、`src/lib/ai/*`、`AiImportUsage`、每日額度顯示與 `@ai-sdk/*`、`ai` 專用依賴及相關環境變數設定範例。

## 保留能力與替代流程

依[連接教學](plans/EXTERNAL_AI.md#功能權限快速設定)在 Muse 對話送出完整請求，點選卡片登入並授權。草稿由本人在 Web 確認。只有經明確授權的功能可直接寫入，詳見[工具契約](plans/EXTERNAL_AI.md#工具契約)。

| 原內建流程 | Muse 處理方式 | 手動輸入 |
| --- | --- | --- |
| 行程文字匯入 | 整理活動後提出單日、多日或編輯草稿，見[行程批次操作](plans/EXTERNAL_AI.md#p17-批次支出與多日行程) | 在行程頁新增日期與活動 |
| 自然語言記帳 | 用 `propose_expense` 或 `propose_expenses` 提出單筆或批次草稿 | 在支出表單填入金額、描述、付款人與分帳 |
| 收據辨識 | Muse 讀取收據，透過 `prepare_attachment_upload` 取得簽名網址，上傳後[關聯至支出](plans/EXTERNAL_AI.md#p14-收據與附件上傳) | 新增或編輯支出時在「更多設定」上傳收據 |

多幣別與四種分帳方式維持不變。既有活動、地點文字和 `itinerary_imported` 動態紀錄仍可顯示。伺服器保留 `appliedImportKeys` 避免重送時重複新增活動，刪除旅行時一併清理遺留的 `aiimportusages` 紀錄。從原始文字或照片開始的 [Muse 實測](plans/EXTERNAL_AI.md#muse-連線與跨功能待驗收)仍待完成。

## 歷史評測存檔

以下為退場前內建 AI 匯入的歷史設計與評測紀錄，僅供追溯，不代表現行系統能力：

- [修正前代表案例與 Qwen／GPT-5 mini 對照](archive/tests/AI_ACCURACY_2026-09-17.md)
- [OpenAI 相容性與五項缺陷修正驗證](archive/tests/AI_FIXES_2026-09-18.md)
- [逐筆證據與統計索引](archive/tests/evidence/AI.md)
- [早期智慧輸入規劃](archive/plans/AI_IMPORT_PLAN.md)、[行程匯入 Phase 0–2 摘要](archive/history/AI_ITINERARY_IMPORT_PHASES_0_2.md)
