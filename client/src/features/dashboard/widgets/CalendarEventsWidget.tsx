import React, { memo } from 'react';
import { CalendarEvent } from '../../../types';
import { SeasonalCardWatermark } from '../SeasonalCardWatermark';

export interface CalendarEventsWidgetProps {
  dateFilter: 'today' | 'tomorrow' | 'week';
  events: CalendarEvent[];
  onOpenCalendar: () => void;
}

const MAX_VISIBLE_EVENTS = 10;

/**
 * Compact 12-hour event times for narrow dashboard cards:
 *   "8:00 AM - 1:00 PM" -> "8AM - 1PM"
 *   "6:30 AM - 6:00 PM" -> "6:30AM - 6PM"
 */
export function formatCompactEventTime(ev: CalendarEvent): string {
  if (ev.all_day || /^all\s*day$/i.test(String(ev.time_display || '').trim())) {
    return 'All Day';
  }
  const raw = String(ev.time_display || '').trim();
  if (!raw) return 'All Day';
  return raw.replace(/\b0?(\d{1,2})(?::00|:(\d{2}))\s*(AM|PM)\b/gi, (_m, hr, mins, mer) => {
    const mPart = mins ? `:${mins}` : '';
    return `${hr}${mPart}${mer.toUpperCase()}`;
  });
}

export const CalendarEventsWidget: React.FC<CalendarEventsWidgetProps> = memo(({
  dateFilter,
  events,
  onOpenCalendar,
}) => {
  const title =
    dateFilter === 'tomorrow'
      ? "What's on Tomorrow"
      : dateFilter === 'week'
      ? "What's on This Week"
      : "What's on Today";

  return (
    <div
      className="dashboard-card dashboard-card-calendar"
      style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 12, position: 'relative', overflow: 'hidden' }}
      onClick={onOpenCalendar}
    >
      <SeasonalCardWatermark variant={3} />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h3 className="dashboard-card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <i className="fas fa-calendar-day" style={{ color: '#38bdf8' }} />
          <span>{title}</span>
        </h3>
        <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 600 }}>Calendar &rarr;</span>
      </div>

      {events.length === 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px 8px',
            textAlign: 'center',
            gap: 4,
          }}
        >
          <span style={{ fontSize: '1.6rem' }}>☀️</span>
          <p className="dash-empty-hint" style={{ margin: 0 }}>
            No events scheduled for {dateFilter}.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {events.slice(0, MAX_VISIBLE_EVENTS).map((ev) => (
            <div
              key={ev.id}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 9,
                padding: '7px 10px',
                borderRadius: 8,
                background: 'rgba(255, 255, 255, 0.04)',
                borderLeft: `3px solid ${ev.color || '#38bdf8'}`,
              }}
            >
              <span style={{ fontSize: '1.1rem', lineHeight: 1.2, flexShrink: 0 }}>{ev.emoji || '📅'}</span>
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: '2.85em',
                  paddingBottom: 2,
                  fontSize: '0.86rem',
                  lineHeight: 1.38,
                  fontWeight: 600,
                  color: '#f8fafc',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  wordBreak: 'break-word',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{ float: 'right', width: 0, height: '1.38em' }}
                />
                <span
                  style={{
                    float: 'right',
                    clear: 'right',
                    marginLeft: 8,
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    color: ev.all_day ? '#4ade80' : '#38bdf8',
                    background: 'rgba(0,0,0,0.25)',
                    padding: '2px 6px',
                    borderRadius: 4,
                    whiteSpace: 'nowrap',
                    lineHeight: 1.25,
                  }}
                >
                  {formatCompactEventTime(ev)}
                </span>
                {ev.title}
              </div>
            </div>
          ))}
          {events.length > MAX_VISIBLE_EVENTS && (
            <div style={{ fontSize: '0.75rem', color: '#38bdf8', fontWeight: 600, textAlign: 'center' }}>
              +{events.length - MAX_VISIBLE_EVENTS} more events on calendar
            </div>
          )}
        </div>
      )}
    </div>
  );
});

CalendarEventsWidget.displayName = 'CalendarEventsWidget';
