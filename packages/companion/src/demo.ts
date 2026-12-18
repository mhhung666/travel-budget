import { budgetPace, journeyConnections } from '@travel-budget/contracts';

export const demoSteps = ['route', 'ticket', 'expense', 'summary'] as const;
export const demoNext = ['show', 'record', 'confirm'] as const;
type DemoState = {
  step: 0 | 1 | 2 | 3;
  mode: 'metro' | 'walk';
  split: 'two' | 'solo';
};
export const initialDemo: Readonly<DemoState> = { step: 0, mode: 'metro', split: 'two' };
export type DemoAction = 'back' | 'next' | 'reset' | DemoState['mode'] | DemoState['split'];

/** Ephemeral example. Never use trip IDs, profile data or the real draft queue. */
export function demoReducer(state: Readonly<DemoState>, action: DemoAction): DemoState {
  switch (action) {
    case 'reset':
      return initialDemo;
    case 'back':
      return { ...state, step: ([0, 0, 1, 2] as const)[state.step] };
    case 'next':
      return { ...state, step: ([1, 2, 3, 3] as const)[state.step] };
    case 'walk':
    case 'metro':
      return state.step === 0 ? { ...state, mode: action } : state;
    case 'solo':
    case 'two':
      return state.step === 2 ? { ...state, split: action } : state;
  }
}

export function demoJourney(state: Readonly<DemoState>, from: string, title: string) {
  const time = '14:00';
  const connection = journeyConnections([
    { id: 'from', title: from, time: '11:45', endTime: '13:25', endDayOffset: 0 },
    {
      id: 'next',
      title,
      time,
      endTime: null,
      travelTime: {
        mode: state.mode,
        minutes: state.mode === 'metro' ? 25 : 40,
      },
    },
  ]).get('next');
  const amount = 4200;
  const share = state.split === 'two' ? amount / 2 : amount;
  const budget = (extra: number) =>
    budgetPace({
      total: 60000,
      spent: 42000 + extra,
      startDate: '2026-04-01',
      endDate: '2026-04-05',
      day: '2026-04-03',
    });
  const after = budget(share);
  return {
    time,
    connection,
    code: 'DEMO 0314',
    amount,
    share,
    today: 1200 + share,
    remaining: after.remaining!,
    before: budget(0).calendar!.perDay!,
    perDay: after.calendar!.perDay!,
  };
}
