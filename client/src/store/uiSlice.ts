import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { ActiveView } from '../types';

/**
 * Per-device UI preferences. These are intentionally device-local (a wall tablet and a phone
 * can have different layouts), so they live in Redux and are persisted via redux-persist.
 * This is the ONLY state persisted to browser storage.
 */
export interface PersistedChoreTimer {
  choreId: number;
  choreTitle: string;
  assignedName?: string;
  assignedAvatar?: string;
  totalSeconds: number;
  remainingSeconds: number;
  startTime: number;
  endTime: number;
  isRunning: boolean;
  pausedRemaining?: number;
}

export interface QueuedOfflineMutation {
  id: string;
  /** Idempotency key sent as X-Client-Mutation-Id so replays never double-apply. */
  mutationId: string;
  endpoint: string;
  body: any;
  timestamp: number;
  /**
   * Failed replay attempts so far (network-level only — an HTTP rejection drops the
   * item immediately). Bounded by MAX_REPLAY_ATTEMPTS in OfflineSyncManager so one
   * un-replayable write can never pin the "Syncing…" banner forever.
   */
  attempts?: number;
  /** When the last replay attempt ran, used for the stale-item expiry. */
  lastAttemptAt?: number;
}


export interface UiState {
  activeView: ActiveView;
  sideNavCollapsed: boolean;
  mobileDrawerOpen: boolean;
  headerMinimized: boolean;
  hideCompletedChores: boolean;
  plannerViewMode: '1week' | '2weeks';
  activePersonId: number | null;
  parentManageMode: boolean;
  /** Device pref: render the animated seasonal character layer. */
  seasonalCharacters: boolean;
  /** Device pref: render living Christmas/seasonal background scene on Today view. */
  seasonalScene: boolean;
  /** Snow density multiplier (0.5 to 2.0). */
  snowDensity: number;
  /** Calm mode: disables sleigh & parallax for a quieter scene. */
  seasonalCalmMode: boolean;
  /** Ghost / Ambient Idle mode: fades cards on Today & Chores when idle. */
  ambientIdleEnabled: boolean;
  /** Idle delay in minutes before ghost mode triggers (default 2). */
  ambientIdleMinutes: number;
  /** Minutes of idle before the full screensaver takes over (default 5). */
  screensaverMinutes: number;
  activeTimers: Record<number, PersistedChoreTimer>;
  offlineQueue: QueuedOfflineMutation[];
  /** User collapsed the offline banner down to the compact pill. Reset on reconnect. */
  offlineBannerDismissed: boolean;
  /** Device pref: hide offline / syncing banners and reconnected / synced toasts on this device. */
  hideOfflineNotices: boolean;
  /**
   * Shopping ticks applied locally but not yet confirmed by the server.
   * Persisted so ticks survive tab navigation, reloads and offline restarts.
   */
  shoppingCheckedOverrides: Record<string, boolean>;
  /**
   * Chore completions / undos applied locally while offline (keyed `${date}::${choreId}`).
   * Persisted so offline chore ticks remain reflected until synced and confirmed by the server.
   */
  choreCompletionOverrides: Record<string, boolean>;
}

/** Stable, collision-free idempotency key for an offline-replayable mutation. */
export const generateMutationId = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const getInitialActiveView = (): ActiveView => {
  const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#\/?/, '').toLowerCase() : '';
  if (hash === 'calendar') return 'calendar';
  if (hash === 'chores') return 'chores';
  if (hash === 'rewards') return 'rewards';
  if (hash === 'redeemed') return 'redeemed';
  if (hash === 'meals' || hash === 'meal-planner') return 'meals';
  if (hash === 'shopping' || hash === 'shopping-list') return 'shopping';
  if (hash === 'library' || hash === 'meal-library') return 'library';
  if (hash === 'notes') return 'notes';
  if (hash === 'organise') return 'organise';
  if (hash === 'settings') return 'settings';
  if (hash === 'help') return 'help';
  if (hash === 'activity-log' || hash === 'activity_log') return 'activity_log';
  if (hash === 'chore-history' || hash === 'chore_history') return 'chore_history';
  return 'dashboard';
};

