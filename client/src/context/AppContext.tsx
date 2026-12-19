import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { BootstrapData, Person, Chore } from '../types';
import { apiGet, apiPost, resolveAssetUrl, isKnownOffline } from '../api';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { ProfileSwitcherModal } from '../components/ProfileSwitcherModal';
import { FamilyMemberModal } from '../components/FamilyMemberModal';
import { PointsHistoryModal } from '../components/PointsHistoryModal';
import { playSoundCategory, speakAnnouncement, SoundCategory } from '../services/soundService';
import { fireCelebrationFireworks } from '../services/celebrationService';
import { useHouseholdPrefs, useUiPref, useSoundTheme, useNavigation } from '../hooks/useSettings';
import { store } from '../store';
import { api } from '../store/api';

export interface ToastItem {
  id: string;
  message: string;
  type?: 'success' | 'error' | 'warning' | 'info' | 'badge';
  undoAction?: () => void;
}

/** Normal toast lifetime. */
const TOAST_LIFETIME_MS = 3500;
/** Hard ceiling — a toast must never outlive this, whatever happens to its timer. */
const TOAST_MAX_LIFETIME_MS = 30_000;


export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

export type ActiveView =
  | 'dashboard'
  | 'chores'
  | 'rewards'
  | 'redeemed'
  | 'meals'
  | 'shopping'
  | 'library'
  | 'notes'
  | 'organise'
  | 'calendar'
  | 'settings'
  | 'activity_log'
  | 'chore_history'
  | 'help';

