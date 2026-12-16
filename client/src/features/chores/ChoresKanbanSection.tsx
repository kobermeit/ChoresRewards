import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useAppDispatch, useAppSelector } from '../../store';
import {
  clearChoreCompletionOverride,
  pruneChoreCompletionOverrides,
  setChoreCompletionOverride,
} from '../../store/uiSlice';
import { apiGet, apiPost } from '../../api';
import { Chore, ExtraChore, Person } from '../../types';
import { Button, IconButton, PillButton, Input, PageContainer, ResponsiveGrid, UserAvatar } from '../../components/ui';
import { Modal } from '../../components/common/Modal';
import { useUiPref, useSeason } from '../../hooks/useSettings';
import { useTimer } from '../../context/TimerContext';
import { fireCelebrationFireworks, fireChoreConfetti } from '../../services/celebrationService';
import { BODY_CHALLENGES, detectChoreIcon, isChoreScheduledForDate } from './choreUtils';
import { ChoreCard } from './components/ChoreCard';
import { ErrorBoundary } from '../../components/common/ErrorBoundary';
import { ChoreKanbanColumn } from './components/ChoreKanbanColumn';
import { ChoreCelebrationModal } from './components/ChoreCelebrationModal';
import { ChoreDetailModal } from './components/ChoreDetailModal';
import { WeeklyMilestoneModal } from './components/WeeklyMilestoneModal';
import { AdjustPointsModal } from './components/AdjustPointsModal';

const EMPTY_CHORE_OVERRIDES: Record<string, boolean> = {};

export interface ChoresKanbanSectionProps {
  isStandalonePage?: boolean;
}

