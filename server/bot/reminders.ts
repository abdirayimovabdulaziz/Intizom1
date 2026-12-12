import type { IUserStateRepository, UserSnapshot } from '../types';
import type { IBotStore, ReminderKey, ReminderKind, ReminderSettings } from './store';
import type { Habit, Task } from '../../src/types';
import {
  addDaysToYMD,
  getDateStringInTimezone,
  getDayOfWeekFromYMD,
  getTimeStringInTimezone,
  validateTimeHHMM,
} from '../../src/utils/domainCalculations';
import { formatMoney } from '../../src/utils/uzbekNlp';
import { clip, escapeHtml, openAppButton, TelegramClient } from './telegramApi';

/** A reminder missed by the scheduler is still sent this many minutes late, then dropped. */
export const REMINDER_WINDOW_MINUTES = 30;

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Reminders whose time has come (at most REMINDER_WINDOW_MINUTES ago) on the user's own clock. */
export function dueReminders(
  settings: ReminderSettings,
  now: Date
): Array<{ kind: ReminderKind; localDate: string }> {
  if (settings.botReminders === false) return [];
  const today = getDateStringInTimezone(now, settings.timezone);
  const nowMinutes = toMinutes(getTimeStringInTimezone(now, settings.timezone));

  const due: Array<{ kind: ReminderKind; localDate: string }> = [];
  const times: Array<[ReminderKind, string]> = [
    ['morning', settings.morningTime],
    ['evening', settings.eveningTime],
  ];
  for (const [kind, time] of times) {
    if (typeof time !== 'string' || !validateTimeHHMM(time)) continue;
    const target = toMinutes(time);
    const lateBy = (nowMinutes - target + 1440) % 1440;
    if (lateBy >= REMINDER_WINDOW_MINUTES) continue;
    // 23:50 sent at 00:05 still belongs to the day that has just ended.
    due.push({ kind, localDate: nowMinutes >= target ? today : addDaysToYMD(today, -1) });
  }
  return due;
}

const MAX_LIST = 10;
const isOpen = (t: Task) => !t.isArchived && (t.status === 'pending' || t.status === 'postponed');
const tasksOn = (s: UserSnapshot, date: string) =>
  s.tasks.filter(t => t.date === date && t.status !== 'cancelled' && !t.isArchived);

/** Same rule as the home screen (TabBoshSahifa). */
function habitsOn(s: UserSnapshot, date: string): Habit[] {
  const day = getDayOfWeekFromYMD(date);
  return s.habits.filter(h => !h.isArchived && (h.frequency !== 'specific_days' || h.daysOfWeek?.includes(day)));
}

function bulletList(lines: string[]): string {
  const shown = lines.slice(0, MAX_LIST).map(l => `• ${l}`);
  if (lines.length > MAX_LIST) shown.push(`… va yana ${lines.length - MAX_LIST} ta`);
  return shown.join('\n');
}

/** Returns null when there is nothing worth a message. */
export function buildReminderText(kind: ReminderKind, snapshot: UserSnapshot, date: string): string | null {
  const name = escapeHtml(clip(snapshot.settings?.name || 'Foydalanuvchi', 40));
  const habits = habitsOn(snapshot, date);
  const todays = tasksOn(snapshot, date);

  if (kind === 'morning') {
    const open = todays.filter(isOpen).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    const openHabits = habits.filter(h => !h.history?.[date]?.completed);
    const overdue = snapshot.tasks.filter(t => isOpen(t) && t.date < date).length;
    if (open.length === 0 && openHabits.length === 0 && overdue === 0) return null;

    const parts = [`🌅 <b>Xayrli tong, ${name}!</b>`];
    if (open.length > 0) {
      const lines = open.map(
        t => `${t.time ? `${t.time} ` : ''}${t.category === 'uchrashuv' ? '🤝 ' : ''}${escapeHtml(clip(t.title, 80))}`
      );
      parts.push(`📌 <b>Bugungi vazifalar: ${open.length} ta</b>\n${bulletList(lines)}`);
    } else {
      parts.push('📌 Bugunga vazifa belgilanmagan.');
    }
    if (openHabits.length > 0) {
      const lines = openHabits.map(h => {
        const detail = [h.dosage, h.timeSlot].filter(Boolean).join(', ');
        return escapeHtml(clip(h.title, 80) + (detail ? ` (${clip(detail, 40)})` : ''));
      });
      parts.push(`🔁 <b>Odatlar: ${openHabits.length} ta</b>\n${bulletList(lines)}`);
    }
    if (overdue > 0) parts.push(`⚠️ Muddati o'tgan vazifalar: ${overdue} ta`);
    return parts.join('\n\n');
  }

  const expenses = snapshot.expenses.filter(e => e.date === date && !e.isArchived);
  if (todays.length === 0 && habits.length === 0 && expenses.length === 0) return null;

  const open = todays.filter(isOpen);
  const lines = [`✅ Bajarilgan vazifalar: ${todays.filter(t => t.status === 'completed').length}/${todays.length}`];
  if (habits.length > 0) {
    lines.push(`🔁 Bajarilgan odatlar: ${habits.filter(h => h.history?.[date]?.completed).length}/${habits.length}`);
  }
  const sums = (['UZS', 'USD'] as const)
    .map(cur => ({
      cur,
      sum: expenses.filter(e => (e.currency || 'UZS') === cur).reduce((s, e) => s + e.amount, 0),
    }))
    .filter(x => x.sum > 0)
    .map(x => formatMoney(x.sum, x.cur));
  lines.push(`💰 Xarajatlar: ${sums.length > 0 ? sums.join(' + ') : "yo'q"}`);

  const parts = [`🌙 <b>Kun yakuni, ${name}</b>`, lines.join('\n')];
  if (open.length > 0) {
    parts.push(`⏳ <b>Bajarilmay qoldi:</b>\n${bulletList(open.map(t => escapeHtml(clip(t.title, 80))))}`);
  }
  const tomorrow = tasksOn(snapshot, addDaysToYMD(date, 1)).filter(isOpen).length;
  if (tomorrow > 0) parts.push(`📅 Ertaga: ${tomorrow} ta vazifa`);
  return parts.join('\n\n');
}

