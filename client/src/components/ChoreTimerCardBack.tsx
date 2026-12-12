import React from 'react';
import { useTimer } from '../context/TimerContext';
import { useApp } from '../context/AppContext';
import { Chore, Person } from '../types';
import { CardShell, TimerRing, Button, IconButton } from './ui';

interface ChoreTimerCardBackProps {
  chore: Chore;
  person?: Person;
  onFlipBack: () => void;
  onComplete: (meta?: { actual_seconds?: number; target_seconds?: number; timer_status?: string }) => void;
}

/**
 * Back face of a timed chore card. Renders inside the shared CardShell with the same body padding,
 * gap and action row as ItemCard, so it automatically matches whatever size the front card has.
 */
export const ChoreTimerCardBack: React.FC<ChoreTimerCardBackProps> = ({
  chore,
  person,
  onFlipBack,
  onComplete,
}) => {
  const { getChoreTimer, startChoreTimer, pauseChoreTimer, resumeChoreTimer, stopChoreTimer } = useTimer();
  const { isParent, activeUser } = useApp();

  const isCompletedForAnother = Boolean(isParent && activeUser && person && person.id !== activeUser.id);

  const timer = getChoreTimer(chore.id);
  const total = timer ? timer.totalSeconds : (chore.duration_seconds || 600);
  const remaining = timer ? timer.remainingSeconds : total;
  const isRunning = timer ? timer.isRunning : false;

  const fraction = total > 0 ? Math.max(0, Math.min(1, remaining / total)) : 0;
  // Ring colour ramp stays functional (time left): >35% calm, 15-35% amber, <15% red.
  const timerColor = fraction > 0.35 ? '#10b981' : fraction > 0.15 ? '#f59e0b' : '#ef4444';
  /**
   * The card *edge* is the member's own colour, so a glance across the Kanban tells
   * you whose timer is running (Abby's edge is pink, Gee's is violet). The ring keeps
   * the urgency ramp above, which is the part that has to communicate "time is nearly up".
   */
  const edgeColor = person?.color || timerColor;

  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  const timeFormatted = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  const caption = remaining === 0 ? 'Time Up!' : isRunning ? 'Active' : 'Paused';

  const handleDoneClick = () => {
    const actualSeconds = timer ? Math.max(0, total - remaining) : 0;
    const status = !timer || actualSeconds === 0
      ? 'skipped'
      : (remaining === 0 ? 'timer_expired' : 'completed_early');

    stopChoreTimer(chore.id);
    onComplete({
      actual_seconds: actualSeconds,
      target_seconds: total,
      timer_status: status,
    });
  };

  return (
    <CardShell borderColor={edgeColor} className="cr-chore-timer-card-back">
      <div
        className="cr-item-card-body"
        style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 13, flex: 1, minHeight: 0 }}
      >
        {/* Title row */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
          <h3
            className="cr-item-card-title"
            style={{
              margin: 0,
              fontSize: '1rem',
              fontWeight: 800,
              color: '#f8fafc',
              lineHeight: 1.3,
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={chore.title}
          >
            {chore.title}
          </h3>
          <IconButton
            size="sm"
            variant="ghost"
            icon="fas fa-rotate"
            aria-label="Flip back to chore card"
            title="Flip back to chore card"
            onClick={onFlipBack}
          />
        </div>

        {/* Ring fills all remaining card space */}
        <TimerRing fraction={fraction} color={timerColor} label={timeFormatted} caption={caption} />

        {/* Actions (same row style as the front card) */}
        <div
          className="cr-item-card-actions"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            paddingTop: 8,
            borderTop: '1px solid rgba(255, 255, 255, 0.06)',
            width: '100%',
          }}
        >
          <Button
            size="sm"
            variant="secondary"
            icon={isRunning ? 'fas fa-pause' : 'fas fa-play'}
            collapseOnMobile={false}
            style={{ flex: '0 0 auto', padding: '0 12px', minHeight: 36 }}
            title={isRunning ? 'Pause timer' : timer ? 'Resume timer' : 'Start timer'}
            aria-label={isRunning ? 'Pause timer' : timer ? 'Resume timer' : 'Start timer'}
            onClick={() => {
              if (!timer) startChoreTimer(chore);
              else if (isRunning) pauseChoreTimer(chore.id);
              else resumeChoreTimer(chore.id);
            }}
          >
            {isRunning ? 'Pause' : timer ? 'Resume' : 'Start'}
          </Button>
          <Button
            size="sm"
            variant="success"
            icon="fas fa-check"
            fullWidth
            collapseOnMobile={false}
            style={{ minHeight: 36 }}
            className="btn-complete-chore"
            onClick={handleDoneClick}
          >
            {isCompletedForAnother ? `Done for ${person?.name}` : 'Done'}
          </Button>
        </div>
      </div>
    </CardShell>
  );
};
