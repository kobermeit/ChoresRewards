import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { CalendarEvent } from '../../types';
import { apiPost } from '../../api';
import { FormErrorAlert } from '../../components/FormErrorAlert';
import { Button, Card, Input, PageContainer, PillButton, UserAvatar } from '../../components/ui';
import { buildCalendarCells, buildScheduleGroups, CalendarCell } from './calendarUtils';
import { CalendarMonthView } from './components/CalendarMonthView';
import { CalendarScheduleView } from './components/CalendarScheduleView';
import { CalendarEventModal } from './components/CalendarEventModal';
import { CalendarDayModal } from './components/CalendarDayModal';

export const CalendarView: React.FC = () => {
  const { data, refresh, showToast, isParent, setActiveView } = useApp();
  const [viewMode, setViewMode] = useState<'month' | 'schedule' | 'embed'>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return 'schedule';
    }
    return 'month';
  });
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [dayModalCell, setDayModalCell] = useState<CalendarCell | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [personFilter, setPersonFilter] = useState<string>('all');

  const gcal = data?.google_calendar;
  const [icalUrlInput, setIcalUrlInput] = useState(gcal?.ical_url || '');
  const [embedUrlInput, setEmbedUrlInput] = useState(gcal?.embed_url || '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const todayDate = new Date();
  const [currentYear, setCurrentYear] = useState(todayDate.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(todayDate.getMonth());
  const [selectedDateIso, setSelectedDateIso] = useState<string>(
    () => data?.current_date || todayDate.toISOString().slice(0, 10)
  );

  if (!data) return null;

  const rawEvents: CalendarEvent[] = gcal?.events || [];
  const kidsGroup = data?.groups?.find((g) => g.id === 'kids');
  const kidsIds = new Set(
    kidsGroup?.member_ids ||
      (data?.family || []).filter((m) => m.role === 'child').map((m) => m.id)
  );

  const events = rawEvents.filter((e) => {
    if (personFilter === 'all') return true;
    if (personFilter === 'kids') {
      return (
        (e.person_id !== null && e.person_id !== undefined && kidsIds.has(Number(e.person_id))) ||
        e.person_name?.toLowerCase() === 'kids'
      );
    }
    return (
      String(e.person_id) === personFilter ||
      e.person_name?.toLowerCase() === personFilter.toLowerCase()
    );
  });

  const localToday = data.current_date;
  const hasConfig = Boolean(
    gcal?.ical_url ||
    gcal?.embed_url ||
    (data?.family || []).some((m) => m.calendar_ical_url)
  );

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiPost<{ success: boolean; error?: string; events?: CalendarEvent[] }>('sync_calendar', {});
      if (res?.error) {
        showToast(res.error, { type: 'error' });
      } else {
        showToast('Calendar synced with Google!', { type: 'success' });
        await refresh();
      }
    } catch (err: any) {
      showToast(err?.message || 'Sync failed', { type: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveInitialSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSavingSettings(true);
    try {
      await apiPost('save_calendar_settings', {
        gcal_ical_url: icalUrlInput.trim(),
        gcal_embed_url: embedUrlInput.trim(),
        google_calendar_enabled: true,
      });
      showToast('Calendar settings saved and synced!', { type: 'success' });
      await refresh();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save calendar settings';
      setFormError(msg);
      showToast(msg, { type: 'error' });
    } finally {
      setSavingSettings(false);
    }
  };

  const selectMonthStart = (year: number, monthIdx: number) => {
    const mStr = String(monthIdx + 1).padStart(2, '0');
    const todayPrefix = localToday.slice(0, 7);
    if (`${year}-${mStr}` === todayPrefix) {
      setSelectedDateIso(localToday);
    } else {
      setSelectedDateIso(`${year}-${mStr}-01`);
    }
  };

  const prevMonth = () => {
    const nextY = currentMonth === 0 ? currentYear - 1 : currentYear;
    const nextM = currentMonth === 0 ? 11 : currentMonth - 1;
    setCurrentYear(nextY);
    setCurrentMonth(nextM);
    selectMonthStart(nextY, nextM);
  };

  const nextMonth = () => {
    const nextY = currentMonth === 11 ? currentYear + 1 : currentYear;
    const nextM = currentMonth === 11 ? 0 : currentMonth + 1;
    setCurrentYear(nextY);
    setCurrentMonth(nextM);
    selectMonthStart(nextY, nextM);
  };

  const goToday = () => {
    const now = new Date();
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
    setSelectedDateIso(localToday);
  };

  const calendarCells = buildCalendarCells(currentYear, currentMonth, events, localToday);
  const { scheduleEvents, scheduleGroups } = buildScheduleGroups(events, localToday);

  const subtitleText = `Synced with Google Calendar${
    gcal?.last_sync
      ? ` • Last synced ${new Date(gcal.last_sync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      : ''
  }`;

  const kidsCount = rawEvents.filter(
    (e) =>
      (e.person_id !== null && e.person_id !== undefined && kidsIds.has(Number(e.person_id))) ||
      e.person_name?.toLowerCase() === 'kids'
  ).length;

  return (
    <PageContainer
      id="calendar-section"
      className="calendar-page-container"
      title="Family Calendar"
      subtitle={subtitleText}
      icon="fas fa-calendar-days"
      iconClass="section-icon-calendar"
      badge={events.length}
      actions={
        <Button
          variant="secondary"
          size="sm"
          onClick={handleSync}
          disabled={syncing}
          isLoading={syncing}
          collapseOnMobile
          icon={syncing ? undefined : 'fas fa-rotate'}
          title="Refresh events from Google"
        >
          {syncing ? 'Syncing…' : 'Sync Now'}
        </Button>
      }
      toolbar={
        <div className="calendar-toolbar-wrap">
          {viewMode !== 'embed' && (
            <div className="calendar-filter-pills">
              <PillButton
                onClick={() => setPersonFilter('all')}
                icon="fas fa-users"
                className="member-filter-pill member-filter-all"
                title={`All Events (${rawEvents.length})`}
                style={{
                  padding: '6px 14px',
                  border: personFilter === 'all' ? '2px solid var(--color-primary)' : '1px solid rgba(148,163,184,0.28)',
                  background: personFilter === 'all' ? 'var(--color-primary)' : 'rgba(15,23,42,0.45)',
                  color: personFilter === 'all' ? '#ffffff' : 'var(--cr-text-primary)',
                  fontWeight: 800,
                  fontSize: '0.86rem',
                  boxShadow: personFilter === 'all' ? '0 3px 12px rgba(59,130,246,0.35)' : 'none',
                }}
              >
                All ({rawEvents.length})
              </PillButton>

              {kidsIds.size > 0 && (
                <PillButton
                  onClick={() => setPersonFilter(personFilter === 'kids' ? 'all' : 'kids')}
                  icon="fas fa-children"
                  className="member-filter-pill"
                  title={`Kids (${kidsCount})`}
                  style={{
                    padding: '6px 12px',
                    border: personFilter === 'kids' ? '2px solid #ec4899' : '1px solid rgba(148,163,184,0.28)',
                    background: personFilter === 'kids' ? 'rgba(236, 72, 153, 0.22)' : 'rgba(15,23,42,0.45)',
                    color: personFilter === 'kids' ? '#f472b6' : 'var(--cr-text-primary)',
                    fontWeight: 800,
                    fontSize: '0.86rem',
                  }}
                >
                  <span className="member-filter-name">Kids</span>
                  <span
                    className="member-filter-badge"
                    style={{
                      fontSize: '0.74rem',
                      padding: '1px 7px',
                      borderRadius: 'var(--radius-pill)',
                      background: 'rgba(255,255,255,0.12)',
                      color: '#cbd5e1',
                      fontWeight: 800,
                    }}
                  >
                    {kidsCount}
                  </span>
                </PillButton>
              )}

              {(data?.family || []).map((m) => {
                const count = rawEvents.filter(
                  (e) => String(e.person_id) === String(m.id) || e.person_name?.toLowerCase() === m.name.toLowerCase()
                ).length;
                const isSelected = personFilter === String(m.id) || personFilter === m.name;
                return (
                  <PillButton
                    key={m.id}
                    onClick={() => setPersonFilter(isSelected ? 'all' : String(m.id))}
                    className="member-filter-pill"
                    title={`${m.name} (${count})`}
                    style={{
                      padding: '4px 12px 4px 6px',
                      border: isSelected
                        ? `2px solid ${m.color || '#60a5fa'}`
                        : '1px solid rgba(148,163,184,0.28)',
                      background: isSelected ? (m.color || 'rgba(59,130,246,0.28)') : 'rgba(15,23,42,0.45)',
                      color: isSelected ? '#0f172a' : 'var(--cr-text-primary)',
                      fontWeight: 800,
                      fontSize: '0.86rem',
                      boxShadow: isSelected ? '0 3px 12px rgba(0,0,0,0.28)' : 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 7,
                    }}
                  >
                    <UserAvatar
                      avatar={m.avatar}
                      name={m.name}
                      color={m.color}
                      size={24}
                      borderWidth={1.5}
                    />
                    <span className="member-filter-name">{m.name}</span>
                    <span
                      className="member-filter-badge"
                      style={{
                        fontSize: '0.74rem',
                        padding: '1px 7px',
                        borderRadius: 'var(--radius-pill)',
                        background: isSelected ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.12)',
                        color: isSelected ? '#f8fafc' : '#cbd5e1',
                        fontWeight: 800,
                      }}
                    >
                      {count}
                    </span>
                  </PillButton>
                );
              })}
            </div>
          )}

          {/* Segmented View Mode Switcher */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              background: 'rgba(15, 23, 42, 0.85)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: 'var(--radius-pill, 999px)',
              padding: 3,
              marginLeft: 'auto',
              gap: 2,
              flexShrink: 0,
            }}
          >
            {(
              [
                { id: 'month', label: 'Month', icon: 'fas fa-calendar-days' },
                { id: 'schedule', label: 'Schedule', icon: 'fas fa-list-ul' },
                { id: 'embed', label: 'Embed', icon: 'fas fa-globe' },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 'var(--radius-pill, 999px)',
                    border: 'none',
                    background: active ? 'var(--color-primary, #3b82f6)' : 'transparent',
                    color: active ? '#ffffff' : 'rgba(255, 255, 255, 0.72)',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    transition: 'all 0.15s ease',
                  }}
                >
                  <i className={tab.icon} style={{ fontSize: '0.78rem' }} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      }
    >
      {/* Initial Configuration Helper */}
      {!hasConfig && (
        isParent ? (
          <Card elevation={2} style={{ marginBottom: 20 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: '1.1rem', color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>📅</span> Connect Family Google Calendar
            </h3>
            <p style={{ color: '#94a3b8', fontSize: '0.88rem', margin: '0 0 16px', lineHeight: 1.5 }}>
              Paste your secret Google Calendar iCal address below to sync events directly into Family Hub.
            </p>
            <FormErrorAlert error={formError} />
            <form onSubmit={handleSaveInitialSettings} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Input
                label="iCal Secret Address URL (.ics)"
                value={icalUrlInput}
                onChange={(e) => setIcalUrlInput(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                required
              />
              <Input
                label="Google Calendar Embed URL (Optional)"
                value={embedUrlInput}
                onChange={(e) => setEmbedUrlInput(e.target.value)}
                placeholder="https://calendar.google.com/calendar/embed?src=..."
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <Button variant="primary" size="md" type="submit" isLoading={savingSettings}>
                  Save &amp; Sync Calendar
                </Button>
              </div>
            </form>
          </Card>
        ) : (
          <div
            style={{
              padding: '16px 20px',
              borderRadius: 14,
              background: 'rgba(2, 132, 199, 0.12)',
              border: '1px solid rgba(2, 132, 199, 0.3)',
              marginBottom: 20,
              display: 'flex',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <div style={{ fontSize: '1.5rem', color: '#38bdf8' }}>
              <i className="fas fa-calendar-alt" />
            </div>
            <div>
              <div style={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.94rem' }}>
                Google Calendar Not Connected
              </div>
              <div style={{ fontSize: '0.82rem', color: '#94a3b8', marginTop: 2 }}>
                Switch to a Parent profile to connect your family Google Calendar in Settings.
              </div>
            </div>
          </div>
        )
      )}

      {/* 1. MONTH VIEW */}
      {viewMode === 'month' && (
        <CalendarMonthView
          currentYear={currentYear}
          currentMonth={currentMonth}
          calendarCells={calendarCells}
          selectedDateIso={selectedDateIso}
          localToday={localToday}
          onSelectDate={setSelectedDateIso}
          onOpenDayModal={setDayModalCell}
          onPrevMonth={prevMonth}
          onNextMonth={nextMonth}
          onToday={goToday}
          onSelectEvent={setSelectedEvent}
        />
      )}

      {/* 2. SCHEDULE VIEW */}
      {viewMode === 'schedule' && (
        <CalendarScheduleView
          scheduleEvents={scheduleEvents}
          scheduleGroups={scheduleGroups}
          localToday={localToday}
          onSelectEvent={setSelectedEvent}
        />
      )}

      {/* 3. GOOGLE CALENDAR EMBED VIEW */}
      {viewMode === 'embed' && (
        gcal?.embed_url ? (
          <div
            style={{
              background: '#0f172a',
              borderRadius: 16,
              border: '1px solid rgba(255, 255, 255, 0.08)',
              overflow: 'hidden',
              boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
            }}
          >
            <iframe
              src={gcal.embed_url}
              title="Google Calendar"
              className="calendar-embed-frame"
            />
          </div>
        ) : (
          <div
            style={{
              background: 'rgba(15, 23, 42, 0.8)',
              borderRadius: 16,
              border: '1px solid rgba(255, 255, 255, 0.08)',
              padding: '64px 24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 16,
              boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
            }}
          >
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: '50%',
                background: 'rgba(2, 132, 199, 0.15)',
                color: '#38bdf8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '2rem',
              }}
            >
              <i className="fas fa-globe" />
            </div>
            <div style={{ maxWidth: 480 }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#f8fafc', marginBottom: 8 }}>
                No Google Calendar Embed URL Configured
              </h3>
              <p style={{ color: '#94a3b8', fontSize: '0.92rem', lineHeight: 1.5, margin: 0 }}>
                To view the interactive Google Calendar embed here, add your Embed URL in Settings.
              </p>
            </div>
            {isParent ? (
              <Button
                variant="primary"
                size="md"
                icon="fas fa-gear"
                onClick={() => setActiveView('settings')}
              >
                Configure in Settings
              </Button>
            ) : (
              <p style={{ color: '#64748b', fontSize: '0.86rem', marginTop: 4 }}>
                Switch to a Parent profile to configure the Google Calendar Embed URL in Settings.
              </p>
            )}
          </div>
        )
      )}

      {/* Day Events Modal (Desktop Month Click / +N more) */}
      <CalendarDayModal
        cell={dayModalCell}
        onClose={() => setDayModalCell(null)}
        onSelectEvent={setSelectedEvent}
      />

      {/* Event Details Modal */}
      <CalendarEventModal
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
      />
    </PageContainer>
  );
};
