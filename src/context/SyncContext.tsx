import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import {
  SyncStatus,
  ConflictData,
  STORAGE_KEY_ACCOUNT_ID,
  STORAGE_KEY_CLOUD_REVISION,
  STORAGE_KEY_LOCAL_DIRTY,
  apiAuthenticateTelegram,
  apiAuthenticateDemo,
  apiFetchCurrentUser,
  apiFetchCloudState,
  apiSaveCloudSnapshot,
  backupKeyForAccount,
  createOperationId,
  decideStartupSync,
  safeStorageGet,
  safeStorageRemove,
  safeStorageSet,
  stableStringify,
} from '../services/syncService';
import { TelegramUser, UserSnapshot, UserSnapshotRecord } from '../../server/types';
import { useApp, STORAGE_KEY_AUTO_BACKUP } from './AppContext';

interface SyncContextType {
  syncStatus: SyncStatus;
  cloudRevision: number | null;
  user: TelegramUser | null;
  isLiveDatabase: boolean;
  conflictData: ConflictData | null;
  isMigrationModalOpen: boolean;
  isConflictModalOpen: boolean;
  isAccountSwitchModalOpen: boolean;
  switchedPreviousUser: string | null;
  triggerSyncNow: () => Promise<void>;
  resolveConflictWithCloud: () => Promise<void>;
  resolveConflictWithLocal: () => Promise<void>;
  confirmMigrationToCloud: () => Promise<void>;
  closeConflictModal: () => void;
  closeMigrationModal: () => void;
  dismissAccountSwitchNotice: () => Promise<void>;
}

const SyncContext = createContext<SyncContextType | undefined>(undefined);

/** A save that failed on the network: retried with the SAME operationId so the server can replay it. */
interface PendingRetry {
  operationId: string;
  expectedRevision: number;
  snapshot: UserSnapshot;
}