export interface ReminderRunSummary {
  due: number;
  sent: number;
  skipped: number;
  blocked: number;
  failed: number;
  /** Returned to the queue; the next cron run tries them again while the window is open. */
  retryLater: number;
}

export interface ReminderRunDeps {
  store: IBotStore;
  repo: IUserStateRepository;
  telegram: TelegramClient;
  appUrl: string;
  now?: Date;
  /** Stop starting new batches after this long; the next run continues. */
  budgetMs?: number;
  /** Telegram allows about 30 messages per second in total. */
  batchSize?: number;
  batchIntervalMs?: number;
}

export async function runReminders(deps: ReminderRunDeps): Promise<ReminderRunSummary> {
  const { store, repo, telegram, appUrl } = deps;
  const now = deps.now ?? new Date();
  const batchSize = deps.batchSize ?? 25;
  const startedAt = Date.now();
  const summary: ReminderRunSummary = { due: 0, sent: 0, skipped: 0, blocked: 0, failed: 0, retryLater: 0 };

  const due: ReminderKey[] = (await store.listReminderUsers()).flatMap(u =>
    dueReminders(u.settings, now).map(d => ({ userId: u.userId, ...d }))
  );
  summary.due = due.length;
  let rateLimited = false;

  const deliver = async (key: ReminderKey): Promise<void> => {
    let text: string | null;
    try {
      const snapshot = (await repo.get(key.userId))?.snapshot;
      text =
        snapshot && snapshot.settings?.botReminders !== false
          ? buildReminderText(key.kind, snapshot, key.localDate)
          : null;
    } catch (e: any) {
      // Nothing was sent yet, so it is safe to let the next run try again.
      console.error('Reminder data error:', e?.message);
      summary.retryLater += 1;
      await store.releaseReminder(key);
      return;
    }
    if (text === null) {
      summary.skipped += 1;
      await store.finishReminder(key, 'skipped');
      return;
    }

    const res = await telegram.call('sendMessage', {
      chat_id: key.userId,
      text,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[openAppButton(appUrl)]] },
    });
    if (res.ok === true) {
      summary.sent += 1;
      await store.finishReminder(key, 'sent');
    } else if (res.reason === 'blocked') {
      summary.blocked += 1;
      await store.setBlocked(key.userId, true);
      await store.finishReminder(key, 'blocked');
    } else if (res.reason === 'rate_limited') {
      rateLimited = true;
      summary.retryLater += 1;
      await store.releaseReminder(key);
    } else {
      // "unknown" may have been delivered: losing one reminder is better than sending it twice.
      summary.failed += 1;
      console.error('Reminder not confirmed by Telegram:', res.reason, res.description);
      await store.finishReminder(key, 'failed');
    }
  };

  for (let i = 0; i < due.length; i += batchSize) {
    if (rateLimited || Date.now() - startedAt > (deps.budgetMs ?? 45_000)) break;
    const batchStart = Date.now();
    const claimed = await store.claimReminders(due.slice(i, i + batchSize));
    const results = await Promise.allSettled(claimed.map(deliver));
    for (const r of results) {
      // A bookkeeping failure leaves the reservation in place, so nothing is sent twice.
      if (r.status === 'rejected') console.error('Reminder bookkeeping error:', r.reason?.message);
    }
    const wait = (deps.batchIntervalMs ?? 1000) - (Date.now() - batchStart);
    if (claimed.length > 0 && i + batchSize < due.length && wait > 0) {
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
  return summary;
}