interface AppContextValue {
  data: BootstrapData | null;
  loading: boolean;
  isSyncing: boolean;
  lastFetchedAt: Date | null;
  refresh: (showOverlay?: boolean) => Promise<void>;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  muted: boolean;
  toggleMute: () => void;
  adultMode: boolean;
  setAdultMode: (val: boolean) => void;
  openAdultPinModal: (onSuccess?: () => void) => void;
  playSound: (categoryOrUrl?: SoundCategory | string) => void;
  speak: (text: string) => void;
  showToast: (message: string, options?: { type?: ToastItem['type']; undoAction?: () => void }) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  activeUser: Person | null;
  switchUser: (personId: number, pin?: string) => Promise<{ success: boolean; error?: string }>;
  isParent: boolean;
  isChild: boolean;
  isFamily: boolean;
  profileSwitcherOpen: boolean;
  setProfileSwitcherOpen: (open: boolean) => void;
  openEditMemberModal: (person?: Person | null) => void;
  openPointsHistoryModal: (person: Person) => void;
  activeView: ActiveView;
  setActiveView: (v: ActiveView) => void;
  scrollToSection: (sectionId: string) => void;
  selectedChorePersonId: number | null;
  setSelectedChorePersonId: (personId: number | null) => void;
  screensaverOpen: boolean;
  setScreensaverOpen: (open: boolean) => void;
  visualTimerOpen: boolean;
  setVisualTimerOpen: (open: boolean) => void;
  playWidgetOpen: boolean;
  setPlayWidgetOpen: (open: boolean) => void;
  playWidgetInitialGame: 'maths' | 'colours' | 'patterns' | 'memory';
  openPlayGame: (game: 'maths' | 'colours' | 'patterns' | 'memory') => void;
  formatRewardValue: (val: number | string) => string;
  timerTotalSeconds: number;
  timerRemainingSeconds: number;
  timerRunning: boolean;
  timerTimesUp: boolean;
  startTimer: () => void;
  pauseTimer: () => void;
  resetTimer: () => void;
  setTimerPreset: (minutes: number) => void;
  setTimerDurationSeconds: (seconds: number) => void;
  editingChoreModalItem: Chore | null | undefined;
  openEditChoreModal: (chore?: Chore | null, initialPersonId?: number) => void;
  closeEditChoreModal: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const SLUG_TO_SECTION: Record<string, string> = {
  dashboard: 'dashboard-section',
  chores: 'chores-section',
  rewards: 'rewards-section',
  redeemed: 'redeemed-section',
  meals: 'meal-planner-section',
  'meal-planner': 'meal-planner-section',
  shopping: 'shopping-list-section',
  'shopping-list': 'shopping-list-section',
  library: 'meal-library-section',
  'meal-library': 'meal-library-section',
  notes: 'notes-kanban-section',
  organise: 'organise-section',
};

export const SECTION_TO_SLUG: Record<string, string> = {
  'dashboard-section': 'dashboard',
  'chores-section': 'chores',
  'rewards-section': 'rewards',
  'redeemed-section': 'redeemed',
  'meal-planner-section': 'meals',
  'shopping-list-section': 'shopping',
  'meal-library-section': 'library',
  'notes-kanban-section': 'notes',
  'organise-section': 'organise',
};

export const AppProvider: React.FC<{
  children: React.ReactNode;
  onRequestAdultPin: (cb?: () => void) => void;
}> = ({ children, onRequestAdultPin }) => {
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [theme] = useState<'dark' | 'light'>('dark');
  const { muted, setMuted } = useHouseholdPrefs();
  const [, setActivePersonId] = useUiPref('activePersonId');
  const { effective: soundTheme } = useSoundTheme();
  const [adultMode, setAdultModeState] = useState<boolean>(() => {
    return sessionStorage.getItem('cr_adult_unlocked') === 'true';
  });
  const setAdultMode = useCallback((val: boolean) => {
    setAdultModeState(val);
    if (val) {
      sessionStorage.setItem('cr_adult_unlocked', 'true');
    } else {
      sessionStorage.removeItem('cr_adult_unlocked');
    }
  }, []);

  const [activeUser, setActiveUser] = useState<Person | null>(null);
  const [profileSwitcherOpen, setProfileSwitcherOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Person | null | undefined>(undefined);

  // In-app Confirm modal state
  const [confirmConfig, setConfirmConfig] = useState<(ConfirmOptions & { resolve: (val: boolean) => void }) | null>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmConfig({
        ...options,
        resolve,
      });
    });
  }, []);

  const handleConfirmAction = useCallback(() => {
    if (confirmConfig) {
      confirmConfig.resolve(true);
      setConfirmConfig(null);
    }
  }, [confirmConfig]);

  const handleCancelAction = useCallback(() => {
    if (confirmConfig) {
      confirmConfig.resolve(false);
      setConfirmConfig(null);
    }
  }, [confirmConfig]);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const { activeView, navigate: setActiveView } = useNavigation();
  const [selectedChorePersonId, setSelectedChorePersonId] = useState<number | null>(null);
  const [screensaverOpen, setScreensaverOpen] = useState(false);
  const [visualTimerOpen, setVisualTimerOpen] = useState(false);
  const [playWidgetOpen, setPlayWidgetOpen] = useState(false);
  const [playWidgetInitialGame, setPlayWidgetInitialGame] = useState<'maths' | 'colours' | 'patterns' | 'memory'>('maths');
  const soundsListRef = useRef<string[]>([]);

  // Global Visual Timer State (running persistently across views & modals)
  const [timerTotalSeconds, setTimerTotalSeconds] = useState(300);
  const [timerRemainingSeconds, setTimerRemainingSeconds] = useState(300);
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerTimesUp, setTimerTimesUp] = useState(false);
  const autoResetTimeoutRef = useRef<any>(null);

  // Global Add/Edit Chore Modal State
  const [editingChoreModalItem, setEditingChoreModalItem] = useState<Chore | null | undefined>(undefined);

  const openEditChoreModal = useCallback((chore?: Chore | null, initialPersonId?: number) => {
    if (chore !== undefined && chore !== null) {
      setEditingChoreModalItem(chore);
    } else if (initialPersonId != null) {
      setEditingChoreModalItem({ assigned_to_id: initialPersonId } as Chore);
    } else {
      setEditingChoreModalItem(null);
    }
  }, []);

  useEffect(() => {
    (window as any).__openEditChoreModal = openEditChoreModal;
  }, [openEditChoreModal]);

  const closeEditChoreModal = useCallback(() => {
    setEditingChoreModalItem(undefined);
  }, []);

  const startTimer = useCallback(() => {
    if (autoResetTimeoutRef.current) {
      clearTimeout(autoResetTimeoutRef.current);
      autoResetTimeoutRef.current = null;
    }
    setTimerTimesUp(false);
    // If starting from 00:00, default to total or 5 minutes (300s)
    setTimerRemainingSeconds((prev) => {
      if (prev <= 0) {
        const resetTo = timerTotalSeconds > 0 ? timerTotalSeconds : 300;
        setTimerTotalSeconds(resetTo);
        return resetTo;
      }
      return prev;
    });
    setTimerRunning(true);
  }, [timerTotalSeconds]);

  const pauseTimer = useCallback(() => {
    setTimerRunning(false);
  }, []);

  const resetTimer = useCallback(() => {
    if (autoResetTimeoutRef.current) {
      clearTimeout(autoResetTimeoutRef.current);
      autoResetTimeoutRef.current = null;
    }
    setTimerRunning(false);
    setTimerTimesUp(false);
    const resetTo = timerTotalSeconds > 0 ? timerTotalSeconds : 300;
    setTimerRemainingSeconds(resetTo);
    if (timerTotalSeconds <= 0) setTimerTotalSeconds(300);
  }, [timerTotalSeconds]);

  const setTimerPreset = useCallback((minutes: number) => {
    if (autoResetTimeoutRef.current) {
      clearTimeout(autoResetTimeoutRef.current);
      autoResetTimeoutRef.current = null;
    }
    setTimerTimesUp(false);
    const s = Math.max(0, Math.round(minutes * 60));
    setTimerTotalSeconds(s);
    setTimerRemainingSeconds(s);
  }, []);

  const setTimerDurationSeconds = useCallback((seconds: number) => {
    if (autoResetTimeoutRef.current) {
      clearTimeout(autoResetTimeoutRef.current);
      autoResetTimeoutRef.current = null;
    }
    setTimerTimesUp(false);
    const s = Math.max(0, Math.round(seconds));
    setTimerTotalSeconds(s);
    setTimerRemainingSeconds(s);
  }, []);

  const [isSyncing, setIsSyncing] = useState(false);
  const [lastFetchedAt, setLastFetchedAt] = useState<Date | null>(null);
  const lastFetchedAtRef = useRef<Date | null>(null);
  const lastActiveTimestampRef = useRef<number>(Date.now());
  const activeDateRef = useRef<string>(new Date().toISOString().slice(0, 10));
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);

  const scheduleNextPoll = useCallback((triggerRefresh: () => void) => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (!isMountedRef.current) return;
    pollTimerRef.current = setTimeout(() => {
      pollTimerRef.current = null;
      if (!isMountedRef.current) return;
      if (!document.hidden) {
        triggerRefresh();
      } else {
        scheduleNextPoll(triggerRefresh);
      }
    }, 20 * 1000);
  }, []);

  const refresh = useCallback((showOverlay = false): Promise<void> => {
    // Coalesce overlapping callers (e.g. visibilitychange + focus firing together, or poll + mutation)
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    // Cancel any pending poll timer while a refresh is actively running; it will be
    // rescheduled for 20s after this request finishes so polls never stack or race.
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    const run = (async () => {
      let syncTimer: any = null;
      if (showOverlay) {
        setIsSyncing(true);
        // Hard cap: Never block the screen for more than 2 seconds
        syncTimer = setTimeout(() => setIsSyncing(false), 2000);
      }
      try {
        // Use apiGet's default timeout (10s > sw.js 8s) so the client never aborts
        // before the service worker can fall back to its offline snapshot.
        const res = await apiGet<BootstrapData>('bootstrap');
        // Guard against partial/empty responses ever wiping live household state in memory
        const isValidBootstrap =
          Boolean(res && res.success) &&
          (Boolean(res.needs_setup) || (Array.isArray(res.family) && Boolean(res.shopping || res.shopping_list)));
        if (isValidBootstrap) {
          setData(res);
          const fetchDate = new Date();
          setLastFetchedAt(fetchDate);
          lastFetchedAtRef.current = fetchDate;
          if (res.auth?.active_user) {
            setActiveUser(res.auth.active_user);
            if (res.auth.active_user.role === 'parent') {
              setAdultMode(true);
            }
          } else if (res.auth?.adult_mode) {
            setAdultMode(true);
          }
          activeDateRef.current = new Date().toISOString().slice(0, 10);
        }
      } catch (err) {
        // Expected while offline: the banner already tells the story.
        if (!isKnownOffline()) {
          console.error('Failed to load bootstrap data:', err);
        }
      } finally {
        refreshInFlightRef.current = null;
        setLoading(false);
        if (showOverlay) {
          if (syncTimer) clearTimeout(syncTimer);
          setTimeout(() => setIsSyncing(false), 250);
        }
        // Schedule the next poll 20s AFTER this call finishes (chained setTimeout, never fixed setInterval)
        scheduleNextPoll(() => {
          void refresh(false);
        });
      }
    })();

    refreshInFlightRef.current = run;
    return run;
  }, [setAdultMode, scheduleNextPoll]);

  /**
   * A seasonal/event window opens and closes by itself, so the cached selection must
   * be invalidated whenever the household date changes (midnight rollover, waking from
   * sleep) — otherwise the theme, sound and header badge keep showing yesterday's
   * event until some other action happens to refresh it. That is exactly the
   * "Halloween stayed on the day after it ended" bug.
   */
  const refreshSeasonalTheme = useCallback(() => {
    store.dispatch(api.util.invalidateTags(['Seasonal']));
  }, []);

  // Session keepalive heartbeat every 4 minutes for kiosk/tablet persistence
  useEffect(() => {
    const heartbeat = setInterval(() => {
      apiGet('keep_alive', 10000, { background: true }).catch(() => {});
    }, 4 * 60 * 1000);
    return () => clearInterval(heartbeat);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    refresh();
    apiGet<{ success: boolean; sounds: Array<{ url: string }> }>('sounds')
      .then((res) => {
        if (res?.sounds?.length) {
          soundsListRef.current = res.sounds.map((s) => s.url);
        }
      })
      .catch(() => {});

    // Midnight rollover & stale-focus watcher (like Slack / Discord)
    const checkMidnightAndStaleness = () => {
      const now = Date.now();
      const currentDateStr = new Date().toISOString().slice(0, 10);
      const isDateRollover = currentDateStr !== activeDateRef.current;
      const isStale = now - lastActiveTimestampRef.current > 15 * 60 * 1000; // 15+ minutes idle

      lastActiveTimestampRef.current = now;

      if (!document.hidden) {
        if (isDateRollover || isStale) {
          if (isDateRollover) refreshSeasonalTheme();
          // Trigger smooth full-sync overlay
          refresh(true);
        } else {
          refresh(false);
        }
      }
    };

    // Hardware sleep/wake watchdog: checks wall-clock delta to detect OS sleep instantly (0ms upon wake)
    let lastTick = Date.now();
    const watchdogInterval = setInterval(() => {
      const now = Date.now();
      const delta = now - lastTick;
      lastTick = now;

      // If more than 5 seconds elapsed during a 1-second interval, device/tab was suspended/sleeping
      if (delta > 5000) {
        console.log(`[ChoresRewards] Device wake detected (suspended for ~${Math.round(delta / 1000)}s). Refreshing...`);
        const currentDateStr = new Date().toISOString().slice(0, 10);
        const isDateRollover = currentDateStr !== activeDateRef.current;
        const isVeryStale = delta > 60 * 60 * 1000; // 1hr+ suspended
        if (isDateRollover) refreshSeasonalTheme();
        refresh(isDateRollover || isVeryStale);
      }
    }, 1000);

    // Wake touch handler: user touches the screen after being idle
    const handleUserWakeTouch = () => {
      const now = Date.now();
      if (lastFetchedAtRef.current && now - lastFetchedAtRef.current.getTime() > 5 * 60 * 1000) {
        refresh(false);
      }
    };

    // Check on visibility change, page show, and focus
    document.addEventListener('visibilitychange', checkMidnightAndStaleness);
    window.addEventListener('focus', checkMidnightAndStaleness);
    window.addEventListener('pageshow', checkMidnightAndStaleness);
    window.addEventListener('pointerdown', handleUserWakeTouch, { passive: true });

    // 1-minute ticker to auto-detect midnight even if left untouched on screen
    const midnightInterval = setInterval(() => {
      const currentDateStr = new Date().toISOString().slice(0, 10);
      if (currentDateStr !== activeDateRef.current) {
        refreshSeasonalTheme();
        refresh(true);
      }
    }, 60 * 1000);

    return () => {
      isMountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      clearInterval(watchdogInterval);
      clearInterval(midnightInterval);
      document.removeEventListener('visibilitychange', checkMidnightAndStaleness);
      window.removeEventListener('focus', checkMidnightAndStaleness);
      window.removeEventListener('pageshow', checkMidnightAndStaleness);
      window.removeEventListener('pointerdown', handleUserWakeTouch);
    };
  }, [refresh, refreshSeasonalTheme]);

  // Sync activeUser & adultMode strictly from server session (data.auth)
  useEffect(() => {
    if (data?.auth?.active_user) {
      setActiveUser(data.auth.active_user);
    } else if (!activeUser && data?.family && data.family.length > 0) {
      const defaultUser = data.family.find((p) => p.role === 'family') || data.family[0];
      setActiveUser(defaultUser);
    }
    if (data?.auth) {
      setAdultModeState(Boolean(data.auth.adult_mode));
    }
  }, [data]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  }, []);

  // Strict server authority: isParent requires server adult_mode (or an open system without PINs)
  const isParent = Boolean(
    data?.auth?.adult_mode ||
    (!data?.master_pin_set && !data?.family?.some((p) => p.has_pin) && (activeUser?.role === 'parent' || activeUser?.is_admin))
  );
  const isChild = activeUser?.role === 'child';
  const isFamily = activeUser?.role === 'family' || (!isParent && !isChild);

  useEffect(() => {
    document.documentElement.classList.toggle('adult-mode', isParent);
    document.documentElement.classList.toggle('child-mode', isChild);
    document.body.classList.toggle('adult-mode', isParent);
    document.body.classList.toggle('child-mode', isChild);
    document.body.classList.toggle('adult-unlocked', isParent);
  }, [isParent, isChild]);

  const switchUser = useCallback(
    async (personId: number, pin?: string): Promise<{ success: boolean; error?: string }> => {
      try {
        const res = await apiPost<{ success: boolean; active_user: Person; error?: string }>('switch_user', {
          person_id: personId,
          pin,
        });
        if (res && res.success && res.active_user) {
          setActivePersonId(res.active_user.id);
          setActiveUser(res.active_user);
          if (res.active_user.role === 'parent') {
            setAdultMode(true);
          } else {
            setAdultMode(false);
          }
          await refresh();
          return { success: true };
        }
        return { success: false, error: res?.error || 'Failed to switch user' };
      } catch (err: any) {
        return { success: false, error: err?.message || 'Failed to switch user' };
      }
    },
    [refresh, setAdultMode]
  );

  const openEditMemberModal = useCallback((person?: Person | null) => {
    setEditingMember(person === undefined ? null : person);
  }, []);

  const [pointsHistoryPerson, setPointsHistoryPerson] = useState<Person | null>(null);

  const openPointsHistoryModal = useCallback((person: Person) => {
    setPointsHistoryPerson(person);
  }, []);

  const closePointsHistoryModal = useCallback(() => {
    setPointsHistoryPerson(null);
  }, []);

  const closeEditMemberModal = useCallback(() => {
    setEditingMember(undefined);
  }, []);

  const toggleTheme = useCallback(() => {
    // Theme switching disabled; dark mode forced as default
  }, []);

  const toggleMute = useCallback(() => {
    setMuted(!muted);
  }, [muted, setMuted]);

  const playSound = useCallback(
    (categoryOrUrl?: SoundCategory | string) => {
      if (muted) return;
      if (categoryOrUrl && (categoryOrUrl.startsWith('/') || categoryOrUrl.startsWith('http') || categoryOrUrl.includes('.'))) {
        playSoundCategory('chore_done', { customUrl: categoryOrUrl, theme: soundTheme });
      } else {
        playSoundCategory((categoryOrUrl as SoundCategory) || 'chore_done', { theme: soundTheme });
      }
    },
    [muted, soundTheme]
  );

  const speak = useCallback(
    (text: string) => {
      if (muted) return;
      speakAnnouncement(text);
    },
    [muted]
  );

  const showToast = useCallback(
    (message: string, options?: { type?: ToastItem['type']; undoAction?: () => void }) => {
      const id = `${Date.now()}_${Math.random()}`;
      const item: ToastItem = {
        id,
        message,
        type: options?.type || 'info',
        undoAction: options?.undoAction,
      };
      const removeToast = () => setToasts((prev) => prev.filter((t) => t.id !== id));
      setToasts((prev) => {
        // Prevent stacking duplicate identical messages within active toasts
        if (prev.some((t) => t.message === message)) return prev;
        return [...prev, item];
      });
      setTimeout(removeToast, TOAST_LIFETIME_MS);
      // Absolute ceiling: a throttled/never-fired normal timer (background tab, device
      // sleep, restored session) must never leave a toast on screen forever.
      setTimeout(removeToast, TOAST_MAX_LIFETIME_MS);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);


  // Global API error toast listener
  useEffect(() => {
    const handleGlobalToast = (e: Event) => {
      const customEvent = e as CustomEvent<{ message: string; type?: ToastItem['type'] }>;
      if (customEvent.detail?.message) {
        showToast(customEvent.detail.message, { type: customEvent.detail.type || 'error' });
      }
    };
    window.addEventListener('cr:toast', handleGlobalToast);
    return () => window.removeEventListener('cr:toast', handleGlobalToast);
  }, [showToast]);

  // Persistent Timer Countdown Interval
  useEffect(() => {
    if (!timerRunning) return;
    const timerInterval = setInterval(() => {
      setTimerRemainingSeconds((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          setTimerTimesUp(true);
          playSound('timer_done');
          try {
            fireCelebrationFireworks();
          } catch {}
          showToast("⏰ Time's Up!", { type: 'success' });

          // Microwave-style auto reset: reset status and restore duration after 8 seconds
          if (autoResetTimeoutRef.current) clearTimeout(autoResetTimeoutRef.current);
          autoResetTimeoutRef.current = setTimeout(() => {
            setTimerTimesUp(false);
            setTimerRemainingSeconds(timerTotalSeconds > 0 ? timerTotalSeconds : 300);
          }, 8000);

          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timerInterval);
  }, [timerRunning, timerTotalSeconds, playSound, showToast]);

  const scrollToSection = useCallback((sectionId: string) => {
    const slug = SECTION_TO_SLUG[sectionId] || sectionId;
    if (slug === 'dashboard') {
      setActiveView('dashboard');
    } else if (slug === 'chores') {
      setActiveView('chores');
    } else if (slug === 'rewards') {
      setActiveView('rewards');
    } else if (slug === 'redeemed') {
      setActiveView('redeemed');
    } else if (slug === 'meals' || slug === 'meal-planner') {
      setActiveView('meals');
    } else if (slug === 'shopping' || slug === 'shopping-list') {
      setActiveView('shopping');
    } else if (slug === 'library' || slug === 'meal-library') {
      setActiveView('library');
    } else if (slug === 'notes') {
      setActiveView('notes');
    } else if (slug === 'organise') {
      setActiveView('organise');
    } else {
      setActiveView('dashboard');
    }
  }, [setActiveView]);

  // Listen to browser Back/Forward (popstate)
  useEffect(() => {
    const handlePopState = () => {
      const rawHash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
      if (rawHash === 'calendar') setActiveView('calendar');
      else if (rawHash === 'chores') setActiveView('chores');
      else if (rawHash === 'rewards') setActiveView('rewards');
      else if (rawHash === 'redeemed') setActiveView('redeemed');
      else if (rawHash === 'meals' || rawHash === 'meal-planner') setActiveView('meals');
      else if (rawHash === 'shopping' || rawHash === 'shopping-list') setActiveView('shopping');
      else if (rawHash === 'library' || rawHash === 'meal-library') setActiveView('library');
      else if (rawHash === 'notes') setActiveView('notes');
      else if (rawHash === 'organise') setActiveView('organise');
      else if (rawHash === 'settings') setActiveView('settings');
      else if (rawHash === 'help') setActiveView('help');
      else if (rawHash === 'activity-log' || rawHash === 'activity_log') setActiveView('activity_log');
      else if (rawHash === 'chore-history' || rawHash === 'chore_history') setActiveView('chore_history');
      else setActiveView('dashboard');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setActiveView]);

  // Initial deep link scroll on boot
  useEffect(() => {
    if (loading) return;
    const rawHash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
    if (!rawHash) return;
    const sectionId = SLUG_TO_SECTION[rawHash];
    if (sectionId) {
      setTimeout(() => {
        const el = document.getElementById(sectionId);
        if (el) {
          const header = document.querySelector('.dashboard-header-sticky');
          const headerHeight = header ? header.getBoundingClientRect().height : 70;
          const targetY = el.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
          window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
        }
      }, 250);
    }
  }, [loading]);

  const openPlayGame = useCallback((game: 'maths' | 'colours' | 'patterns' | 'memory') => {
    setPlayWidgetInitialGame(game);
    setPlayWidgetOpen(true);
  }, []);

  const formatRewardValue = useCallback(
    (val: number | string): string => {
      const system = data?.reward_system || 'points';
      const n = typeof val === 'number' ? val : Number(val) || 0;
      if (system === 'cash') {
        return `$${n.toFixed(2)}`;
      }
      return `${n % 1 === 0 ? n.toFixed(0) : n.toFixed(1)} pts`;
    },
    [data?.reward_system]
  );

  return (
    <AppContext.Provider
      value={{
        data,
        loading,
        isSyncing,
        lastFetchedAt,
        refresh,
        theme,
        toggleTheme,
        muted,
        toggleMute,
        adultMode,
        setAdultMode,
        openAdultPinModal: onRequestAdultPin,
        playSound,
        speak,
        showToast,
        confirm,
        activeUser,
        switchUser,
        isParent,
        isChild,
        isFamily,
        profileSwitcherOpen,
        setProfileSwitcherOpen,
        openEditMemberModal,
        openPointsHistoryModal,
        activeView,
        setActiveView,
        scrollToSection,
        selectedChorePersonId,
        setSelectedChorePersonId,
        screensaverOpen,
        setScreensaverOpen,
        visualTimerOpen,
        setVisualTimerOpen,
        playWidgetOpen,
        setPlayWidgetOpen,
        playWidgetInitialGame,
        openPlayGame,
        formatRewardValue,
        timerTotalSeconds,
        timerRemainingSeconds,
        timerRunning,
        timerTimesUp,
        startTimer,
        pauseTimer,
        resetTimer,
        setTimerPreset,
        setTimerDurationSeconds,
        editingChoreModalItem,
        openEditChoreModal,
        closeEditChoreModal,
      }}
    >
      {children}

      {/* Global In-App Confirm Modal */}
      {confirmConfig && (
        <ConfirmModal
          isOpen={Boolean(confirmConfig)}
          title={confirmConfig.title}
          message={confirmConfig.message}
          confirmText={confirmConfig.confirmText}
          cancelText={confirmConfig.cancelText}
          danger={confirmConfig.danger}
          onConfirm={handleConfirmAction}
          onCancel={handleCancelAction}
        />
      )}

      {/* Profile Switcher Modal */}
      <ProfileSwitcherModal
        isOpen={profileSwitcherOpen}
        onClose={() => setProfileSwitcherOpen(false)}
      />

      {/* Edit Family Member Modal */}
      <FamilyMemberModal
        isOpen={editingMember !== undefined}
        member={editingMember || null}
        onClose={closeEditMemberModal}
      />

      {/* Points History Ledger Modal */}
      <PointsHistoryModal
        open={Boolean(pointsHistoryPerson)}
        person={pointsHistoryPerson}
        onClose={closePointsHistoryModal}
      />

      {/* Global Toast Container */}
      <div
        id="toast-container"
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          zIndex: 100100,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          maxWidth: 380,
        }}
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            style={{
              background:
                t.type === 'error'
                  ? 'linear-gradient(135deg, #ef4444, #b91c1c)'
                  : t.type === 'warning'
                    ? 'linear-gradient(135deg, #f59e0b, #b45309)'
                    : t.type === 'badge'
                      ? 'linear-gradient(135deg, #f59e0b, #d97706)'
                      : 'linear-gradient(135deg, #1e293b, #0f172a)',
              color: '#fff',
              padding: '12px 18px',
              borderRadius: 12,
              boxShadow: '0 10px 25px rgba(0,0,0,0.35)',
              border: '1px solid rgba(255,255,255,0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              fontSize: '0.95rem',
              fontWeight: 600,
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>{t.message}</span>
            {t.undoAction && (
              <button
                type="button"
                onClick={() => {
                  t.undoAction?.();
                  setToasts((prev) => prev.filter((item) => item.id !== t.id));
                }}
                style={{
                  background: '#3b82f6',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 8,
                  padding: '5px 12px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                }}
              >
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              title="Dismiss"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'inherit',
                opacity: 0.65,
                cursor: 'pointer',
                fontSize: '1rem',
                lineHeight: 1,
                padding: '4px 2px',
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
