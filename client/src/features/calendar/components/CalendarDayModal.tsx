import React from 'react';
import { CalendarEvent } from '../../../types';
import { Modal } from '../../../components/common/Modal';
import { Button } from '../../../components/ui';
import { CalendarCell } from '../calendarUtils';

interface CalendarDayModalProps {
  cell: CalendarCell | null;
  onClose: () => void;
  onSelectEvent: (event: CalendarEvent) => void;
}

export const CalendarDayModal: React.FC<CalendarDayModalProps> = ({
  cell,
  onClose,
  onSelectEvent,
}) => {
  if (!cell) return null;

  const formattedDate = new Date(`${cell.dateIso}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <Modal
      open={Boolean(cell)}
      onClose={onClose}
      title={formattedDate}
      icon="fas fa-calendar-day"
      maxWidth={500}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {cell.events.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '28px 16px', color: '#94a3b8' }}>
          <div style={{ fontSize: '2rem', marginBottom: 8 }}>🌤️</div>
          <div style={{ fontWeight: 700, color: '#e2e8f0', fontSize: '0.96rem' }}>
            No events scheduled
          </div>
          <div style={{ fontSize: '0.84rem', marginTop: 4 }}>
            This day is wide open.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {cell.events.map((ev) => (
            <div
              key={ev.id}
              onClick={() => {
                onClose();
                onSelectEvent(ev);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.09)',
                borderLeft: `4px solid ${ev.color || '#38bdf8'}`,
                cursor: 'pointer',
                transition: 'background 0.12s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.09)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
              }}
            >
              <span style={{ fontSize: '1.3rem', flexShrink: 0 }}>{ev.emoji || '📅'}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '0.94rem',
                    color: '#f8fafc',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {ev.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 3, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      color: ev.all_day ? '#4ade80' : '#38bdf8',
                    }}
                  >
                    {ev.time_display || 'All Day'}
                  </span>
                  {ev.location && (
                    <span
                      style={{
                        fontSize: '0.76rem',
                        color: '#94a3b8',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      📍 {ev.location}
                    </span>
                  )}
                </div>
              </div>
              {ev.person_name && (
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '3px 8px',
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
    </Modal>
  );
};
