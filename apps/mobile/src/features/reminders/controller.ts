import { z } from 'zod';
import { dateSchema, idSchema } from '@travel-budget/contracts';
import type { DayPlan } from './plan';

export type Owner = { environment: string; accountId: string };
const choiceSchema = z
  .strictObject({
    environment: z.string().min(1),
    accountId: idSchema,
    tripId: idSchema,
    day: dateSchema,
    zone: z.string().min(1),
    widget: z.boolean(),
    lead: z.union([z.literal(5), z.literal(15), z.literal(30)]).nullable(),
    liveUntil: z.number().int().positive().nullable(),
  })
  .refine((choice) => choice.widget || choice.lead !== null || choice.liveUntil !== null);
export type Choice = z.infer<typeof choiceSchema>;
export type Capabilities = {
  alerts: boolean;
  running: boolean;
  live: boolean;
  widget: boolean;
  scheduled: number;
};
export type Device = {
  journeyCapabilities(): Promise<Capabilities>;
  requestJourneyAlerts(): Promise<boolean>;
  syncJourney(json: string, manual: boolean): Promise<void>;
  clearJourney(): Promise<void>;
};
export interface ChoiceStore {
  read(): Promise<string | null>;
  save(value: string): Promise<void>;
  remove(): Promise<void>;
}
export const belongs = (choice: Choice, owner: Owner | null) =>
  !!owner && choice.accountId === owner.accountId && choice.environment === owner.environment;

/** Resolve a generic widget link only against the restored, visible account of the day. */
export function selectedToday(
  selection: Choice | null,
  owner: Owner | null,
  day: string,
  zone: string,
  visible: (scope: Owner, tripId: string) => boolean
): selection is Choice {
  return (
    !!selection &&
    belongs(selection, owner) &&
    selection.day === day &&
    selection.zone === zone &&
    visible(selection, selection.tripId)
  );
}

// Crossing an alert minute is not a schedule change. Removing an inexact alarm here
// could prevent the OS from ever delivering it while the app is open.
function sameSchedule(last: DayPlan | null, next: DayPlan) {
  return (
    last?.locale === next.locale &&
    last.widget === next.widget &&
    last.liveUntil === next.liveUntil &&
    last.entries.length === next.entries.length &&
    next.entries.every((item, i) => {
      const previous = last.entries[i];
      return (
        previous.start === item.start &&
        previous.departure === item.departure &&
        (previous.alert === item.alert ||
          (item.alert === null && previous.alert !== null && previous.alert <= Date.now()))
      );
    })
  );
}

type State = { selection: Choice | null; ready: boolean; failed: boolean };

// There is one system surface per installation. Serialize all replacements and shutdowns.
// Permission prompts are intentionally outside the queue so logout can clear under a prompt.
export class DayController {
  private state: State = { selection: null, ready: false, failed: false };
  private listeners = new Set<() => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private last: DayPlan | null = null;
  private revision = 0;
  constructor(
    readonly device: Device,
    private store: ChoiceStore
  ) {}
  getSnapshot = () => this.state;
  capture() {
    const revision = this.revision;
    return () => revision === this.revision;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(selection: Choice | null, failed = false) {
    this.state = { selection, failed, ready: true };
    this.listeners.forEach((listener) => listener());
  }
  private serial<T>(work: () => Promise<T>) {
    const result = this.tail.then(work, work);
    this.tail = result.catch(() => {});
    return result;
  }
  private async purge(failed = false) {
    this.last = null;
    const result = await Promise.allSettled([this.device.clearJourney(), this.store.remove()]);
    const incomplete = result.some((row) => row.status === 'rejected');
    this.publish(null, failed || incomplete);
    if (incomplete) throw new Error('Unable to clear device reminders');
  }
  restore(owner: Owner | null, day: string, zone: string) {
    const revision = ++this.revision;
    return this.serial(async () => {
      let saved: Choice | null = null;
      try {
        const raw = await this.store.read();
        if (raw) saved = choiceSchema.parse(JSON.parse(raw));
      } catch {
        if (revision === this.revision) await this.purge(true);
        return;
      }
      if (revision !== this.revision) return;
      this.last = null;
      if (saved && belongs(saved, owner) && saved.day === day && saved.zone === zone) {
        this.publish(saved);
      } else {
        // A crash may have left native work without a committed choice.
        await this.purge();
      }
    });
  }
  clear() {
    ++this.revision;
    return this.serial(() => this.purge());
  }
  async apply(selection: Choice, plan: DayPlan, manual: boolean, current: () => boolean) {
    const revision = this.revision;
    return this.serial(async () => {
      if (
        revision !== this.revision ||
        !current() ||
        (!manual && this.state.selection !== selection)
      )
        return false;
      const checked = choiceSchema.parse(selection);
      // Project only clock fields even if a structurally compatible object contains private data.
      const safe: DayPlan = {
        locale: plan.locale,
        widget: checked.widget,
        liveUntil: plan.liveUntil,
        entries: plan.entries.map(({ start, departure, alert }) => ({ start, departure, alert })),
      };
      if (
        checked.widget !== plan.widget ||
        (plan.liveUntil !== null && plan.liveUntil !== checked.liveUntil) ||
        (manual && plan.liveUntil !== checked.liveUntil) ||
        safe.entries.some(
          ({ alert, departure, start }) =>
            alert !== null &&
            (checked.lead === null || alert !== (departure ?? start) - checked.lead * 60000)
        )
      ) {
        throw new Error('Schedule does not match selection');
      }
      if (!manual && sameSchedule(this.last, safe)) return true;
      try {
        // Remove consent before replacing native work. A failed transition cannot
        // resurrect the old trip or become a durable partial registration.
        if (manual) await this.store.remove();
        if (!current() || revision !== this.revision) {
          await this.purge();
          return false;
        }
        await this.device.syncJourney(JSON.stringify(safe), manual);
        if (manual) await this.store.save(JSON.stringify(checked));
        if (!current() || revision !== this.revision) {
          await this.purge();
          return false;
        }
        this.last = safe;
        if (manual || this.state.failed) this.publish(checked);
        return true;
      } catch (error) {
        await this.purge(true);
        throw error;
      }
    });
  }
}
