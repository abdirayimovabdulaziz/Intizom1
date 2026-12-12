import { UserSnapshot, UserSnapshotRecord, TelegramUser } from '../../server/types';

export type SyncStatus =
  | 'idle' // Saqlandi / Sinxronlangan
  | 'saving' // Saqlanmoqda...
  | 'offline' // Internet yo‘q — qurilmada saqlandi
  | 'conflict' // Sinxronizatsiyada ziddiyat
  | 'auth_required' // Kirish talab qilinadi
  | 'unmigrated' // Lokal ma'lumotni bulutga ko'chirish taklif etilmoqda
  | 'rejected' // Server ma'lumotni tekshiruvdan o'tkazmadi — keyingi o'zgarishda qayta uriniladi
  | 'account_switch'; // Qurilmadagi ma'lumot boshqa akkauntniki — tasdiqlanmaguncha sinxronlash to'xtatilgan

export interface ConflictData {
  currentRevision: number;
  serverRecord: UserSnapshotRecord | null;
}

export const STORAGE_KEY_ACCOUNT_ID = 'kunlik_bound_telegram_account_id';
export const STORAGE_KEY_CLOUD_REVISION = 'kunlik_cloud_revision';
/** '1' while this device has local changes the cloud has not confirmed yet. */
export const STORAGE_KEY_LOCAL_DIRTY = 'kunlik_local_unsynced_changes';

export function backupKeyForAccount(accountId: string): string {
  return `kunlik_backup_account_${accountId}`;
}

// ---------------------------------------------------------------------------
// Small pure helpers (unit-tested in src/__tests__/syncLogic.test.ts)
// ---------------------------------------------------------------------------

export function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Returns false when storage is unavailable or full (QuotaExceededError). */
export function safeStorageSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * JSON.stringify with object keys sorted recursively. Postgres JSONB does not keep key order,
 * so a plain JSON.stringify comparison reports a difference for identical data.
 * `undefined` object values are dropped (as JSON does).
 */
export function stableStringify(value: unknown): string {
  const normalize = (v: any): any => {
    if (Array.isArray(v)) return v.map(item => (item === undefined ? null : normalize(item)));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v).sort()) {
        if (v[key] !== undefined) out[key] = normalize(v[key]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

export function createOperationId(prefix = 'op'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof (crypto as any).randomUUID === 'function'
      ? (crypto as any).randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  return `${prefix}-${rand}`;
}

export type StartupSyncDecision =
  | 'import_cloud' // load cloud data into the app (local has nothing unsynced)
  | 'in_sync' // nothing to do
  | 'push_local' // local is a direct continuation of the cloud revision → upload it
  | 'conflict' // both sides changed independently → ask the user
  | 'offer_migration' // cloud empty, local has data
  | 'both_empty';

/**
 * Decides what to do on launch, using the revision this device last synced and whether it has
 * unsynced changes — instead of treating every textual difference as a conflict.
 */
export function decideStartupSync(input: {
  hasCloudRecord: boolean;
  cloudRevision: number;
  localItems: number;
  boundAccountId: string | null;
  currentAccountId: string;
  storedRevision: number | null;
  localDirty: boolean;
  snapshotsEqual: boolean;
}): StartupSyncDecision {
  if (!input.hasCloudRecord) {
    return input.localItems > 0 ? 'offer_migration' : 'both_empty';
  }
  const sameAccount = input.boundAccountId === input.currentAccountId;

  if (input.localItems === 0) {
    // An empty device usually just needs the cloud copy — unless the user deleted everything
    // here and that deletion has not reached the cloud yet (it must not be "undone").
    if (sameAccount && input.storedRevision !== null && input.localDirty) {
      return input.storedRevision === input.cloudRevision ? 'push_local' : 'conflict';
    }
    return 'import_cloud';
  }
  if (input.snapshotsEqual) return 'in_sync';

  if (sameAccount && input.storedRevision !== null) {
    if (input.storedRevision === input.cloudRevision) {
      // Cloud has not moved since our last sync: local is either equal or strictly newer.
      return input.localDirty ? 'push_local' : 'in_sync';
    }
    if (input.storedRevision < input.cloudRevision && !input.localDirty) {
      // Another device advanced the cloud and we have no unsynced edits → take the cloud copy.
      return 'import_cloud';
    }
  }
  return 'conflict';
}

/**
 * Sends raw Telegram initData to backend for HMAC-SHA256 signature verification.
 */
export async function apiAuthenticateTelegram(initData: string): Promise<{
  success: boolean;
  user?: TelegramUser;
  token?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/telegram', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ initData }),
    });

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.error || 'Telegram autentifikatsiyasidan o‘tib bo‘lmadi.' };
    }

    return {
      success: true,
      user: data.user,
      token: data.token,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Tarmoq xatosi.' };
  }
}