export const initialUiState: UiState = {
  activeView: getInitialActiveView(),
  sideNavCollapsed: false,
  mobileDrawerOpen: false,
  headerMinimized: false,
  hideCompletedChores: false,
  plannerViewMode: '2weeks',
  activePersonId: null,
  parentManageMode: true,
  seasonalCharacters: true,
  seasonalScene: true,
  snowDensity: 2,
  seasonalCalmMode: false,
  ambientIdleEnabled: true,
  ambientIdleMinutes: 2,
  screensaverMinutes: 5,
  activeTimers: {},
  offlineQueue: [],
  offlineBannerDismissed: false,
  hideOfflineNotices: false,
  shoppingCheckedOverrides: {},
  choreCompletionOverrides: {},
};

/** Every routable view. Used to reject a bogus `activeView` coming from storage. */
export const UI_VIEWS: readonly ActiveView[] = [
  'dashboard',
  'chores',
  'rewards',
  'redeemed',
  'meals',
  'shopping',
  'library',
  'calendar',
  'notes',
  'organise',
  'settings',
  'help',
  'activity_log',
  'chore_history',
];

/**
 * Repairs a `ui` state object IN PLACE so every reducer below is safe to run.
 *
 * Why this exists: redux-persist stores whatever shape the app had on the day it
 * was last used. A field added in a later release is simply absent (or, worse,
 * `null` if a write was interrupted), and touching it then throws
 * "Cannot convert undefined or null to object" — which used to take down the
 * whole app on load with no way out but clearing site storage.
 *
 * Call this at the top of any reducer that reads a record/array field, and from
 * the persist migration. It must never throw.
 */
export function repairUiState<T extends Partial<UiState>>(state: T): T & UiState {
  if (!state || typeof state !== 'object') {
    return { ...initialUiState } as T & UiState;
  }

  // Records: must be plain objects (null / array / string are all unsafe).
  const asRecord = (value: unknown): value is Record<string, any> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  if (!asRecord(state.shoppingCheckedOverrides)) state.shoppingCheckedOverrides = {};
  if (!asRecord(state.choreCompletionOverrides)) state.choreCompletionOverrides = {};
  if (!asRecord(state.activeTimers)) state.activeTimers = {};
  if (!Array.isArray(state.offlineQueue)) state.offlineQueue = [];

  // Primitives
  if (typeof state.offlineBannerDismissed !== 'boolean') state.offlineBannerDismissed = false;
  if (typeof state.hideOfflineNotices !== 'boolean') state.hideOfflineNotices = false;
  if (typeof state.sideNavCollapsed !== 'boolean') state.sideNavCollapsed = false;
  if (typeof state.headerMinimized !== 'boolean') state.headerMinimized = false;
  if (typeof state.hideCompletedChores !== 'boolean') state.hideCompletedChores = false;
  if (typeof state.parentManageMode !== 'boolean') state.parentManageMode = true;
  if (typeof state.seasonalCharacters !== 'boolean') state.seasonalCharacters = true;
  if (typeof state.seasonalScene !== 'boolean') state.seasonalScene = true;
  if (typeof state.snowDensity !== 'number' || isNaN(state.snowDensity) || state.snowDensity < 0.5 || state.snowDensity > 2) state.snowDensity = 2;
  if (typeof state.seasonalCalmMode !== 'boolean') state.seasonalCalmMode = false;
  if (typeof state.ambientIdleEnabled !== 'boolean') state.ambientIdleEnabled = true;
  if (typeof state.ambientIdleMinutes !== 'number' || isNaN(state.ambientIdleMinutes)) state.ambientIdleMinutes = 2;
  if (typeof state.screensaverMinutes !== 'number' || isNaN(state.screensaverMinutes)) state.screensaverMinutes = 5;
  if (state.plannerViewMode !== '1week' && state.plannerViewMode !== '2weeks') {
    state.plannerViewMode = '2weeks';
  }
  if (state.activePersonId !== null && typeof state.activePersonId !== 'number') {
    state.activePersonId = null;
  }

  // A view name that no longer exists (or was corrupted) renders a blank page.
  if (!state.activeView || !UI_VIEWS.includes(state.activeView as ActiveView)) {
    state.activeView = getInitialActiveView();
  }

  return state as T & UiState;
}

