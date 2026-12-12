import React, { memo } from 'react';
import { CalendarEvent } from '../../../types';
import { Button } from '../../../components/ui';
import { CalendarCell, DAY_NAMES, MONTH_NAMES } from '../calendarUtils';

interface CalendarMonthViewProps {
  currentYear: number;
  currentMonth: number;
  calendarCells: CalendarCell[];
  selectedDateIso: string;
  localToday: string;
  onSelectDate: (dateIso: string) => void;
  onOpenDayModal: (cell: CalendarCell) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
  onSelectEvent: (event: CalendarEvent) => void;
}

export const CalendarMonthView: React.FC<CalendarMonthViewProps> = memo(({
  currentYear,
  currentMonth,
  calendarCells,
  selectedDateIso,
  localToday,
  onSelectDate,
  onOpenDayModal,
  onPrevMonth,
  onNextMonth,
  onToday,
  onSelectEvent,
}) => {
  const selectedCell =
    calendarCells.find((c) => c.dateIso === selectedDateIso) ||
    calendarCells.find((c) => c.isToday) ||
    calendarCells.find((c) => c.isCurrentMonth) ||
    calendarCells[0];

  const selectedDateLabel = selectedCell
    ? new Date(`${selectedCell.dateIso}T00:00:00`).toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      })
    : '';

  return (
    <div>
      <div
        style={{
          background: 'linear-gradient(150deg, rgba(26, 38, 56, 0.98) 0%, rgba(16, 25, 39, 0.99) 100%)',
          backdropFilter: 'blur(14px)',
          borderRadius: 16,
          border: '1.5px solid rgba(255, 255, 255, 0.12)',
          borderTop: '2.5px solid #0284c7',
          overflow: 'hidden',
          boxShadow: '0 8px 32px rgba(0, 0, 0, 0.3)',
        }}
      >
        {/* Month Navigation Controls Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 16px',
            background: 'rgba(255, 255, 255, 0.03)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Button variant="secondary" size="sm" onClick={onToday}>
              Today
            </Button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <Button
                variant="secondary"
                size="sm"
                onClick={onPrevMonth}
                icon="fas fa-chevron-left"
                title="Previous Month"
                aria-label="Previous Month"
                style={{ minWidth: 32, padding: 0 }}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={onNextMonth}
                icon="fas fa-chevron-right"
                title="Next Month"
                aria-label="Next Month"
                style={{ minWidth: 32, padding: 0 }}
              />
            </div>

            <h2 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800, color: '#f8fafc', letterSpacing: '-0.01em' }}>
              {MONTH_NAMES[currentMonth]} {currentYear}
            </h2>
          </div>
        </div>

        {/* Day of Week Headers */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            background: 'rgba(255, 255, 255, 0.02)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            textAlign: 'center',
            fontWeight: 700,
            fontSize: '0.75rem',
            color: '#94a3b8',
            letterSpacing: '0.5px',
          }}
        >
          {DAY_NAMES.map((day) => (
            <div key={day} style={{ padding: '8px 2px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {day}
            </div>
          ))}
        </div>

        {/* 7-Column Grid Cells (Full Chips on Desktop, Compact Picker Dots on Mobile) */}
        <div className="calendar-month-grid">
          {calendarCells.map((cell, idx) => {
            const isSelected = cell.dateIso === selectedCell?.dateIso;
            return (
              <div
                key={idx}
                className={`calendar-day-cell${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  onSelectDate(cell.dateIso);
                  if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                    onOpenDayModal(cell);
                  }
                }}
                style={{
                  background: cell.isToday
                    ? 'rgba(2, 132, 199, 0.14)'
                    : cell.isCurrentMonth
                    ? 'rgba(15, 23, 42, 0.9)'
                    : 'rgba(10, 15, 30, 0.58)',
                }}
              >
                {/* Date Header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2, minWidth: 0 }}>
                  <span
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '0.84rem',
                      fontWeight: cell.isToday || isSelected ? 800 : 600,
                      color: cell.isToday
                        ? '#ffffff'
                        : cell.isCurrentMonth
                        ? '#e2e8f0'
                        : '#64748b',
                      background: cell.isToday ? '#0284c7' : 'transparent',
                      flexShrink: 0,
                    }}
                  >
                    {cell.dayNum}
                  </span>
                  {cell.events.length > 0 && (
                    <span
                      className="calendar-day-count-label"
                      style={{
                        fontSize: '0.68rem',
                        color: '#94a3b8',
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {cell.events.length} {cell.events.length === 1 ? 'event' : 'events'}
                    </span>
                  )}
                </div>

                {/* Mobile Compact Dots */}
                {cell.events.length > 0 && (
                  <div className="calendar-day-dots">
                    {cell.events.slice(0, 4).map((ev) => (
                      <span
                        key={ev.id}
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: ev.color || '#38bdf8',
                          flexShrink: 0,
                        }}
                      />
                    ))}
                    {cell.events.length > 4 && (
                      <span style={{ fontSize: '0.58rem', color: '#94a3b8', fontWeight: 700, lineHeight: 1 }}>
                        +
                      </span>
                    )}
                  </div>
                )}

                {/* Desktop Event Chips */}
                <div
                  className="calendar-day-chips"
                  style={{ display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', maxHeight: 110, minWidth: 0 }}
                >
                  {cell.events.slice(0, 3).map((ev) => (
                    <div
                      key={ev.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectEvent(ev);
                      }}
                      style={{
                        padding: '3px 6px',
                        borderRadius: 6,
                        background: 'rgba(255, 255, 255, 0.08)',
                        borderLeft: `3px solid ${ev.color || '#38bdf8'}`,
                        fontSize: '0.74rem',
                        fontWeight: 600,
                        color: '#f8fafc',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        minWidth: 0,
                        transition: 'transform 0.1s, background 0.1s',
                      }}
                      title={`${ev.time_display ? ev.time_display + ': ' : ''}${ev.title}`}
                    >
                      <span style={{ flexShrink: 0 }}>{ev.emoji || '📅'}</span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1 }}>
                        {ev.title}
                      </span>
                      {ev.person_name && ev.person_name !== 'Family' && (
                        <span
                          style={{
                            fontSize: '0.62rem',
                            fontWeight: 700,
                            padding: '1px 5px',
                            borderRadius: 4,
                            background: `${ev.color || '#38bdf8'}33`,
                            color: ev.color || '#38bdf8',
                            marginLeft: 'auto',
                            flexShrink: 0,
                          }}
                        >
                          {ev.person_name}
                        </span>
                      )}
                    </div>
                  ))}
                  {cell.events.length > 3 && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDayModal(cell);
                      }}
                      style={{
                        fontSize: '0.68rem',
                        color: '#38bdf8',
                        fontWeight: 700,
                        cursor: 'pointer',
                        padding: '1px 4px',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      +{cell.events.length - 3} more…
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile Selected Day Agenda Panel (shown only < 768px) */}
      {selectedCell && (
        <div className="calendar-mobile-agenda">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              background: 'rgba(255, 255, 255, 0.03)',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span style={{ fontWeight: 800, fontSize: '0.96rem', color: '#f8fafc' }}>
                {selectedDateLabel}
              </span>
              {selectedCell.dateIso === localToday && (
                <span
                  style={{
                    background: '#0284c7',
                    color: '#ffffff',
                    padding: '2px 7px',
                    borderRadius: 6,
                    fontSize: '0.68rem',
                    fontWeight: 800,
                  }}
                >
                  TODAY
                </span>
              )}
            </div>
            <span style={{ fontSize: '0.78rem', color: '#94a3b8', fontWeight: 600, flexShrink: 0 }}>
              {selectedCell.events.length} {selectedCell.events.length === 1 ? 'event' : 'events'}
            </span>
          </div>

          {selectedCell.events.length === 0 ? (
            <div style={{ padding: '22px 16px', textAlign: 'center', color: '#94a3b8', fontSize: '0.86rem' }}>
              No events scheduled for this day.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {selectedCell.events.map((ev, idx) => (
                <div
                  key={ev.id}
                  onClick={() => onSelectEvent(ev)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '12px 14px',
                    borderBottom: idx < selectedCell.events.length - 1 ? '1px solid rgba(255, 255, 255, 0.06)' : 'none',
                    borderLeft: `4px solid ${ev.color || '#38bdf8'}`,
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ fontSize: '1.15rem', flexShrink: 0 }}>{ev.emoji || '📅'}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem', color: '#f8fafc', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ev.title}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.76rem', fontWeight: 600, color: ev.all_day ? '#4ade80' : '#38bdf8' }}>
                        {ev.time_display || 'All Day'}
                      </span>
                      {ev.location && (
                        <span style={{ fontSize: '0.75rem', color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          📍 {ev.location}
                        </span>
                      )}
                    </div>
                  </div>
                  {ev.person_name && (
                    <span
                      style={{
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 10,
                        background: `${ev.color || '#38bdf8'}22`,
                        color: ev.color || '#38bdf8',
                        border: `1px solid ${ev.color || '#38bdf8'}44`,
                        flexShrink: 0,
                      }}
                    >
                      {ev.person_name}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