export const ChoresKanbanSection: React.FC<ChoresKanbanSectionProps> = ({ isStandalonePage = false }) => {
  const dispatch = useAppDispatch();
  const choreOverrides = useAppSelector((s) => s.ui.choreCompletionOverrides || EMPTY_CHORE_OVERRIDES);
  const {
    data,
    refresh,
    lastFetchedAt,
    playSound,
    showToast,
    formatRewardValue,
    selectedChorePersonId,
    setSelectedChorePersonId,
    activeUser,
    isParent,
    isChild,
    openEditChoreModal,
  } = useApp();

  const seasonInfo = useSeason();
  const { activeTimers, startChoreTimer, stopChoreTimer } = useTimer();

  useEffect(() => {
    if (isChild && activeUser) {
      setSelectedChorePersonId(activeUser.id);
    }
  }, [isChild, activeUser?.id, setSelectedChorePersonId]);

  const [hideCompleted, setHideCompleted] = useUiPref('hideCompletedChores');
  const [flippedChores, setFlippedChores] = useState<Record<number, boolean>>({});

  // Focus and flip active chore timer when clicked in bottom dock
  useEffect(() => {
    const handleFocus = (e: any) => {
      const choreId = e.detail?.choreId;
      if (choreId) {
        setFlippedChores((prev) => ({ ...prev, [choreId]: true }));
        setTimeout(() => {
          const el = document.querySelector(`[data-chore-id="${choreId}"]`);
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 80);
      }
    };
    window.addEventListener('cr:focus-chore-timer', handleFocus);
    return () => window.removeEventListener('cr:focus-chore-timer', handleFocus);
  }, []);

  // Modals state
  const [editingPersonModal, setEditingPersonModal] = useState<Person | null>(null);
  const [editingNameVal, setEditingNameVal] = useState('');
  const [choreToDelete, setChoreToDelete] = useState<Chore | null>(null);
  const [detailChore, setDetailChore] = useState<Chore | null>(null);
  const [extraModalPerson, setExtraModalPerson] = useState<Person | null>(null);
  const [profileModalPerson, setProfileModalPerson] = useState<Person | null>(null);
  const [profileDetails, setProfileDetails] = useState<any>(null);

  // Celebration state
  const [celebrationPerson, setCelebrationPerson] = useState<Person | null>(null);
  const [celebrationStep, setCelebrationStep] = useState<'intro' | 'quiz' | 'body' | 'bonus'>('intro');
  const [activeQuizQuestion, setActiveQuizQuestion] = useState<any>(null);
  const [selectedQuizAnswer, setSelectedQuizAnswer] = useState<number | null>(null);
  const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
  const [bodyChallengeText, setBodyChallengeText] = useState<string>('');
  const [bonusAwarded, setBonusAwarded] = useState<number | null>(null);
  const [spinningBonus, setSpinningBonus] = useState(false);
  const [pointsModalOpen, setPointsModalOpen] = useState(false);
  const [milestoneCelebration, setMilestoneCelebration] = useState<{
    person: Person;
    choreTitle: string;
    bonusPoints: number;
    totalPoints: number;
  } | null>(null);

  const chores: Chore[] = data?.chores || [];
  const family: Person[] = data?.family || [];
  const isCash = Boolean(data?.config?.is_cash_mode);

  // Day Navigation state (past days completion support)
  // Local fallback uses the *local* calendar day (not UTC), so the first paint can never
  // land on "yesterday" for households east/west of UTC. The server's household date wins
  // as soon as the bootstrap payload arrives.
  const localDay = (): string => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  };
  const local = localDay();
  const serverToday = data?.current_date;
  const todayDateStr = (serverToday && serverToday >= local) ? serverToday : local;
  const [selectedDate, setSelectedDate] = useState<string>(todayDateStr);
  const [displayedDate, setDisplayedDate] = useState<string>(todayDateStr);
  const [pastChoresCache, setPastChoresCache] = useState<Record<string, Chore[]>>({});
  const [isLoadingPast, setIsLoadingPast] = useState(false);
  const prevActiveChoresRef = useRef<Chore[]>(chores);
  /** True while the user is parked on "today" — those users follow the day rollover. */
  const followTodayRef = useRef(true);

  // Follow the household clock & device wake: when "today" changes
  useEffect(() => {
    const cur = (serverToday && serverToday >= local) ? serverToday : local;
    if (followTodayRef.current && selectedDate !== cur) {
      setSelectedDate(cur);
      setDisplayedDate(cur);
    }
  }, [serverToday, local, selectedDate]);

  // Check on visibility change (e.g. tablet waking up the next day)
  useEffect(() => {
    const handleVis = () => {
      if (!document.hidden && followTodayRef.current) {
        const curLocal = localDay();
        if (selectedDate < curLocal) {
          setSelectedDate(curLocal);
          setDisplayedDate(curLocal);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVis);
    return () => document.removeEventListener('visibilitychange', handleVis);
  }, [selectedDate]);

  const shiftDate = (baseIso: string, offsetDays: number): string => {
    const [y, m, d] = baseIso.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + offsetDays));
    return date.toISOString().slice(0, 10);
  };

  const isToday = selectedDate === todayDateStr;
  const yesterdayDateStr = shiftDate(todayDateStr, -1);
  const isYesterday = selectedDate === yesterdayDateStr;

  const formattedDateLabel = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d));
    // Consistent 3-character format across all days (e.g. "Sun 25 Oct", "Sat 24 Oct", "Mon 19 Oct")
    return dateObj.toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }, [selectedDate]);

  const handleStepDate = (direction: -1 | 1) => {
    if (direction === 1 && isToday) return;
    const newDate = shiftDate(selectedDate, direction);
    if (direction === 1 && newDate > todayDateStr) return;
    // Only stay in "follow today" mode when the user lands back on today.
    followTodayRef.current = newDate === todayDateStr;
    setSelectedDate(newDate);
  };

  const loadPastChores = async (targetDate: string, force = false) => {
    if (!force && pastChoresCache[targetDate]) {
      setDisplayedDate(targetDate);
      setIsLoadingPast(false);
      return;
    }
    setIsLoadingPast(true);
    try {
      const res = await apiGet<{ success: boolean; chores: Chore[] }>(`get_chores?date=${targetDate}`);
      if (res?.chores) {
        setPastChoresCache((prev) => ({ ...prev, [targetDate]: res.chores }));
        setDisplayedDate(targetDate);
      }
    } catch (err) {
      console.error('Failed to load past chores', err);
    } finally {
      setIsLoadingPast(false);
    }
  };

  useEffect(() => {
    if (!isToday) {
      loadPastChores(selectedDate);
    } else {
      setDisplayedDate(todayDateStr);
      setIsLoadingPast(false);
    }
  }, [selectedDate, isToday, todayDateStr]);

  // Invalidate cached past-day chores whenever bootstrap refreshes (e.g. after ChoreModal save/delete)
  const prevFetchedAtRef = useRef(lastFetchedAt);
  useEffect(() => {
    if (!lastFetchedAt || prevFetchedAtRef.current === lastFetchedAt) return;
    prevFetchedAtRef.current = lastFetchedAt;
    setPastChoresCache({});
    if (!isToday) {
      loadPastChores(selectedDate, true);
    }
  }, [lastFetchedAt, isToday, selectedDate]);

  const isDateCached = isToday || Boolean(pastChoresCache[selectedDate]);
  const effectiveDate = isDateCached ? selectedDate : displayedDate;

  // Prune optimistic chore completion overrides once server data confirms them
  useEffect(() => {
    const serverList = isToday ? chores : pastChoresCache[selectedDate];
    if (serverList && serverList.length > 0) {
      dispatch(pruneChoreCompletionOverrides({ date: effectiveDate, chores: serverList }));
    }
  }, [isToday, chores, pastChoresCache, selectedDate, effectiveDate, dispatch]);

  const activeChores: Chore[] = useMemo(() => {
    let base: Chore[];
    if (isToday) {
      prevActiveChoresRef.current = chores;
      base = chores;
    } else if (pastChoresCache[selectedDate]) {
      prevActiveChoresRef.current = pastChoresCache[selectedDate];
      base = pastChoresCache[selectedDate];
    } else {
      base = prevActiveChoresRef.current || chores;
    }
    if (!choreOverrides || Object.keys(choreOverrides).length === 0) return base;
    return base.map((c) => {
      const overrideKey = `${effectiveDate}::${c.id}`;
      if (overrideKey in choreOverrides) {
        return { ...c, completed: choreOverrides[overrideKey] };
      }
      return c;
    });
  }, [isToday, chores, pastChoresCache, selectedDate, effectiveDate, choreOverrides]);

  const selectedPerson = useMemo(() => {
    if (!selectedChorePersonId) return null;
    return family.find((f) => f.id === selectedChorePersonId) || null;
  }, [family, selectedChorePersonId]);

  const overdueIds = useMemo(() => {
    const set = new Set<number>();
    const now = new Date();
    activeChores.forEach((c) => {
      if (!c.completed && c.due_datetime) {
        const d = new Date(c.due_datetime.replace(' ', 'T'));
        if (!isNaN(d.getTime()) && d < now) {
          set.add(c.id);
        }
      }
    });
    return set;
  }, [activeChores]);

  const toggleChoreFlip = (choreId: number, flip?: boolean) => {
    setFlippedChores((prev) => ({
      ...prev,
      [choreId]: flip !== undefined ? flip : !prev[choreId],
    }));
  };

  const handleCompleteChore = async (
    chore: Chore,
    person: Person,
    meta?: { actual_seconds?: number; target_seconds?: number; timer_status?: string }
  ) => {
    stopChoreTimer(chore.id);
    setFlippedChores((prev) => ({ ...prev, [chore.id]: false }));
    const overrideKey = `${selectedDate}::${chore.id}`;
    dispatch(setChoreCompletionOverride({ key: overrideKey, completed: true }));
    try {
      const res = await apiPost<{
        success: boolean;
        offline?: boolean;
        earned_badges?: any[];
        all_done?: boolean;
        bonus_awarded?: number;
        new_points?: number;
      }>('complete_chore', {
        chore_id: chore.id,
        for_date: selectedDate,
        actual_seconds: meta?.actual_seconds ?? 0,
        target_seconds: meta?.target_seconds ?? chore.duration_seconds ?? null,
        timer_status: meta?.timer_status,
      });

      if (res.success) {
        playSound('chore_complete');
        fireChoreConfetti();

        if (res.offline) {
          return;
        }

        if (res.bonus_awarded && res.bonus_awarded > 0) {
          playSound('celebration');
          fireCelebrationFireworks();
          setMilestoneCelebration({
            person,
            choreTitle: chore.title,
            bonusPoints: res.bonus_awarded,
            totalPoints: res.new_points ?? Number(person.points || 0) + res.bonus_awarded,
          });
        } else if (res.all_done) {
          fireCelebrationFireworks();
          setCelebrationPerson(person);
          setCelebrationStep('intro');
          setBodyChallengeText(BODY_CHALLENGES[Math.floor(Math.random() * BODY_CHALLENGES.length)]);
          setBonusAwarded(null);
          setSelectedQuizAnswer(null);
          setQuizFeedback(null);

          apiGet<{ success: boolean; question: any }>('quiz/daily')
            .then((qRes) => {
              if (qRes?.success && qRes.question) {
                setActiveQuizQuestion(qRes.question);
              }
            })
            .catch(() => {});
        }

        if (!isToday) {
          loadPastChores(selectedDate, true);
        }
        await refresh();
      } else {
        dispatch(clearChoreCompletionOverride(overrideKey));
      }
    } catch (err: any) {
      dispatch(clearChoreCompletionOverride(overrideKey));
      showToast(err?.message || 'Failed to complete chore', { type: 'error' });
    }
  };

  const handleUndoChore = async (choreId: number) => {
    const overrideKey = `${selectedDate}::${choreId}`;
    dispatch(setChoreCompletionOverride({ key: overrideKey, completed: false }));
    try {
      const res = await apiPost<{ success?: boolean; offline?: boolean }>('undo_complete_chore', {
        chore_id: choreId,
        for_date: selectedDate,
      });
      if (res?.offline) return;
      if (!isToday) {
        loadPastChores(selectedDate, true);
      }
      await refresh();
    } catch (err: any) {
      dispatch(clearChoreCompletionOverride(overrideKey));
      showToast(err?.message || 'Failed to undo chore', { type: 'error' });
    }
  };

  const handleDeleteChore = async (chore: Chore, permanent: boolean) => {
    stopChoreTimer(chore.id);
    setFlippedChores((prev) => ({ ...prev, [chore.id]: false }));
    try {
      if (permanent) {
        await apiPost('delete_chore', { chore_id: chore.id });
      } else {
        await apiPost('skip_chore_today', { chore_id: chore.id });
      }
      setChoreToDelete(null);
      await refresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete chore', { type: 'error' });
    }
  };

  const handleSaveName = async () => {
    if (!editingPersonModal || !editingNameVal.trim()) return;
    try {
      await apiPost('update_person', {
        person_id: editingPersonModal.id,
        name: editingNameVal.trim(),
      });
      setEditingPersonModal(null);
      await refresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update name', { type: 'error' });
    }
  };

  const handleOpenProfile = async (person: Person) => {
    setProfileModalPerson(person);
    try {
      const res = await apiGet<{ success: boolean; person: any }>(`person_profile?id=${person.id}`);
      if (res?.success) {
        setProfileDetails(res.person);
      }
    } catch {
      // ignore
    }
  };

  const handleClaimExtraChore = async (ec: ExtraChore, person: Person) => {
    try {
      await apiPost('claim_extra_chore', {
        extra_chore_id: ec.id,
        extra_id: ec.id,
        person_id: person.id,
      });
      setExtraModalPerson(null);
      showToast(`Added "${ec.title}" for ${person.name}!`);
      await refresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to pick job', { type: 'error' });
    }
  };

  const handleAnswerQuiz = (idx: number) => {
    setSelectedQuizAnswer(idx);
    const correctIdx = activeQuizQuestion.correct_index ?? activeQuizQuestion.answer;
    if (idx === correctIdx) {
      setQuizFeedback('🎉 Correct! Amazing job!');
      playSound('quiz_correct');
    } else {
      setQuizFeedback('Not quite, but great effort! Keep learning!');
      playSound('quiz_wrong');
    }
  };

  const handleSpinBonus = async () => {
    if (!celebrationPerson) return;
    setSpinningBonus(true);
    try {
      const won = Math.floor(Math.random() * 5) + 1;
      await apiPost('award_bonus_points', {
        person_id: celebrationPerson.id,
        points: won,
        reason: 'Daily All-Done Bonus',
      });
      setBonusAwarded(won);
      playSound('fanfare');
      fireCelebrationFireworks();
      await refresh();
    } catch {
      setBonusAwarded(2);
    } finally {
      setSpinningBonus(false);
    }
  };

  const availableExtraChores = (data?.extra_chores || []).filter((ec: ExtraChore) => ec.enabled);

  return (
    <PageContainer
      id="chores-section"
      className={isStandalonePage ? '' : 'chores-section'}
      title="Family Chores"
      icon="fas fa-list-check"
      iconClass="section-icon-chores"
      boxed={!isStandalonePage}
      actions={
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {!isChild && (
            <Button
              variant="outline"
              size="sm"
              icon="fas fa-coins"
              collapseOnMobile
              onClick={() => setPointsModalOpen(true)}
              title="Add or deduct points for a family member"
            >
              Points
            </Button>
          )}
        </div>
      }
      toolbar={
        <div className="chores-member-filter-bar">
          {/* Day Navigation Row */}
          <div className="chores-date-nav-row">
            <div
              className="chores-date-nav-pill"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: 'rgba(15, 23, 42, 0.65)',
                border: isToday ? '1px solid rgba(255, 255, 255, 0.12)' : '1px solid rgba(245, 158, 11, 0.45)',
                borderRadius: 'var(--radius-pill, 999px)',
                padding: '2px 8px',
                flexShrink: 0,
              }}
            >
              <IconButton
                size="sm"
                variant="ghost"
                icon="fas fa-chevron-left"
                aria-label="Previous day"
                title="Previous day"
                style={{ width: 26, height: 26 }}
                onClick={() => handleStepDate(-1)}
              />
              <span
                style={{
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  color: isToday ? '#f8fafc' : '#fbbf24',
                  padding: '0 4px',
                  minWidth: 96,
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  userSelect: 'none',
                  display: 'inline-block',
                }}
              >
                {formattedDateLabel}
              </span>
              <IconButton
                size="sm"
                variant="ghost"
                icon="fas fa-chevron-right"
                aria-label="Next day"
                title="Next day"
                disabled={isToday}
                style={{ width: 26, height: 26, opacity: isToday ? 0.35 : 1 }}
                onClick={() => handleStepDate(1)}
              />
              {!isToday && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                  followTodayRef.current = true;
                  setSelectedDate(todayDateStr);
                }}
                  style={{ fontSize: '0.72rem', padding: '1px 8px', height: 22, borderRadius: 999, marginLeft: 2 }}
                >
                  Today
                </Button>
              )}
            </div>

            <IconButton
              shape="circle"
              variant={hideCompleted ? 'primary' : 'ghost'}
              className={`shopping-toolbar-btn shopping-icon-btn chores-mobile-hide-toggle${hideCompleted ? ' active' : ''}`}
              onClick={() => setHideCompleted(!hideCompleted)}
              icon={hideCompleted ? 'fas fa-eye-slash' : 'fas fa-eye'}
              aria-label={hideCompleted ? 'Show Completed Chores' : 'Hide Completed Chores'}
              title={hideCompleted ? 'Show Completed Chores' : 'Hide Completed Chores'}
            />
          </div>

          {/* Family Member Filter Pills Row */}
          <div className="chores-family-pills-row">
            <PillButton
              onClick={() => setSelectedChorePersonId(null)}
              icon="fas fa-users"
              className="member-filter-pill member-filter-all"
              title="All Family"
              style={{
                padding: '6px 14px',
                border: !selectedPerson ? '2px solid var(--color-primary)' : '1px solid rgba(148,163,184,0.28)',
                background: !selectedPerson ? 'var(--color-primary)' : 'rgba(15,23,42,0.45)',
                color: !selectedPerson ? '#ffffff' : 'var(--cr-text-primary)',
                fontWeight: 800,
                fontSize: '0.9rem',
                boxShadow: !selectedPerson ? '0 3px 12px rgba(59,130,246,0.35)' : 'none',
              }}
            >
              All Family
            </PillButton>

            {family.map((person) => {
              const pPending = activeChores.filter(
                (c) =>
                  (c.assigned_to_id === person.id || c.assigned_to === person.name) &&
                  !c.deleted &&
                  !c.completed &&
                  isChoreScheduledForDate(c, effectiveDate)
              ).length;
              const isSelected = selectedPerson?.id === person.id;
              return (
                <PillButton
                  key={person.id}
                  onClick={() => setSelectedChorePersonId(isSelected ? null : person.id)}
                  className="member-filter-pill"
                  title={`${person.name} (${pPending > 0 ? `${pPending} left` : 'All done'})`}
                  style={{
                    padding: '4px 12px 4px 6px',
                    border: isSelected
                      ? `2px solid ${person.color || '#60a5fa'}`
                      : '1px solid rgba(148,163,184,0.28)',
                    background: isSelected
                      ? person.color || 'rgba(59,130,246,0.28)'
                      : 'rgba(15,23,42,0.45)',
                    color: isSelected ? '#0f172a' : 'var(--cr-text-primary)',
                    fontWeight: 800,
                    fontSize: '0.9rem',
                    boxShadow: isSelected ? '0 3px 12px rgba(0,0,0,0.28)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <UserAvatar
                    avatar={person.avatar}
                    name={person.name}
                    color={person.color}
                    size={26}
                    borderWidth={1.5}
                  />
                  <span className="member-filter-name">{person.name}</span>
                  <span
                    className="member-filter-badge"
                    style={{
                      fontSize: '0.75rem',
                      padding: '1px 7px',
                      borderRadius: 'var(--radius-pill)',
                      background: isSelected ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.12)',
                      color: isSelected ? '#f8fafc' : '#cbd5e1',
                      fontWeight: 800,
                    }}
                  >
                    {pPending > 0 ? `${pPending} left` : '✓'}
                  </span>
                </PillButton>
              );
            })}

            <IconButton
              shape="circle"
              variant={hideCompleted ? 'primary' : 'ghost'}
              className={`shopping-toolbar-btn shopping-icon-btn chores-desktop-hide-toggle${hideCompleted ? ' active' : ''}`}
              style={{ marginLeft: 'auto', flexShrink: 0 }}
              onClick={() => setHideCompleted(!hideCompleted)}
              icon={hideCompleted ? 'fas fa-eye-slash' : 'fas fa-eye'}
              aria-label={hideCompleted ? 'Show Completed Chores' : 'Hide Completed Chores'}
              title={hideCompleted ? 'Show Completed Chores' : 'Hide Completed Chores'}
            />
          </div>
        </div>
      }
    >
      <div style={{ position: 'relative', minHeight: 280 }}>
        {isLoadingPast && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 50,
              background: 'rgba(15, 23, 42, 0.55)',
              backdropFilter: 'blur(3px)',
              borderRadius: 14,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              pointerEvents: 'none',
              animation: 'fadeIn 0.15s ease',
            }}
          >
            <i className="fas fa-circle-notch fa-spin" style={{ fontSize: '2rem', color: '#38bdf8' }} />
            <span style={{ fontSize: '0.88rem', fontWeight: 600, color: '#f8fafc', letterSpacing: '0.02em' }}>
              Loading {formattedDateLabel}…
            </span>
          </div>
        )}

        {selectedPerson ? (
        <div className="single-person-chore-view">
          {(() => {
            const pChores = activeChores.filter(
              (c) =>
                (c.assigned_to_id === selectedPerson.id || c.assigned_to === selectedPerson.name) &&
                !c.deleted &&
                isChoreScheduledForDate(c, effectiveDate)
            );
            const pending = pChores.filter((c) => !c.completed);
            const completed = pChores.filter((c) => c.completed);
            const visible = hideCompleted ? pending : [...pending, ...completed];
            const completeLabel = activeUser && activeUser.id === selectedPerson.id ? 'Complete' : `Complete for ${selectedPerson.name}`;

            if (visible.length === 0) {
              if (isLoadingPast) {
                return <div style={{ minHeight: 180 }} />;
              }
              return (
                <div className="no-chores-banner">
                  <div className="no-chores-emoji">🎉</div>
                  <div className="no-chores-text">ALL DONE!</div>
                  <div className="no-chores-subtext">No pending chores for {selectedPerson.name}</div>
                </div>
              );
            }

            const userHasActiveTimer = visible.some((c) => Boolean(activeTimers[c.id]?.isRunning));

            return (
              <ResponsiveGrid minColWidth="240px" gap="18px">
                {visible.map((chore) => (
                  <ErrorBoundary key={chore.id} level="card" title={chore.title}>
                    <ChoreCard
                    key={chore.id}
                    chore={chore}
                    person={selectedPerson}
                    isCash={isCash}
                    isParent={Boolean(isParent)}
                    isOverdue={!chore.completed && (overdueIds.has(chore.id) || Boolean(chore.is_overdue))}
                    completeBtnLabel={completeLabel}
                    isFlipped={Boolean(flippedChores[chore.id])}
                    activeTimer={activeTimers[chore.id]}
                    userHasActiveTimer={userHasActiveTimer}
                    onComplete={handleCompleteChore}
                    onUndo={handleUndoChore}
                    onStartTimer={startChoreTimer}
                    onToggleFlip={toggleChoreFlip}
                    onEdit={(c) => openEditChoreModal(c)}
                    onDelete={(c) => setChoreToDelete(c)}
                    onShowDetails={setDetailChore}
                    />
                  </ErrorBoundary>
                ))}
              </ResponsiveGrid>
            );
          })()}
        </div>
      ) : (
        <div id="kanban">
          {family.map((person) => {
            const personChores = activeChores.filter(
              (c) =>
                (c.assigned_to_id === person.id || c.assigned_to === person.name) &&
                !c.deleted &&
                isChoreScheduledForDate(c, effectiveDate)
            );
            const completeLabel = activeUser && activeUser.id === person.id ? 'Complete' : `Complete for ${person.name}`;

            return (
              <ChoreKanbanColumn
                key={person.id}
                person={person}
                chores={personChores}
                hideCompleted={Boolean(hideCompleted)}
                overdueIds={overdueIds}
                isCash={isCash}
                isParent={Boolean(isParent)}
                completeBtnLabel={completeLabel}
                flippedChores={flippedChores}
                availableExtraChores={availableExtraChores}
                isLoading={isLoadingPast}
                onOpenProfile={handleOpenProfile}
                onSelectPerson={(pid) => setSelectedChorePersonId(pid)}
                onEditName={(p) => {
                  setEditingPersonModal(p);
                  setEditingNameVal(p.name);
                }}
                onPickExtra={(p) => setExtraModalPerson(p)}
                onAddChore={(pid) => openEditChoreModal(null, pid)}
                onCompleteChore={handleCompleteChore}
                onUndoChore={handleUndoChore}
                onStartTimer={startChoreTimer}
                onToggleFlip={toggleChoreFlip}
                onEditChore={(c) => openEditChoreModal(c)}
                onDeleteChore={(c) => setChoreToDelete(c)}
                onShowChoreDetails={setDetailChore}
              />
            );
          })}
        </div>
      )}
      </div>

      {/* Edit Person Name Modal */}
      <Modal
        open={Boolean(editingPersonModal)}
        onClose={() => setEditingPersonModal(null)}
        title="Edit Name"
        icon="fas fa-user-edit"
        maxWidth={440}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%' }}>
            <Button variant="secondary" onClick={() => setEditingPersonModal(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSaveName}>
              Save Name
            </Button>
          </div>
        }
      >
        <Input
          label="Enter new name"
          value={editingNameVal}
          onChange={(e) => setEditingNameVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSaveName();
          }}
          autoFocus
          placeholder="Enter new name"
        />
      </Modal>

      {/* Delete / Skip Chore Modal */}
      <Modal
        open={Boolean(choreToDelete)}
        onClose={() => setChoreToDelete(null)}
        title={choreToDelete?.is_daily || choreToDelete?.days_of_week ? 'Delete Daily Chore' : 'Delete Chore'}
        icon="fas fa-trash-alt"
        maxWidth={480}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, width: '100%', flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={() => setChoreToDelete(null)}>
              Cancel
            </Button>
            {(choreToDelete?.is_daily || choreToDelete?.days_of_week) && (
              <Button
                variant="secondary"
                style={{ color: '#fbbf24', borderColor: 'rgba(251, 191, 36, 0.4)' }}
                onClick={() => choreToDelete && handleDeleteChore(choreToDelete, false)}
              >
                Skip for Today
              </Button>
            )}
            <Button
              variant="danger"
              onClick={() => choreToDelete && handleDeleteChore(choreToDelete, true)}
            >
              {choreToDelete?.is_daily || choreToDelete?.days_of_week ? 'Delete Permanently' : 'Delete Chore'}
            </Button>
          </div>
        }
      >
        {choreToDelete && (
          <div style={{ fontSize: '1.05rem', color: 'var(--cr-text-primary)', lineHeight: 1.4 }}>
            {choreToDelete.is_daily || choreToDelete.days_of_week
              ? 'Do you want to delete this daily chore permanently, or just for today?'
              : `Are you sure you want to delete "${choreToDelete.title}"?`}
          </div>
        )}
      </Modal>

      {/* Extra Chores Modal */}
      <Modal
        open={Boolean(extraModalPerson)}
        onClose={() => setExtraModalPerson(null)}
        title={extraModalPerson ? `Extra Chores for ${extraModalPerson.name}` : 'Extra Chores'}
        icon="fas fa-bolt"
        maxWidth={540}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
            <Button variant="secondary" onClick={() => setExtraModalPerson(null)}>
              Close
            </Button>
          </div>
        }
      >
        {extraModalPerson && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ opacity: 0.75, fontSize: '0.88rem', margin: 0 }}>
              Want to earn extra rewards? Pick an extra job below!
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {availableExtraChores.map((ec) => (
                <div
                  key={ec.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 14px',
                    borderRadius: 'var(--card-radius)',
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid var(--color-border-subtle)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: '1.5rem' }}>{detectChoreIcon(ec.title, ec.icon)}</span>
                    <div>
                      <div style={{ fontWeight: 700 }}>{ec.title}</div>
                      <div style={{ fontSize: '0.8rem', color: '#fbbf24', fontWeight: 700 }}>
                        +{formatRewardValue(ec.points)}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleClaimExtraChore(ec, extraModalPerson)}
                  >
                    Pick Job
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Profile & Badges Modal */}
      <Modal
        open={Boolean(profileModalPerson)}
        onClose={() => setProfileModalPerson(null)}
        title={profileModalPerson ? `${profileModalPerson.name}'s Profile` : 'Profile & Badges'}
        icon="fas fa-id-badge"
        maxWidth={540}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
            <Button variant="secondary" onClick={() => setProfileModalPerson(null)}>
              Close
            </Button>
          </div>
        }
      >
        {profileModalPerson && (() => {
          const pColor = profileModalPerson.color || '#555';
          const totalPts = Number((profileModalPerson.points || 0) + (profileModalPerson.bonus_points || 0));
          const streak = profileDetails?.streak?.current_streak ?? profileModalPerson.streak?.current_streak ?? 0;
          const bestStreak = profileDetails?.streak?.longest_streak ?? profileModalPerson.streak?.longest_streak ?? 0;
          const totalDone = profileDetails?.total_completed ?? profileModalPerson.total_completed ?? 0;
          const allBadges = profileDetails?.badges || data?.badge_definitions || [];
          const earnedCount = allBadges.filter((b: any) => b.earned).length;

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                className="profile-hero"
                style={{ background: `${pColor}22`, border: `2px solid ${pColor}` }}
              >
                <UserAvatar
                  avatar={profileModalPerson.avatar}
                  name={profileModalPerson.name}
                  color={profileModalPerson.color}
                  size={76}
                  borderWidth={3.5}
                />
                <h1 className="profile-name">{profileModalPerson.name}</h1>
                <div className="profile-stats-row">
                  <div className="profile-stat">
                    <div className="profile-stat-value">{totalDone}</div>
                    <div className="profile-stat-label">Chores Done</div>
                  </div>
                  <div className="profile-stat">
                    <div className="profile-stat-value">
                      {isCash ? `$${totalPts.toFixed(2)}` : totalPts.toFixed(2)}
                    </div>
                    <div className="profile-stat-label">{isCash ? 'Balance' : 'Points'}</div>
                  </div>
                  <div className="profile-stat">
                    <div className="profile-stat-value">🔥 {streak}</div>
                    <div className="profile-stat-label">Day Streak</div>
                  </div>
                  <div className="profile-stat">
                    <div className="profile-stat-value">
                      {earnedCount}/{allBadges.length}
                    </div>
                    <div className="profile-stat-label">Badges</div>
                  </div>
                </div>
                {bestStreak > streak && bestStreak > 0 && (
                  <div className="profile-best-streak">Best streak: {bestStreak} days 🏅</div>
                )}
              </div>
              <h2 className="profile-section-title" style={{ marginTop: 12 }}>
                Badge Collection
              </h2>
              <div className="profile-badge-grid">
                {allBadges.map((b: any) => {
                  const earned = Boolean(b.earned);
                  return (
                    <div
                      key={b.key}
                      className={`profile-badge-card ${earned ? 'badge-earned' : 'badge-locked'}`}
                    >
                      <div className="profile-badge-emoji">{b.emoji}</div>
                      <div className="profile-badge-name">{b.name}</div>
                      <div className="profile-badge-desc">{b.desc}</div>
                      {!earned && (
                        <div className="badge-locked-label">
                          <i className="fas fa-lock" /> Locked
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Tap a chore card → read-only detail modal (kids/family) */}
      <ChoreDetailModal
        chore={detailChore ? (activeChores.find((c) => c.id === detailChore.id) || detailChore) : null}
        person={
          detailChore
            ? family.find(
                (p) =>
                  p.id === detailChore.assigned_to_id || p.name === detailChore.assigned_to
              ) || null
            : null
        }
        isCash={isCash}
        onClose={() => setDetailChore(null)}
        onComplete={(chore, person) => {
          setDetailChore(null);
          handleCompleteChore(chore, person);
        }}
        onUndo={(choreId) => {
          setDetailChore(null);
          handleUndoChore(choreId);
        }}
        onStartTimer={(chore) => {
          setDetailChore(null);
          startChoreTimer(chore);
          toggleChoreFlip(chore.id, true);
        }}
      />

      {/* All-Done Multi-step Celebration Modal */}
      <ChoreCelebrationModal
        person={celebrationPerson}
        step={celebrationStep}
        activeQuizQuestion={activeQuizQuestion}
        selectedQuizAnswer={selectedQuizAnswer}
        quizFeedback={quizFeedback}
        bodyChallengeText={bodyChallengeText}
        bonusAwarded={bonusAwarded}
        spinningBonus={spinningBonus}
        formatRewardValue={formatRewardValue}
        onClose={() => setCelebrationPerson(null)}
        onStartQuizOrBody={() => setCelebrationStep(activeQuizQuestion ? 'quiz' : 'body')}
        onAnswerQuiz={handleAnswerQuiz}
        onGoToBody={() => setCelebrationStep('body')}
        onGoToBonus={() => setCelebrationStep('bonus')}
        onSpinBonus={handleSpinBonus}
      />
      {/* Adjust Points Modal */}
      <AdjustPointsModal
        isOpen={pointsModalOpen}
        onClose={() => setPointsModalOpen(false)}
        family={family}
        selectedPersonId={selectedPerson?.id}
        isCash={isCash}
        onSuccess={(name, newPts, isDeductMode, amt) => {
          refresh();
          showToast(
            isDeductMode
              ? `Deducted ${isCash ? `$${amt.toFixed(2)}` : `${amt} pts`} from ${name}. Balance: ${isCash ? `$${newPts.toFixed(2)}` : `${newPts} pts`}`
              : `Added ${isCash ? `$${amt.toFixed(2)}` : `${amt} pts`} to ${name}. Balance: ${isCash ? `$${newPts.toFixed(2)}` : `${newPts} pts`}`,
            { type: 'success' }
          );
        }}
      />

      {/* Weekly Milestone Bonus Modal */}
      <WeeklyMilestoneModal
        isOpen={Boolean(milestoneCelebration)}
        person={milestoneCelebration?.person || null}
        choreTitle={milestoneCelebration?.choreTitle || ''}
        bonusPoints={milestoneCelebration?.bonusPoints || 0}
        totalPoints={milestoneCelebration?.totalPoints || 0}
        isCash={isCash}
        onClaim={() => {
          fireCelebrationFireworks();
          playSound('celebration');
          setMilestoneCelebration(null);
        }}
      />
    </PageContainer>
  );
};

export default ChoresKanbanSection;
