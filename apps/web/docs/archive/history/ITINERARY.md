# 行程日期與 PDF 交付摘要

2026-09-18 已完成下列範圍；原規劃／方案比較查 Git。現況見 [FEATURES](../../FEATURES.md)，待驗與未排程範圍見 [文件入口](../../README.md#待驗與未排程事項)。

## 依日期新增行程日

新增可選日期、顯示 Day N，14 天內有日期快捷；允許先建 Day 1／3 再補 Day 2，不產空白日、不因刪除重編日期。無開始日使用正整數天數；伺服器驗範圍／同日唯一性，AI 匯入仍附加既有日。沿用 dayNumber，不增獨立日期欄位。

入口：`ItineraryDayDialog.tsx`、`itineraryDayCreation.ts`、`itineraryDayDeletion.ts`。已補 helper／Dialog／並行測試；當次未跑 replica-set concurrency 或真機／讀屏。整天改期、自訂月曆與批次新增未排程。

## PDF 匯出

選日、時間、備註和確認碼規則見 [Web 行程匯出](../../../../../docs/design/ITINERARY_PRESENTATION.md#web-行程匯出)。`ItineraryExportDialog` 在產生 PDF 前重新讀取已儲存的行程。公開讀取沿用 no-store、nonce 和 SW NetworkOnly。Markdown 先轉成文字區塊，Worker 負責 A4 排版。關閉視窗會終止工作，變更選項即回收下載連結。

CJK TTF 按需下載、不進 precache，授權見 [字型文件](../../../public/fonts/README.md)。不嵌圖片／票券；表格逐列、粗斜體以底線、缺字顯示 Unicode；Page 不用相對 lineHeight。無離線產檔或 PDF/UA 承諾。

測試涵蓋跨頁標題、書籤位置、長備註完整性、頁碼及列印邊界。Chromium 下載檢查使用 3、14、30 天合成行程，最多 450 個活動。手機實機效能、讀屏與儲存流程仍待驗證。

重跑：在 `apps/web` 執行 `pnpm build`，另一終端 `pnpm start --port 3101`，再跑 `node scripts/verify-itinerary-pdf.mjs`；先安裝 Playwright Chromium，`PDF_TEST_ORIGIN` 可指定測試網址。相關測試為 `src/__tests__/itineraryPdf*.test.ts*` 及 `src/__tests__/exporters.test.ts`。
