import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  IUserStateRepository,
  UserSnapshotRecord,
  SaveSnapshotInput,
  SaveSnapshotResult,
} from './types';

/**
 * In-Memory User State Repository.
 * Provides exact atomic optimistic concurrency and idempotency semantics.
 * Used during testing and when live PostgreSQL / Supabase credentials are not yet configured in .env.
 */
export class InMemoryUserStateRepository implements IUserStateRepository {
  private records = new Map<string, UserSnapshotRecord>();

  isLiveDatabase(): boolean {
    return false;
  }

  async get(userId: string): Promise<UserSnapshotRecord | null> {
    const rec = this.records.get(userId);
    if (!rec) return null;
    // Deep clone to prevent accidental outside mutation
    return JSON.parse(JSON.stringify(rec));
  }

  async save(userId: string, input: SaveSnapshotInput): Promise<SaveSnapshotResult> {
    const existing = this.records.get(userId);

    // 1. Existing record
    if (existing) {
      // 1A. Idempotency replay
      if (input.operationId && existing.lastOperationId === input.operationId) {
        return {
          status: 'idempotent_replay',
          isIdempotentReplay: true,
          record: JSON.parse(JSON.stringify(existing)),
        };
      }

      // 1B. Optimistic concurrency conflict check
      if (existing.revision !== input.expectedRevision) {
        return {
          status: 'conflict',
          currentRevision: existing.revision,
          serverRecord: JSON.parse(JSON.stringify(existing)),
        };
      }

      // 1C. Successful atomic update
      const updated: UserSnapshotRecord = {
        userId,
        telegramUsername: input.username || existing.telegramUsername,
        telegramFirstName: input.firstName || existing.telegramFirstName,
        schemaVersion: input.schemaVersion ?? 1,
        revision: existing.revision + 1,
        lastOperationId: input.operationId,
        snapshot: JSON.parse(JSON.stringify(input.snapshot)),
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      };

      this.records.set(userId, updated);
      return {
        status: 'saved',
        record: JSON.parse(JSON.stringify(updated)),
      };
    }

    // 2. New record (initial save for user)
    if (input.expectedRevision !== 0 && input.expectedRevision !== null) {
      return {
        status: 'conflict',
        currentRevision: 0,
        serverRecord: null,
      };
    }

    const created: UserSnapshotRecord = {
      userId,
      telegramUsername: input.username,
      telegramFirstName: input.firstName,
      schemaVersion: input.schemaVersion ?? 1,
      revision: 1,
      lastOperationId: input.operationId,
      snapshot: JSON.parse(JSON.stringify(input.snapshot)),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.records.set(userId, created);
    return {
      status: 'saved',
      record: JSON.parse(JSON.stringify(created)),
    };
  }

  /** Used by the in-memory bot store (dev/test) to find users with reminders. */
  all(): UserSnapshotRecord[] {
    return JSON.parse(JSON.stringify([...this.records.values()]));
  }

  // Helper for test resets
  clear(): void {
    this.records.clear();
  }
}

/**
 * Supabase PostgreSQL User State Repository.
 * Communicates strictly using the Supabase Service Role Key on the server.
 */
export class SupabaseUserStateRepository implements IUserStateRepository {
  private client: SupabaseClient;
  private demoFallbackRepo = new InMemoryUserStateRepository();