export const SyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    tasks,
    habits,
    goals,
    expenses,
    activities,
    settings,
    importDataFromJson,
    exportAllDataAsJson,
    clearChatHistory,
  } = useApp();

  const [syncStatus, setSyncStatusState] = useState<SyncStatus>('auth_required');
  const [cloudRevision, setCloudRevisionState] = useState<number | null>(() => {
    const saved = safeStorageGet(STORAGE_KEY_CLOUD_REVISION);
    return saved !== null && saved !== '' && Number.isFinite(Number(saved)) ? Number(saved) : null;
  });
  const [user, setUserState] = useState<TelegramUser | null>(null);
  const [isLiveDatabase, setIsLiveDatabase] = useState(false);
  const [conflictData, setConflictData] = useState<ConflictData | null>(null);

  const [isMigrationModalOpen, setIsMigrationModalOpen] = useState(false);
  const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);
  const [isAccountSwitchModalOpen, setIsAccountSwitchModalOpen] = useState(false);
  const [switchedPreviousUser, setSwitchedPreviousUser] = useState<string | null>(null);

  // Latest domain data (updated every render; read by async code to avoid stale closures)
  const dataRef = useRef({ tasks, habits, goals, expenses, activities, settings });
  dataRef.current = { tasks, habits, goals, expenses, activities, settings };

  // Latest AppContext functions (the init effect runs once, so it must not capture the first render's copies)
  const importRef = useRef(importDataFromJson);
  importRef.current = importDataFromJson;
  const exportRef = useRef(exportAllDataAsJson);
  exportRef.current = exportAllDataAsJson;
  const clearChatRef = useRef(clearChatHistory);
  clearChatRef.current = clearChatHistory;

  // Sync bookkeeping lives in refs that are updated SYNCHRONOUSLY, so a save chained right
  // after another one already sees the new revision (state would only update on re-render).
  const cloudRevisionRef = useRef<number | null>(cloudRevision);
  const syncStatusRef = useRef<SyncStatus>(syncStatus);
  const userRef = useRef<TelegramUser | null>(null);

  const isSavingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const retryCountRef = useRef(0);
  const pendingRetryRef = useRef<PendingRetry | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialLoadDoneRef = useRef(false);
  /** Stable JSON of the last snapshot known to be identical to the cloud copy. */
  const lastSyncedJsonRef = useRef<string | null>(null);
  /** Set right before importing cloud data: the next data render is adopted as "in sync". */
  const adoptNextSnapshotRef = useRef(false);
  /** Local item count when the app started; a different count after the cloud fetch = edits made meanwhile. */
  const itemsAtStartRef = useRef<number | null>(null);
  /** The data effect has run once (the mount render); later runs before load completes are user edits. */
  const firstDataRenderSeenRef = useRef(false);
  const changedDuringLoadRef = useRef(false);

  const setStatus = useCallback((s: SyncStatus) => {
    syncStatusRef.current = s;
    setSyncStatusState(s);
  }, []);

  const setUser = useCallback((u: TelegramUser | null) => {
    userRef.current = u;
    setUserState(u);
  }, []);

  const commitRevision = useCallback((rev: number, accountId?: string) => {
    cloudRevisionRef.current = rev;
    setCloudRevisionState(rev);
    safeStorageSet(STORAGE_KEY_CLOUD_REVISION, String(rev));
    if (accountId) safeStorageSet(STORAGE_KEY_ACCOUNT_ID, accountId);
  }, []);

  const setDirty = useCallback((dirty: boolean) => {
    if (dirty) safeStorageSet(STORAGE_KEY_LOCAL_DIRTY, '1');
    else safeStorageRemove(STORAGE_KEY_LOCAL_DIRTY);
  }, []);

  const getCurrentSnapshot = useCallback((): UserSnapshot => {
    const d = dataRef.current;
    return {
      tasks: d.tasks,
      habits: d.habits,
      goals: d.goals,
      expenses: d.expenses,
      activities: d.activities,
      settings: d.settings,
    };
  }, []);

  const getLocalItemsCount = useCallback((): number => {
    const d = dataRef.current;
    return d.tasks.length + d.habits.length + d.goals.length + d.expenses.length + d.activities.length;
  }, []);

  /** Imports a cloud snapshot, validating against the SNAPSHOT's own timezone. Returns false if rejected. */
  const importSnapshot = useCallback((snapshot: UserSnapshot | Record<string, unknown>): boolean => {
    const tz = (snapshot as any)?.settings?.timezone;
    adoptNextSnapshotRef.current = true;
    const result = importRef.current(JSON.stringify(snapshot), {
      timezone: typeof tz === 'string' ? tz : undefined,
    });
    if (!result.success) {
      adoptNextSnapshotRef.current = false;
      console.warn('Cloud snapshot import rejected:', result.message);
      return false;
    }
    return true;
  }, []);

  const openConflict = useCallback(
    (data: ConflictData) => {
      setConflictData(data);
      setStatus('conflict');
      setIsConflictModalOpen(true);
    },
    [setStatus]
  );

  // Atomic sequential save
  const executeSave = useCallback(async (opts: { keepalive?: boolean } = {}): Promise<void> => {
    const currentUser = userRef.current;
    const currentStatus = syncStatusRef.current;

    if (!currentUser) return;
    if (currentStatus === 'conflict' || currentStatus === 'unmigrated' || currentStatus === 'account_switch') return;
    if (isSavingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    // Retry of a request whose outcome is unknown: same operationId + same payload, so if the
    // server already committed it we get an idempotent replay instead of a false conflict.
    const retry = pendingRetryRef.current;
    const attempt: PendingRetry =
      retry && retry.expectedRevision === (cloudRevisionRef.current ?? 0)
        ? retry
        : {
            operationId: createOperationId('op'),
            expectedRevision: cloudRevisionRef.current ?? 0,
            snapshot: getCurrentSnapshot(),
          };
    pendingRetryRef.current = null;

    isSavingRef.current = true;
    setStatus('saving');

    let res: Awaited<ReturnType<typeof apiSaveCloudSnapshot>>;
    try {
      res = await apiSaveCloudSnapshot(attempt, { keepalive: opts.keepalive });
    } catch {
      res = { status: 'error', error: 'network' };
    }
    isSavingRef.current = false;

    if (res.status === 'saved' || res.status === 'idempotent_replay') {
      retryCountRef.current = 0;
      commitRevision(res.record.revision, currentUser.id);
      lastSyncedJsonRef.current = stableStringify(attempt.snapshot);
      const stillDirty = stableStringify(getCurrentSnapshot()) !== lastSyncedJsonRef.current;
      setDirty(stillDirty);
      setStatus('idle');

      // Anything changed while the request was in flight (or the replayed payload was older)?
      if (pendingSaveRef.current || stillDirty) {
        pendingSaveRef.current = false;
        if (stillDirty) void executeSave();
      }
    } else if (res.status === 'conflict') {
      pendingSaveRef.current = false;
      openConflict({ currentRevision: res.currentRevision, serverRecord: res.serverRecord });
    } else if (res.status === 'unauthorized') {
      pendingSaveRef.current = false;
      setStatus('auth_required');
    } else if (res.status === 'rejected') {
      // The server refused the data itself (validation). Retrying the same payload cannot help.
      pendingSaveRef.current = false;
      console.warn('Cloud save rejected by server validation:', res.error);
      setStatus('rejected');
    } else {
      // Network / 5xx: outcome unknown → remember the attempt and retry it with backoff.
      pendingRetryRef.current = attempt;
      setStatus('offline');
      if (retryCountRef.current < 3) {
        retryCountRef.current += 1;
        const delay = Math.pow(2, retryCountRef.current) * 1000;
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (navigator.onLine && userRef.current) void executeSave();
        }, delay);
      }
    }
  }, [commitRevision, getCurrentSnapshot, openConflict, setDirty, setStatus]);

  const flushPendingSave = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      void executeSave({ keepalive: true });
    }
  }, [executeSave]);

  // Track local changes: mark dirty (persisted, so the next launch knows) and debounce a save.
  useEffect(() => {
    if (!isInitialLoadDoneRef.current) {
      // Still authenticating / fetching the cloud copy. The first run is just the mount render;
      // any later run means the user edited something meanwhile — remember it so the startup
      // decision does not treat local data as untouched.
      if (firstDataRenderSeenRef.current) changedDuringLoadRef.current = true;
      firstDataRenderSeenRef.current = true;
      return;
    }

    const json = stableStringify(getCurrentSnapshot());
    if (adoptNextSnapshotRef.current) {
      // This render is the result of importing cloud data → identical to the cloud copy.
      adoptNextSnapshotRef.current = false;
      lastSyncedJsonRef.current = json;
      setDirty(false);
      return;
    }
    if (json === lastSyncedJsonRef.current) return;

    setDirty(true);
    if (!userRef.current) return;
    const status = syncStatusRef.current;
    if (status === 'conflict' || status === 'unmigrated' || status === 'account_switch') return;

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void executeSave();
    }, 600);
  }, [tasks, habits, goals, expenses, activities, settings, executeSave, getCurrentSnapshot, setDirty]);

  // Loads the authenticated user's cloud state and reconciles it with local data.
  const reconcileWithCloud = useCallback(
    async (authUser: TelegramUser, isMounted: () => boolean, forceTreatLocalAsForeign = false) => {
      const cloudState = await apiFetchCloudState();
      if (!isMounted()) return;

      if (cloudState.isLiveDatabase !== undefined) setIsLiveDatabase(cloudState.isLiveDatabase);

      if (!cloudState.success) {
        setStatus('offline');
        return;
      }

      const record = cloudState.record;
      // Re-read local data AFTER the network round-trip: the user may have added items meanwhile.
      const localItems = forceTreatLocalAsForeign ? 0 : getLocalItemsCount();
      const editedWhileLoading =
        !forceTreatLocalAsForeign && itemsAtStartRef.current !== null && localItems !== itemsAtStartRef.current;
      const decision = decideStartupSync({
        hasCloudRecord: Boolean(record && record.snapshot),
        cloudRevision: record?.revision ?? 0,
        localItems,
        boundAccountId: safeStorageGet(STORAGE_KEY_ACCOUNT_ID),
        currentAccountId: authUser.id,
        storedRevision: cloudRevisionRef.current,
        localDirty:
          safeStorageGet(STORAGE_KEY_LOCAL_DIRTY) === '1' ||
          editedWhileLoading ||
          (!forceTreatLocalAsForeign && changedDuringLoadRef.current),
        snapshotsEqual:
          Boolean(record && record.snapshot) &&
          stableStringify(getCurrentSnapshot()) === stableStringify(record!.snapshot),
      });

      switch (decision) {
        case 'import_cloud': {
          if (localItems > 0) {
            // Replacing non-empty local data: keep an on-device copy first.
            safeStorageSet(
              STORAGE_KEY_AUTO_BACKUP,
              JSON.stringify({ savedAt: new Date().toISOString(), reason: 'before_cloud_import', snapshot: getCurrentSnapshot() })
            );
          }
          if (importSnapshot(record!.snapshot)) {
            commitRevision(record!.revision, authUser.id);
            setStatus('idle');
          } else {
            // Never let an un-importable cloud copy be silently overwritten: ask the user.
            // The revision is NOT persisted, so a later launch cannot mistake local data for "newer".
            openConflict({ currentRevision: record!.revision, serverRecord: record! });
          }
          return;
        }
        case 'in_sync': {
          commitRevision(record!.revision, authUser.id);
          lastSyncedJsonRef.current = stableStringify(getCurrentSnapshot());
          setDirty(false);
          setStatus('idle');
          return;
        }
        case 'push_local': {
          commitRevision(record!.revision, authUser.id);
          setStatus('idle');
          void executeSave();
          return;
        }
        case 'conflict': {
          // Do NOT persist the cloud revision while the conflict is unresolved: if the user closes
          // the app, the next launch must still see a conflict instead of "push local".
          openConflict({ currentRevision: record!.revision, serverRecord: record! });
          return;
        }
        case 'offer_migration': {
          commitRevision(0);
          setStatus('unmigrated');
          setIsMigrationModalOpen(true);
          return;
        }
        case 'both_empty':
        default: {
          commitRevision(0, authUser.id);
          lastSyncedJsonRef.current = null;
          setStatus('idle');
          return;
        }
      }
    },
    [commitRevision, executeSave, getCurrentSnapshot, getLocalItemsCount, importSnapshot, openConflict, setDirty, setStatus]
  );

  // Initial authentication & cloud reconciliation
  useEffect(() => {
    let mounted = true;
    const isMounted = () => mounted;

    async function initAuthAndSync() {
      itemsAtStartRef.current = getLocalItemsCount();
      try {
        let authUser: TelegramUser | null = null;

        const rawInitData = window.Telegram?.WebApp?.initData;
        if (rawInitData && rawInitData.trim()) {
          const authRes = await apiAuthenticateTelegram(rawInitData);
          if (authRes.success && authRes.user) authUser = authRes.user;
        }

        if (!authUser) {
          const me = await apiFetchCurrentUser();
          if (me) {
            authUser = me;
          } else {
            const demoRes = await apiAuthenticateDemo();
            if (demoRes.success && demoRes.user) authUser = demoRes.user;
          }
        }

        if (!mounted) return;

        if (!authUser) {
          setStatus('auth_required');
          return;
        }

        setUser(authUser);

        // Account isolation: local data belongs to another Telegram account.
        const boundAccountId = safeStorageGet(STORAGE_KEY_ACCOUNT_ID);
        // A dev/preview restart issues a fresh demo id for the same browser: that is not another person.
        const isSameDemoBrowser = Boolean(authUser.isDemo && boundAccountId?.startsWith('demo-'));
        if (isSameDemoBrowser && boundAccountId !== authUser.id) {
          safeStorageSet(STORAGE_KEY_ACCOUNT_ID, authUser.id);
        } else if (boundAccountId && boundAccountId !== authUser.id && getLocalItemsCount() > 0) {
          // Pause ALL syncing until the user confirms, so the previous account's data can never
          // be pushed into this account.
          setStatus('account_switch');
          setSwitchedPreviousUser(boundAccountId);
          setIsAccountSwitchModalOpen(true);
          return;
        }

        await reconcileWithCloud(authUser, isMounted);
      } catch (e) {
        console.warn('Sync initialization warning:', e);
        if (mounted) setStatus('offline');
      } finally {
        if (mounted) isInitialLoadDoneRef.current = true;
      }
    }

    initAuthAndSync();

    return () => {
      mounted = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resume when connection is restored
  useEffect(() => {
    const handleOnline = () => {
      if (userRef.current && syncStatusRef.current === 'offline') {
        retryCountRef.current = 0;
        void executeSave();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [executeSave]);

  // The Telegram bot can add entries while the Mini App sits in the background. On return, load
  // the newer cloud copy, but only when nothing here is unsaved; otherwise the normal conflict
  // rules decide on the next save.
  useEffect(() => {
    let fetching = false;
    const isClean = () =>
      syncStatusRef.current === 'idle' &&
      !isSavingRef.current &&
      !debounceTimerRef.current &&
      lastSyncedJsonRef.current !== null &&
      stableStringify(getCurrentSnapshot()) === lastSyncedJsonRef.current;

    const onVisible = async () => {
      if (document.visibilityState !== 'visible' || fetching) return;
      if (!isInitialLoadDoneRef.current || !userRef.current || !isClean()) return;
      fetching = true;
      try {
        const accountId = userRef.current.id;
        const cloud = await apiFetchCloudState();
        const record = cloud.success ? cloud.record : null;
        if (!record || record.revision <= (cloudRevisionRef.current ?? 0)) return;
        // Re-check after the network round-trip: the user may have edited something meanwhile.
        if (userRef.current?.id !== accountId || !isClean()) return;
        if (importSnapshot(record.snapshot)) commitRevision(record.revision, accountId);
      } finally {
        fetching = false;
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [commitRevision, getCurrentSnapshot, importSnapshot]);

  // Flush the debounced save when the Mini App is hidden/closed, so the last edit is not lost.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    };
    const onPageHide = () => flushPendingSave();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushPendingSave]);

  // Conflict resolution: accept cloud version
  const resolveConflictWithCloud = async () => {
    const record: UserSnapshotRecord | null | undefined = conflictData?.serverRecord;
    const currentUser = userRef.current;
    if (!record) return;
    try {
      // 1. Back up local data first (file download where supported + on-device copy)
      exportRef.current();

      // 2. Load cloud snapshot — only proceed if it was actually accepted
      if (!importSnapshot(record.snapshot)) {
        alert(
          'Bulutdagi ma’lumotlarni yuklab bo‘lmadi (tekshiruvdan o‘tmadi). Lokal ma’lumotlaringiz o‘zgarmadi. ' +
            '“Ushbu qurilmadagi versiyani saqlash” orqali bulutni yangilashingiz mumkin.'
        );
        return;
      }

      // 3. Update revision
      commitRevision(record.revision, currentUser?.id);
      pendingRetryRef.current = null;
      setIsConflictModalOpen(false);
      setConflictData(null);
      setStatus('idle');
    } catch (err: any) {
      alert(`Xatolik: ${err?.message}`);
    }
  };

  // Conflict resolution: overwrite cloud with local version
  const resolveConflictWithLocal = async () => {
    const currentUser = userRef.current;
    if (!conflictData || !currentUser) return;
    const snapshot = getCurrentSnapshot();
    try {
      setStatus('saving');
      const res = await apiSaveCloudSnapshot({
        expectedRevision: conflictData.currentRevision,
        operationId: createOperationId('op-resolve'),
        snapshot,
      });

      if (res.status === 'saved' || res.status === 'idempotent_replay') {
        commitRevision(res.record.revision, currentUser.id);
        lastSyncedJsonRef.current = stableStringify(snapshot);
        setDirty(stableStringify(getCurrentSnapshot()) !== lastSyncedJsonRef.current);
        pendingRetryRef.current = null;
        setIsConflictModalOpen(false);
        setConflictData(null);
        setStatus('idle');
      } else if (res.status === 'conflict') {
        // Cloud moved again meanwhile: stay in conflict with the fresh server copy.
        openConflict({ currentRevision: res.currentRevision, serverRecord: res.serverRecord });
      } else {
        setStatus('conflict');
        alert('Serverga saqlashda xatolik yuz berdi. Keyinroq qayta urinib ko‘ring.');
      }
    } catch (err: any) {
      setStatus('conflict');
      alert(`Xatolik: ${err?.message}`);
    }
  };

  // Confirm migration of local data to cloud
  const confirmMigrationToCloud = async () => {
    const currentUser = userRef.current;
    if (!currentUser) return;
    const snapshot = getCurrentSnapshot();
    try {
      setStatus('saving');
      const res = await apiSaveCloudSnapshot({
        expectedRevision: 0,
        operationId: createOperationId('op-migrate'),
        snapshot,
      });

      if (res.status === 'saved' || res.status === 'idempotent_replay') {
        commitRevision(res.record.revision, currentUser.id);
        lastSyncedJsonRef.current = stableStringify(snapshot);
        setDirty(stableStringify(getCurrentSnapshot()) !== lastSyncedJsonRef.current);
        setIsMigrationModalOpen(false);
        setStatus('idle');
      } else if (res.status === 'conflict') {
        // Another device created the cloud copy first
        setIsMigrationModalOpen(false);
        openConflict({ currentRevision: res.currentRevision, serverRecord: res.serverRecord });
      } else {
        alert('Bulutga ko‘chirishda xatolik yuz berdi.');
        setStatus('unmigrated');
      }
    } catch (err: any) {
      alert(`Ko‘chirishda xatolik: ${err?.message}`);
      setStatus('unmigrated');
    }
  };

  // Manual "sync now": also re-opens a dismissed conflict / migration dialog
  const triggerSyncNow = async () => {
    const status = syncStatusRef.current;
    if (status === 'conflict') {
      if (conflictData) setIsConflictModalOpen(true);
      return;
    }
    if (status === 'unmigrated') {
      setIsMigrationModalOpen(true);
      return;
    }
    if (status === 'account_switch') {
      setIsAccountSwitchModalOpen(true);
      return;
    }
    retryCountRef.current = 0;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    await executeSave();
  };

  // Autosave stays paused while a conflict is unresolved; the status badge re-opens the dialog.
  const closeConflictModal = () => setIsConflictModalOpen(false);
  const closeMigrationModal = () => setIsMigrationModalOpen(false);

  /**
   * The user confirmed continuing with the new account: keep an on-device copy of the previous
   * account's data, then load the new account's data (or start empty) — never mix the two.
   */
  const dismissAccountSwitchNotice = async () => {
    const currentUser = userRef.current;
    setIsAccountSwitchModalOpen(false);
    if (!currentUser || syncStatusRef.current !== 'account_switch') return;

    const previousId = switchedPreviousUser || safeStorageGet(STORAGE_KEY_ACCOUNT_ID) || 'unknown';
    const backupOk = safeStorageSet(
      backupKeyForAccount(previousId),
      JSON.stringify({ savedAt: new Date().toISOString(), accountId: previousId, snapshot: getCurrentSnapshot() })
    );
    if (!backupOk) {
      // Could not keep a copy (storage full/unavailable): never wipe data without a backup.
      alert(
        'Qurilma xotirasi to‘la — avvalgi ma’lumotlarni zaxiralab bo‘lmadi. Iltimos, avval ularni JSON fayl sifatida ' +
          'yuklab oling, keyin qayta urinib ko‘ring.'
      );
      setIsAccountSwitchModalOpen(true);
      return;
    }

    const d = dataRef.current;
    const emptySnapshot = {
      tasks: [],
      habits: [],
      goals: [],
      expenses: [],
      activities: [],
      settings: {
        ...d.settings,
        name: currentUser.firstName || 'Foydalanuvchi',
        username: currentUser.username || '',
      },
    };

    if (!importSnapshot(emptySnapshot)) {
      // Could not clear safely → stay in local-only mode rather than risk mixing accounts.
      setUser(null);
      setStatus('auth_required');
      return;
    }

    // The previous account's chat (task titles etc.) must not stay visible either.
    clearChatRef.current();

    safeStorageRemove(STORAGE_KEY_CLOUD_REVISION);
    cloudRevisionRef.current = null;
    setCloudRevisionState(null);
    safeStorageSet(STORAGE_KEY_ACCOUNT_ID, currentUser.id);
    setDirty(false);
    setStatus('idle');

    try {
      await reconcileWithCloud(currentUser, () => true, true);
    } catch (e) {
      console.warn('Account switch reconcile warning:', e);
      setStatus('offline');
    }
  };

  return (
    <SyncContext.Provider
      value={{
        syncStatus,
        cloudRevision,
        user,
        isLiveDatabase,
        conflictData,
        isMigrationModalOpen,
        isConflictModalOpen,
        isAccountSwitchModalOpen,
        switchedPreviousUser,
        triggerSyncNow,
        resolveConflictWithCloud,
        resolveConflictWithLocal,
        confirmMigrationToCloud,
        closeConflictModal,
        closeMigrationModal,
        dismissAccountSwitchNotice,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
};

export const useSyncContext = () => {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSyncContext must be used within a SyncProvider');
  }
  return context;
};