/**
 * Requests demo session when testing outside Telegram WebApp.
 */
export async function apiAuthenticateDemo(): Promise<{
  success: boolean;
  user?: TelegramUser;
  token?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/demo-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data.error || 'Demo sessiya ochib bo‘lmadi.' };
    }

    return {
      success: true,
      user: data.user,
      token: data.token,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Tarmoq xatosi.' };
  }
}

/**
 * Checks current server session.
 */
export async function apiFetchCurrentUser(): Promise<TelegramUser | null> {
  try {
    const res = await fetch('/api/auth/me', {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.authenticated ? data.user : null;
  } catch {
    return null;
  }
}

/**
 * Fetches user cloud state record.
 */
export async function apiFetchCloudState(): Promise<{
  success: boolean;
  record: UserSnapshotRecord | null;
  isLiveDatabase?: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/sync/state', {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    });

    if (res.status === 401) {
      return { success: false, record: null, error: 'UNAUTHORIZED' };
    }

    const data = await res.json();
    if (!res.ok) {
      return { success: false, record: null, error: data.error || 'Holatni olib bo‘lmadi.' };
    }

    return {
      success: true,
      record: data.record,
      isLiveDatabase: data.isLiveDatabase,
    };
  } catch (err: any) {
    return { success: false, record: null, error: err?.message || 'Tarmoq xatosi.' };
  }
}

export type SaveApiResponse =
  | { status: 'saved'; record: UserSnapshotRecord }
  | { status: 'idempotent_replay'; record: UserSnapshotRecord }
  | { status: 'conflict'; currentRevision: number; serverRecord: UserSnapshotRecord | null }
  | { status: 'unauthorized' }
  /** 4xx validation refusal: resending the same payload cannot succeed. */
  | { status: 'rejected'; error: string }
  /** Network failure or 5xx: outcome unknown, safe to retry with the same operationId. */
  | { status: 'error'; error: string };

/**
 * Saves user snapshot atomically with optimistic concurrency control.
 */
export async function apiSaveCloudSnapshot(
  params: {
    expectedRevision: number;
    operationId: string;
    snapshot: UserSnapshot;
  },
  options: { keepalive?: boolean } = {}
): Promise<SaveApiResponse> {
  try {
    const body = JSON.stringify(params);
    const res = await fetch('/api/sync/save', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body,
      // keepalive lets the request finish after the Mini App is closed; browsers cap such
      // bodies at 64 KiB, larger snapshots rely on the persisted dirty flag instead.
      keepalive: Boolean(options.keepalive) && body.length < 60000,
    });

    if (res.status === 401) {
      return { status: 'unauthorized' };
    }

    const data = await res.json();

    if (res.status === 409) {
      return {
        status: 'conflict',
        currentRevision: data.currentRevision,
        serverRecord: data.serverRecord,
      };
    }

    if (!res.ok) {
      const error = data.error || 'Saqlashda xatolik yuz berdi.';
      // 429 (rate limit) is transient; other 4xx mean the payload itself was refused.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        return { status: 'rejected', error };
      }
      return { status: 'error', error };
    }

    if (data.status === 'idempotent_replay') {
      return {
        status: 'idempotent_replay',
        record: data.record,
      };
    }

    return {
      status: 'saved',
      record: data.record,
    };
  } catch (err: any) {
    return {
      status: 'error',
      error: err?.message || 'Tarmoq xatosi.',
    };
  }
}
