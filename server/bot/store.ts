import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getRepository, InMemoryUserStateRepository } from '../repository';
import type { UserSettings } from '../../src/types';

export type ReminderKind = 'morning' | 'evening';
export type ReminderStatus = 'sent' | 'skipped' | 'blocked' | 'failed';

export interface ReminderKey {
  userId: string;
  kind: ReminderKind;
  /** The user's own calendar day the reminder belongs to (YYYY-MM-DD). */
  localDate: string;
}

export type ReminderSettings = Pick<UserSettings, 'timezone' | 'morningTime' | 'eveningTime'> & {
  botReminders?: boolean;
};

export interface ReminderUser {
  userId: string;
  settings: ReminderSettings;
}

export interface IBotStore {
  /** Real users with reminders switched on who have not blocked the bot. */
  listReminderUsers(): Promise<ReminderUser[]>;
  /**
   * Atomically reserves reminders and returns only those reserved by THIS call. A reminder is
   * reserved before it is sent, so two overlapping cron runs can never send the same one.
   */
  claimReminders(keys: ReminderKey[]): Promise<ReminderKey[]>;
  finishReminder(key: ReminderKey, status: ReminderStatus): Promise<void>;
  /** Gives a reservation back. Only for reminders that were certainly NOT delivered. */
  releaseReminder(key: ReminderKey): Promise<void>;
  setBlocked(userId: string, blocked: boolean): Promise<void>;
}

const isRealUserId = (id: string) => /^\d+$/.test(id);
const keyOf = (k: ReminderKey) => `${k.userId}|${k.kind}|${k.localDate}`;

/** Development / tests only. */
export class InMemoryBotStore implements IBotStore {
  readonly log = new Map<string, ReminderStatus | 'sending'>();
  readonly blocked = new Set<string>();

  constructor(private repo: InMemoryUserStateRepository) {}

  async listReminderUsers(): Promise<ReminderUser[]> {
    return this.repo
      .all()
      .filter(r => isRealUserId(r.userId) && !this.blocked.has(r.userId))
      .filter(r => r.snapshot.settings && r.snapshot.settings.botReminders !== false)
      .map(r => ({ userId: r.userId, settings: r.snapshot.settings! }));
  }

  async claimReminders(keys: ReminderKey[]): Promise<ReminderKey[]> {
    return keys.filter(k => {
      if (this.log.has(keyOf(k))) return false;
      this.log.set(keyOf(k), 'sending');
      return true;
    });
  }

  async finishReminder(key: ReminderKey, status: ReminderStatus): Promise<void> {
    this.log.set(keyOf(key), status);
  }

  async releaseReminder(key: ReminderKey): Promise<void> {
    if (this.log.get(keyOf(key)) === 'sending') this.log.delete(keyOf(key));
  }

  async setBlocked(userId: string, blocked: boolean): Promise<void> {
    if (blocked) this.blocked.add(userId);
    else this.blocked.delete(userId);
  }
}

const PAGE_SIZE = 500;

/** Tables and the list function come from supabase/migrations/20261212_telegram_bot.sql. */
export class SupabaseBotStore implements IBotStore {
  private client: SupabaseClient;

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async listReminderUsers(): Promise<ReminderUser[]> {
    const users: ReminderUser[] = [];
    let after = '';
    for (;;) {
      const { data, error } = await this.client.rpc('list_reminder_users', { p_after: after, p_limit: PAGE_SIZE });
      if (error) throw new Error(`list_reminder_users: ${error.message}`);
      const rows = (data || []) as any[];
      for (const r of rows) {
        users.push({
          userId: r.user_id,
          settings: { timezone: r.timezone, morningTime: r.morning_time, eveningTime: r.evening_time },
        });
      }
      if (rows.length < PAGE_SIZE) return users;
      after = rows[rows.length - 1].user_id;
    }
  }

  async claimReminders(keys: ReminderKey[]): Promise<ReminderKey[]> {
    if (keys.length === 0) return [];
    // INSERT ... ON CONFLICT DO NOTHING RETURNING: only the rows this call inserted come back.
    const { data, error } = await this.client
      .from('reminder_log')
      .upsert(
        keys.map(k => ({ user_id: k.userId, kind: k.kind, local_date: k.localDate })),
        { onConflict: 'user_id,kind,local_date', ignoreDuplicates: true }
      )
      .select('user_id, kind, local_date');
    if (error) throw new Error(`reminder_log claim: ${error.message}`);
    return (data || []).map((r: any) => ({ userId: r.user_id, kind: r.kind, localDate: r.local_date }));
  }

  async finishReminder(key: ReminderKey, status: ReminderStatus): Promise<void> {
    const { error } = await this.client
      .from('reminder_log')
      .update({ status })
      .match({ user_id: key.userId, kind: key.kind, local_date: key.localDate });
    if (error) throw new Error(`reminder_log update: ${error.message}`);
  }

  async releaseReminder(key: ReminderKey): Promise<void> {
    const { error } = await this.client
      .from('reminder_log')
      .delete()
      .match({ user_id: key.userId, kind: key.kind, local_date: key.localDate, status: 'sending' });
    if (error) throw new Error(`reminder_log release: ${error.message}`);
  }

  async setBlocked(userId: string, blocked: boolean): Promise<void> {
    const { error } = await this.client
      .from('bot_chats')
      .upsert({ user_id: userId, blocked_at: blocked ? new Date().toISOString() : null }, { onConflict: 'user_id' });
    if (error) throw new Error(`bot_chats: ${error.message}`);
  }
}

let instance: IBotStore | null = null;

export function getBotStore(): IBotStore {
  if (instance) return instance;
  const repo = getRepository(); // throws in production when Supabase is not configured
  instance =
    repo instanceof InMemoryUserStateRepository
      ? new InMemoryBotStore(repo)
      : new SupabaseBotStore(process.env.SUPABASE_URL!.trim(), process.env.SUPABASE_SERVICE_ROLE_KEY!.trim());
  return instance;
}

export function setTestBotStore(store: IBotStore | null): void {
  instance = store;
}
