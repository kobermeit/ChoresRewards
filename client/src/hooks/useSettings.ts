import { useCallback, useMemo, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../store';
import { useGetPrefsQuery, useGetSeasonalQuery, useUpdatePrefsMutation, SoundTheme } from '../store/api';
import { UiState, setActiveView, setSideNavCollapsed, setHeaderMinimized, setHideCompletedChores, setPlannerViewMode, setActivePersonId, setParentManageMode, setSeasonalCharacters, setSeasonalScene, setSnowDensity, setSeasonalCalmMode, setAmbientIdleEnabled, setAmbientIdleMinutes, setScreensaverMinutes, setHideOfflineNotices } from '../store/uiSlice';
import { ActiveView } from '../types';

/** Decoupled, high-performance Redux tab navigation (prevents whole-app re-renders on tab switch). */
export function useNavigation() {
  const dispatch = useAppDispatch();
  const activeView = useAppSelector((s) => s.ui.activeView);
  const navigate = useCallback(
    (v: ActiveView) => {
      dispatch(setActiveView(v));
      const slug =
        v === 'dashboard'
          ? ''
          : v === 'activity_log'
            ? 'activity-log'
            : v === 'chore_history'
              ? 'chore-history'
              : v;
      const hash = slug ? `#/${slug}` : '#/';
      if (typeof window !== 'undefined' && window.location.hash !== hash) {
        window.history.pushState(null, '', hash);
      }
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [dispatch]
  );
  return { activeView, navigate };
}

/** Household preferences stored in the DB (mute, chore suggestions). */
export function useHouseholdPrefs() {
  const { data } = useGetPrefsQuery();
  const [update] = useUpdatePrefsMutation();
  return {
    muted: data?.global_mute ?? false,
    choreSuggestions: data?.chore_suggestions ?? [],
    setMuted: useCallback((v: boolean) => update({ global_mute: v }), [update]),
    setChoreSuggestions: useCallback((v: string[]) => update({ chore_suggestions: v }), [update]),
  };
}

/** Per-device UI preferences (Redux, persisted). */
export function useUiPref<K extends keyof UiState>(key: K): [UiState[K], (v: UiState[K]) => void] {
  const dispatch = useAppDispatch();
  const value = useAppSelector((s) => s.ui[key]);
  const setter = useCallback(
    (v: UiState[K]) => {
      const actions: Partial<{ [P in keyof UiState]: (v: any) => any }> = {
        activeView: setActiveView,
        sideNavCollapsed: setSideNavCollapsed,
        headerMinimized: setHeaderMinimized,
        hideCompletedChores: setHideCompletedChores,
        plannerViewMode: setPlannerViewMode,
        activePersonId: setActivePersonId,
        parentManageMode: setParentManageMode,
        seasonalCharacters: setSeasonalCharacters,
        seasonalScene: setSeasonalScene,
        snowDensity: setSnowDensity,
        seasonalCalmMode: setSeasonalCalmMode,
        ambientIdleEnabled: setAmbientIdleEnabled,
        ambientIdleMinutes: setAmbientIdleMinutes,
        screensaverMinutes: setScreensaverMinutes,
        hideOfflineNotices: setHideOfflineNotices,
      };
      const action = actions[key];
      if (action) dispatch(action(v));
    },
    [dispatch, key]
  );
  return [value, setter];
}

/**
 * Active season/event (null when seasonal themes are off).
 *
 * Two freshness guarantees, because a wall tablet can stay open for weeks:
 *  · a 10-minute poll picks up a window that opened or closed while the screen was on;
 *  · AppContext invalidates the `Seasonal` tag on midnight rollover / device wake, so
 *    the theme, sound and badge flip on the day after an event ends instead of waiting
 *    for someone to open Settings and toggle the override (that was the bug).
 */
export function useSeason() {
  const { data } = useGetSeasonalQuery(undefined, { pollingInterval: 10 * 60 * 1000 });

  const result = useMemo(() => {
    const season = data?.active?.season ?? null;
    const event = data?.active?.event ?? null;
    // An event (e.g. Halloween) always takes precedence over the base season
    const theme = event ?? season;
    const enabled = data?.settings?.seasonal_themes_enabled ?? false;
    const accent = enabled && theme?.accent ? theme.accent : null;
    const emoji = enabled && theme?.emoji ? theme.emoji : null;
    const christmasEvent = data?.events?.find((e: any) => e.key === 'christmas');
    const isChristmasEnabled = (christmasEvent ? Boolean(christmasEvent.enabled) : true) || (data?.settings?.forced_theme === 'christmas');
    const fallingSnowEnabled = enabled && isChristmasEnabled && (data?.settings?.falling_snow_enabled ?? true);

    return {
      season,
      event,
      theme: enabled ? theme : null,
      enabled,
      accent,
      emoji,
      fallingSnowEnabled,
      forcedTheme: data?.settings?.forced_theme || null,
    };
  }, [data]);

  useEffect(() => {
    if (result.accent) {
      document.documentElement.style.setProperty('--cr-season-accent', result.accent);
    } else {
      document.documentElement.style.removeProperty('--cr-season-accent');
    }
  }, [result.accent]);

  return result;
}

/**
 * Effective sound theme. If the user picked 'auto', the active event's (then season's) sound is used,
 * falling back to the default sounds.
 */
export function useSoundTheme(): { chosen: SoundTheme; effective: Exclude<SoundTheme, 'auto'> } {
  const { data } = useGetSeasonalQuery();
  const chosen = (data?.settings?.sound_theme ?? 'auto') as SoundTheme;
  if (chosen !== 'auto') return { chosen, effective: chosen };
  const seasonal = (data?.active?.event?.sound_key || data?.active?.season?.sound_key) as Exclude<SoundTheme, 'auto'> | null;
  return { chosen, effective: seasonal || 'default' };
}
