import type { AppLocale } from './messages';
export const activityExpenseMessages = {
  zh: {
    record: '記一筆',
    spending: '全團 {amount} · {count} 筆',
    linked: '關聯活動 · {title}',
    missing: '找不到原活動，請重新整理行程或另記一筆。',
    detach: '解除關聯',
    recordFor: '從活動記一筆 · {title}',
  },
  'zh-CN': {
    record: '记一笔',
    spending: '全团 {amount} · {count} 笔',
    linked: '关联活动 · {title}',
    missing: '找不到原活动，请刷新行程或另记一笔。',
    detach: '解除关联',
    recordFor: '从活动记一笔 · {title}',
  },
  en: {
    record: 'Add expense',
    spending: 'Group total {amount} · {count, plural, one {# expense} other {# expenses}}',
    linked: 'Activity · {title}',
    missing: 'Activity unavailable. Refresh the itinerary or add a separate expense.',
    detach: 'Unlink activity',
    recordFor: 'Add expense for {title}',
  },
  jp: {
    record: '支出を追加',
    spending: '全員の合計 {amount} · {count} 件',
    linked: '関連する予定 · {title}',
    missing: '元の予定が見つかりません。旅程を更新するか、別の支出を追加してください。',
    detach: '関連付けを解除',
    recordFor: '{title} の支出を追加',
  },
} satisfies Record<AppLocale, Record<string, string>>;