const uiSlice = createSlice({
  name: 'ui',
  initialState: initialUiState,
  reducers: {
    setActiveView(state, action: PayloadAction<ActiveView>) {
      state.activeView = action.payload;
    },
    setSideNavCollapsed(state, action: PayloadAction<boolean>) {
      state.sideNavCollapsed = action.payload;
    },
    setMobileDrawerOpen(state, action: PayloadAction<boolean>) {
      state.mobileDrawerOpen = action.payload;
    },
    toggleMobileDrawer(state) {
      state.mobileDrawerOpen = !state.mobileDrawerOpen;
    },
    setHeaderMinimized(state, action: PayloadAction<boolean>) {
      state.headerMinimized = action.payload;
    },
    setHideCompletedChores(state, action: PayloadAction<boolean>) {
      state.hideCompletedChores = action.payload;
    },
    setPlannerViewMode(state, action: PayloadAction<'1week' | '2weeks'>) {
      state.plannerViewMode = action.payload;
    },
    setActivePersonId(state, action: PayloadAction<number | null>) {
      state.activePersonId = action.payload;
    },
    setParentManageMode(state, action: PayloadAction<boolean>) {
      state.parentManageMode = action.payload;
    },
    setSeasonalCharacters(state, action: PayloadAction<boolean>) {
      state.seasonalCharacters = action.payload;
    },
    setSeasonalScene(state, action: PayloadAction<boolean>) {
      state.seasonalScene = action.payload;
    },
    setSnowDensity(state, action: PayloadAction<number>) {
      state.snowDensity = Math.max(0.5, Math.min(2, action.payload));
    },
    setSeasonalCalmMode(state, action: PayloadAction<boolean>) {
      state.seasonalCalmMode = action.payload;
    },
    setAmbientIdleEnabled(state, action: PayloadAction<boolean>) {
      state.ambientIdleEnabled = action.payload;
    },
    setAmbientIdleMinutes(state, action: PayloadAction<number>) {
      state.ambientIdleMinutes = Math.max(0.5, Math.min(15, action.payload));
    },
    setScreensaverMinutes(state, action: PayloadAction<number>) {
      state.screensaverMinutes = Math.max(1, Math.min(60, action.payload));
    },
    setActiveTimers(state, action: PayloadAction<Record<number, PersistedChoreTimer>>) {
      repairUiState(state);
      state.activeTimers = action.payload || {};
    },
    enqueueOfflineMutation(
      state,
      action: PayloadAction<{ endpoint: string; body: any; mutationId?: string }>
    ) {
      repairUiState(state);
      const { endpoint, body, mutationId } = action.payload;
      const id = mutationId || generateMutationId();

      // Merge repeated writes for the same shopping item into a single queued call
      // (e.g. a qty edit followed by a tick) instead of replaying them separately.
      if (endpoint === 'update_shopping_item' && body && typeof body.key === 'string') {
        const existing = state.offlineQueue.find(
          (m) => m.endpoint === endpoint && m.body && m.body.key === body.key
        );
        if (existing) {
          existing.body = { ...existing.body, ...body };
          existing.timestamp = Date.now();
          // Fresh idempotency key: the merged payload may contain data the earlier
          // attempt never sent, so it must not be swallowed by the dedupe ledger.
          existing.id = id;
          existing.mutationId = id;
          return;
        }
      }

      state.offlineQueue.push({ id, mutationId: id, endpoint, body, timestamp: Date.now() });
    },
    dequeueOfflineMutation(state, action: PayloadAction<string>) {
      repairUiState(state);
      state.offlineQueue = state.offlineQueue.filter((m) => m.id !== action.payload);
    },
    /**
     * Record one failed replay attempt. The sync manager drops an item once its
     * attempt budget is spent, so a write the server will never accept cannot keep
     * the "Syncing N changes…" banner on screen indefinitely.
     */
    bumpOfflineMutationAttempt(state, action: PayloadAction<string>) {
      repairUiState(state);
      const item = state.offlineQueue.find((m) => m.id === action.payload);
      if (!item) return;
      item.attempts = (item.attempts || 0) + 1;
      item.lastAttemptAt = Date.now();
    },
    /** Drop queued writes older than `now - maxAgeMs` (device left offline for days). */
    dropExpiredOfflineMutations(state, action: PayloadAction<number>) {
      repairUiState(state);
      const cutoff = Date.now() - Math.max(0, action.payload);
      state.offlineQueue = state.offlineQueue.filter((m) => {
        const last = Number(m.lastAttemptAt || m.timestamp || 0);
        return Number.isFinite(last) && last >= cutoff;
      });
    },
    clearOfflineQueue(state) {
      repairUiState(state);
      state.offlineQueue = [];
      state.choreCompletionOverrides = {};
    },
    setOfflineBannerDismissed(state, action: PayloadAction<boolean>) {
      state.offlineBannerDismissed = action.payload;
    },
    setHideOfflineNotices(state, action: PayloadAction<boolean>) {
      state.hideOfflineNotices = action.payload;
    },
    setShoppingCheckedOverride(state, action: PayloadAction<{ key: string; checked: boolean }>) {
      repairUiState(state);
      state.shoppingCheckedOverrides[action.payload.key] = action.payload.checked;
    },
    clearShoppingCheckedOverride(state, action: PayloadAction<string>) {
      repairUiState(state);
      delete state.shoppingCheckedOverrides[action.payload];
    },
    /** Drop local overrides the server now agrees with (they are no longer pending). */
    pruneShoppingCheckedOverrides(state, action: PayloadAction<Record<string, boolean> | undefined>) {
      repairUiState(state);
      const serverChecked = action.payload || {};
      for (const key of Object.keys(state.shoppingCheckedOverrides)) {
        if (serverChecked[key] === state.shoppingCheckedOverrides[key]) {
          delete state.shoppingCheckedOverrides[key];
        }
      }
    },
    setChoreCompletionOverride(state, action: PayloadAction<{ key: string; completed: boolean }>) {
      repairUiState(state);
      state.choreCompletionOverrides[action.payload.key] = action.payload.completed;
    },
    clearChoreCompletionOverride(state, action: PayloadAction<string>) {
      repairUiState(state);
      delete state.choreCompletionOverrides[action.payload];
    },
    /** Drop local chore overrides once the server agrees (for a given date's chore list). */
    pruneChoreCompletionOverrides(
      state,
      action: PayloadAction<{ date: string; chores: Array<{ id: number; completed?: boolean }> }>
    ) {
      repairUiState(state);
      const { date, chores } = action.payload;
      for (const c of chores) {
        const key = `${date}::${c.id}`;
        if (key in state.choreCompletionOverrides && Boolean(c.completed) === state.choreCompletionOverrides[key]) {
          delete state.choreCompletionOverrides[key];
        }
      }
    },
  },
});

export const {
  setActiveView,
  setSideNavCollapsed,
  setMobileDrawerOpen,
  toggleMobileDrawer,
  setHeaderMinimized,
  setHideCompletedChores,
  setPlannerViewMode,
  setActivePersonId,
  setParentManageMode,
  setSeasonalCharacters,
  setSeasonalScene,
  setSnowDensity,
  setSeasonalCalmMode,
  setAmbientIdleEnabled,
  setAmbientIdleMinutes,
  setScreensaverMinutes,
  setActiveTimers,
  enqueueOfflineMutation,
  dequeueOfflineMutation,
  bumpOfflineMutationAttempt,
  dropExpiredOfflineMutations,
  clearOfflineQueue,
  setOfflineBannerDismissed,
  setHideOfflineNotices,
  setShoppingCheckedOverride,
  clearShoppingCheckedOverride,
  pruneShoppingCheckedOverrides,
  setChoreCompletionOverride,
  clearChoreCompletionOverride,
  pruneChoreCompletionOverrides,
} = uiSlice.actions;
export default uiSlice.reducer;