  constructor(supabaseUrl: string, serviceRoleKey: string) {
    this.client = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  isLiveDatabase(): boolean {
    return true;
  }

  async get(userId: string): Promise<UserSnapshotRecord | null> {
    // Isolate preview demo user from real PostgreSQL tables
    if (isDemoUserId(userId)) {
      return this.demoFallbackRepo.get(userId);
    }

    const { data, error } = await this.client
      .from('user_snapshots')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw new Error(`Supabase dan ma‘lumot olishda xatolik: ${error.message}`);
    }

    if (!data) return null;

    return {
      userId: data.user_id,
      telegramUsername: data.telegram_username,
      telegramFirstName: data.telegram_first_name,
      schemaVersion: data.schema_version,
      revision: Number(data.revision),
      lastOperationId: data.last_operation_id,
      snapshot: data.snapshot,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }

  async save(userId: string, input: SaveSnapshotInput): Promise<SaveSnapshotResult> {
    // Isolate preview demo user from real PostgreSQL tables
    if (isDemoUserId(userId)) {
      return this.demoFallbackRepo.save(userId, input);
    }

    // Attempt to invoke the atomic PostgreSQL stored procedure first
    const { data: rpcData, error: rpcError } = await this.client.rpc('save_user_snapshot', {
      p_user_id: userId,
      p_expected_revision: input.expectedRevision,
      p_operation_id: input.operationId,
      p_snapshot: input.snapshot,
      p_schema_version: input.schemaVersion || 1,
      p_username: input.username || null,
      p_first_name: input.firstName || null,
    });

    if (rpcError) {
      throw new Error(`save_user_snapshot RPC xatosi: ${rpcError.message || JSON.stringify(rpcError)}`);
    }

    if (!rpcData || typeof rpcData !== 'object') {
      throw new Error('save_user_snapshot RPC dan kutilmagan javob qaytdi.');
    }

    if (rpcData.status === 'idempotent_replay') {
      const raw = rpcData.record;
      if (!raw) {
        throw new Error('save_user_snapshot idempotent_replay holatida kutilgan record mavjud emas.');
      }
      return {
        status: 'idempotent_replay',
        isIdempotentReplay: true,
        record: {
          userId: raw.user_id,
          telegramUsername: raw.telegram_username,
          telegramFirstName: raw.telegram_first_name,
          schemaVersion: raw.schema_version,
          revision: Number(raw.revision),
          lastOperationId: raw.last_operation_id,
          snapshot: raw.snapshot,
          createdAt: raw.created_at,
          updatedAt: raw.updated_at,
        },
      };
    }

    if (rpcData.status === 'conflict') {
      const raw = rpcData.serverRecord;
      return {
        status: 'conflict',
        currentRevision: Number(rpcData.currentRevision ?? 0),
        serverRecord: raw
          ? {
              userId: raw.user_id,
              telegramUsername: raw.telegram_username,
              telegramFirstName: raw.telegram_first_name,
              schemaVersion: raw.schema_version,
              revision: Number(raw.revision),
              lastOperationId: raw.last_operation_id,
              snapshot: raw.snapshot,
              createdAt: raw.created_at,
              updatedAt: raw.updated_at,
            }
          : null,
      };
    }

    if (rpcData.status === 'saved' && rpcData.record) {
      const raw = rpcData.record;
      return {
        status: 'saved',
        record: {
          userId: raw.user_id,
          telegramUsername: raw.telegram_username,
          telegramFirstName: raw.telegram_first_name,
          schemaVersion: raw.schema_version,
          revision: Number(raw.revision),
          lastOperationId: raw.last_operation_id,
          snapshot: raw.snapshot,
          createdAt: raw.created_at,
          updatedAt: raw.updated_at,
        },
      };
    }

    throw new Error(`save_user_snapshot RPC noma'lum status qaytardi: ${rpcData.status}`);
  }
}

/** Demo ids are `demo-…`; real Telegram ids are numeric, so the prefix can never collide. */
export function isDemoUserId(userId: string): boolean {
  return userId.startsWith('demo-');
}

let repositoryInstance: IUserStateRepository | null = null;

export function getRepository(): IUserStateRepository {
  if (repositoryInstance) return repositoryInstance;

  const isProd = process.env.NODE_ENV === 'production';
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (supabaseUrl && serviceRoleKey && !supabaseUrl.includes('MY_SUPABASE')) {
    try {
      repositoryInstance = new SupabaseUserStateRepository(supabaseUrl, serviceRoleKey);
      console.log('✅ [Repository] Supabase PostgreSQL repository muvaffaqiyatli ulandi.');
      return repositoryInstance;
    } catch (e: any) {
      if (isProd) {
        throw new Error(`[FATAL DATABASE ERROR] Production muhitida Supabase PostgreSQL ga ulanib bo‘lmadi: ${e?.message}`);
      }
      console.warn('⚠️ [Repository] Supabase ulanishida xatolik, in-memory repository ishlatiladi (faqat dev/test):', e?.message);
    }
  }

  // In production, fallback to in-memory repository is strictly forbidden
  if (isProd) {
    throw new Error(
      '[FATAL CONFIG] Production muhitida SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY to‘liq sozlanishi shart! In-Memory fallback productionda qat‘iyan taqiqlangan.'
    );
  }

  console.log('ℹ️ [Repository] Supabase ma‘lumotlari topilmadi. In-Memory transactional repository ishlatilmoqda (faqat dev/test rejimida).');
  repositoryInstance = new InMemoryUserStateRepository();
  return repositoryInstance;
}

export function setTestRepository(repo: IUserStateRepository | null): void {
  repositoryInstance = repo;
}
