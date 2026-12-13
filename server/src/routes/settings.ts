import { Router, Request, Response } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { and, asc, desc, eq, lte, ne, or } from 'drizzle-orm';
import { AppSetting, logActivity, roundPoints } from '../db';
import { sqlAll, sqlRun } from '../db/sql';
import { findMany } from '../db/baseQuery';
import { chore as choreTable, person as personTable } from '../db/schema';
import { DATA_DIR, STATIC_DIR, UPLOADS_DIR } from '../config';
import { requireAdult, checkPinHash, hashPin } from './auth';
import { getFamilyToday, getLocalNowNaive, getAppTimezone, getDailyResetHour, addDays } from '../utils/time';
import {
  getExtraChores,
  saveExtraChores,
  normaliseExtraChore,
  loadQuizQuestions,
  saveQuizQuestions,
  resetDailyChores,
} from '../services/chores';
import {
  getGoogleCalendarData,
  isGoogleCalendarFeatureEnabled,
  invalidateGcalCache,
} from '../services/googleCalendar';
import { sendGotifyNotification } from '../services/gotify';
import { calculateAge, getBirthdayInfo, buildHouseholdGroups } from '../utils/people';

const SOUND_EXTENSIONS = ['.mp3', '.wav', '.ogg'];
const HIDDEN_SOUNDS_PATH = path.join(DATA_DIR, 'hidden_sounds.json');
const SCREENSAVER_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.webm', '.mov', '.m4v', '.ogv'];

const soundUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, path.join(UPLOADS_DIR, 'sounds'));
    },
    filename: (_req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, safe);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const screensaverUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, path.join(UPLOADS_DIR, 'screensaver'));
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      cb(null, `ss_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}${ext}`);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
});

const formParser = multer();

function loadHiddenSounds(): Set<string> {
  if (!fs.existsSync(HIDDEN_SOUNDS_PATH)) return new Set();
  try {
    const arr = JSON.parse(fs.readFileSync(HIDDEN_SOUNDS_PATH, 'utf-8'));
    if (Array.isArray(arr)) return new Set(arr.map((s) => path.basename(String(s))));
  } catch {
    // ignore
  }
  return new Set();
}

function saveHiddenSounds(set: Set<string>): void {
  fs.writeFileSync(HIDDEN_SOUNDS_PATH, JSON.stringify([...set].sort()), 'utf-8');
}

export function listSoundEntries(): Array<{ name: string; url: string; custom: boolean }> {
  const hidden = loadHiddenSounds();
  const entries = new Map<string, { name: string; url: string; custom: boolean }>();

  const bundledDir = path.join(STATIC_DIR, 'sounds');
  if (fs.existsSync(bundledDir)) {
    for (const f of fs.readdirSync(bundledDir)) {
      if (SOUND_EXTENSIONS.includes(path.extname(f).toLowerCase()) && !hidden.has(f)) {
        entries.set(f, {
          name: f,
          url: `/static/sounds/${encodeURIComponent(f)}`,
          custom: false,
        });
      }
    }
  }

  const customDir = path.join(UPLOADS_DIR, 'sounds');
  if (fs.existsSync(customDir)) {
    for (const f of fs.readdirSync(customDir)) {
      if (SOUND_EXTENSIONS.includes(path.extname(f).toLowerCase())) {
        entries.set(f, {
          name: f,
          url: `/static/uploads/sounds/${encodeURIComponent(f)}`,
          custom: true,
        });
      }
    }
  }

  return [...entries.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

function getScreensaverPhotosRaw(): Array<{ filename: string; uploaded_at?: number }> {
  const raw = AppSetting.get('screensaver_photos_json', '[]') || '[]';
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveScreensaverPhotosRaw(list: Array<{ filename: string; uploaded_at?: number }>): void {
  AppSetting.set('screensaver_photos_json', JSON.stringify(list));
}

export function syncScreensaverPhotos(): Array<{ filename: string; uploaded_at?: number }> {
  const folder = path.join(UPLOADS_DIR, 'screensaver');
  fs.mkdirSync(folder, { recursive: true });
  const existing = getScreensaverPhotosRaw();
  const kept: Array<{ filename: string; uploaded_at?: number }> = [];
  const seen = new Set<string>();

  for (const item of existing) {
    const fn = item?.filename ? path.basename(item.filename) : '';
    if (!fn || seen.has(fn)) continue;
    if (fs.existsSync(path.join(folder, fn))) {
      kept.push({ filename: fn, uploaded_at: item.uploaded_at || Math.floor(Date.now() / 1000) });
      seen.add(fn);
    }
  }

  for (const f of fs.readdirSync(folder)) {
    const ext = path.extname(f).toLowerCase();
    if (!SCREENSAVER_EXTENSIONS.includes(ext)) continue;
    if (!seen.has(f)) {
      kept.push({ filename: f, uploaded_at: Math.floor(Date.now() / 1000) });
      seen.add(f);
    }
  }

  saveScreensaverPhotosRaw(kept);
  return kept;
}

function screensaverPhotoUrls(list: Array<{ filename: string; uploaded_at?: number }>): string[] {
  return list.map((p) => `/static/uploads/screensaver/${encodeURIComponent(p.filename)}?v=${p.uploaded_at || 1}`);
}

export const settingsRouter = Router();

async function handleGetSettings(_req: Request, res: Response) {
  const family = (
    await findMany(personTable, {
      where: ne(personTable.role, 'family'),
      orderBy: [asc(personTable.order), asc(personTable.id)],
    })
  ).map((p) => {
    const dynamicAge = calculateAge(p.dob, p.age);
    return {
      id: p.id,
      name: p.name,
      points: roundPoints(p.points),
      bonus_points: roundPoints(p.bonus_points),
      avatar: p.avatar || 'default_avatar.png',
      color: p.color || '#ffffff',
      order: p.order || 0,
      is_admin: Boolean(p.is_admin),
      has_pin: Boolean(p.pin),
      dob: p.dob || null,
      age: dynamicAge,
      birthday_info: getBirthdayInfo(p.dob),
      role: p.role || (p.is_admin ? 'parent' : 'child'),
      calendar_ical_url: p.calendar_ical_url || null,
    };
  });

  const allChores = await findMany(choreTable, { orderBy: desc(choreTable.id) });

  res.json({
    success: true,
    reward_system: AppSetting.getRewardSystem(),
    point_value: parseFloat(AppSetting.get('point_value') || '0.50') || 0.50,
    master_pin_set: Boolean(AppSetting.get('master_pin')),
    bonus_mode: AppSetting.get('bonus_mode', 'static') || 'static',
    bonus_static: AppSetting.get('bonus_static', '10') || '10',
    bonus_min: AppSetting.get('bonus_min', '2') || '2',
    bonus_max: AppSetting.get('bonus_max', '8') || '8',
    bonus_once_per_day: (AppSetting.get('bonus_once_per_day', 'true') || 'true').toLowerCase() === 'true',
    quiz_questions_enabled: (AppSetting.get('quiz_questions_enabled', 'true') || 'true').toLowerCase() === 'true',
    timezone: getAppTimezone(),
    daily_reset_hour: getDailyResetHour(),
    last_daily_reset: AppSetting.get('last_daily_reset', '') || '',
    weather: {
      location_name: AppSetting.get('weather_location_name', '') || '',
    },
    discord: {
      enabled: Boolean(AppSetting.get('discord_webhook_url', '')),
      webhook_url: AppSetting.get('discord_webhook_url', '') || '',
      notify_chores: (AppSetting.get('discord_notify_chores', 'true') || 'true').toLowerCase() === 'true',
      notify_rewards: (AppSetting.get('discord_notify_rewards', 'true') || 'true').toLowerCase() === 'true',
    },
    google_calendar_feature_enabled: isGoogleCalendarFeatureEnabled(),
    google_calendar_enabled: (AppSetting.get('google_calendar_enabled', 'false') || 'false').toLowerCase() === 'true',
    gcal_ical_url: AppSetting.get('gcal_ical_url', '') || AppSetting.get('google_calendar_ical_url', '') || '',
    gcal_embed_url: AppSetting.get('gcal_embed_url', '') || AppSetting.get('google_calendar_embed_url', '') || '',
    google_calendar_refresh_minutes: Number(AppSetting.get('google_calendar_refresh_minutes', '15') || 15),
    family,
    chores: allChores.map((c) => ({
      ...c,
      completed: Boolean(c.completed),
      is_daily: Boolean(c.is_daily),
      deleted: Boolean(c.deleted),
      is_extra: Boolean(c.is_extra),
    })),
    quiz_questions: loadQuizQuestions(),
    extra_chores: getExtraChores(),
  });
}

settingsRouter.get('/api/settings', handleGetSettings);
settingsRouter.get('/api/settings_data', handleGetSettings);

async function handleSettingsPost(req: Request, res: Response) {
  try {
    const data = req.body || {};

    if (data.action === 'toggle_admin') {
      const personId = Number(data.person_id);
      const isAdmin = Boolean(data.is_admin);
      await sqlRun('UPDATE person SET is_admin = ? WHERE id = ?', [Boolean(isAdmin), personId]);
      res.json({ success: true, message: 'Admin status updated' });
      return;
    }

    if (data.action === 'set_person_pin' || 'set_person_pin' in data) {
      const personId = Number(data.person_id);
      const rawPin = String(data.new_pin ?? data.pin ?? '').trim();
      if (!/^\d{4}$/.test(rawPin)) {
        res.status(400).json({ success: false, error: 'PIN must be exactly 4 digits' });
        return;
      }
      const hashed = hashPin(rawPin);
      await sqlRun('UPDATE person SET pin = ? WHERE id = ?', [hashed, personId]);
      res.json({ success: true, message: 'Personal PIN updated' });
      return;
    }

    if ('reward_system' in data) {
      AppSetting.setRewardSystem(String(data.reward_system));
      logActivity('settings_updated', `Reward system changed to ${data.reward_system}`);
    }

    if ('point_value' in data) {
      const pv = Math.max(0.01, parseFloat(String(data.point_value)) || 0.50);
      AppSetting.set('point_value', String(pv));
      logActivity('settings_updated', `Point value changed to $${pv}`);
    }

    if ('bonus_mode' in data) {
      AppSetting.set('bonus_mode', String(data.bonus_mode || 'static'));
      if (data.bonus_static !== undefined) AppSetting.set('bonus_static', String(data.bonus_static));
      if (data.bonus_min !== undefined) AppSetting.set('bonus_min', String(data.bonus_min));
      if (data.bonus_max !== undefined) AppSetting.set('bonus_max', String(data.bonus_max));
      const once =
        data.bonus_once_per_day === true ||
        data.bonus_once_per_day === 'true' ||
        data.bonus_once_per_day === 'on' ||
        data.bonus_once_per_day === '1';
      AppSetting.set('bonus_once_per_day', once ? 'true' : 'false');
      const quizEnabled =
        data.quiz_questions_enabled === true ||
        data.quiz_questions_enabled === 'true' ||
        data.quiz_questions_enabled === 'on' ||
        data.quiz_questions_enabled === '1';
      AppSetting.set('quiz_questions_enabled', quizEnabled ? 'true' : 'false');
      logActivity('settings_updated', 'Bonus settings updated');
    }

    if ('set_master_pin' in data) {
      const newPin = String(data.new_pin || '').trim();
      if (!/^\d{4}$/.test(newPin)) {
        res.status(400).json({ success: false, error: 'Master PIN must be 4 digits' });
        return;
      }
      AppSetting.set('master_pin', hashPin(newPin));
      logActivity('settings_updated', 'Master PIN set');
    }

    if ('change_pin' in data) {
      const currentPin = String(data.current_pin || '').trim();
      const newPin = String(data.new_pin || '').trim();
      const masterHash = AppSetting.get('master_pin');
      if (masterHash && !checkPinHash(currentPin, masterHash)) {
        res.status(400).json({ success: false, error: 'Current PIN is incorrect' });
        return;
      }
      if (!/^\d{4}$/.test(newPin)) {
        res.status(400).json({ success: false, error: 'New PIN must be 4 digits' });
        return;
      }
      AppSetting.set('master_pin', hashPin(newPin));
      logActivity('settings_updated', 'Master PIN changed');
    }

    if ('timezone' in data && !('bonus_mode' in data)) {
      const tzVal = String(data.timezone || 'Australia/Brisbane').trim();
      AppSetting.set('timezone', tzVal);
      AppSetting.set('app_timezone', tzVal);
      logActivity('settings_updated', `Timezone updated to ${tzVal}`);
    }

    if ('daily_reset_hour' in data) {
      const hr = Math.max(0, Math.min(23, parseInt(String(data.daily_reset_hour ?? '0'), 10) || 0));
      AppSetting.set('daily_reset_hour', String(hr));
      logActivity('settings_updated', `Daily chore reset hour set to ${String(hr).padStart(2, '0')}:00`);
    }

    if ('google_calendar_settings' in data) {
      const gcalEnabled =
        data.google_calendar_enabled === true ||
        data.google_calendar_enabled === 'true' ||
        data.google_calendar_enabled === 'on';
      AppSetting.set('google_calendar_enabled', gcalEnabled ? 'true' : 'false');
      if (data.gcal_ical_url !== undefined) {
        AppSetting.set('gcal_ical_url', String(data.gcal_ical_url).trim());
      }
      if (data.gcal_embed_url !== undefined) {
        AppSetting.set('gcal_embed_url', String(data.gcal_embed_url).trim());
      }
      if (data.google_calendar_refresh_minutes !== undefined) {
        AppSetting.set('google_calendar_refresh_minutes', String(data.google_calendar_refresh_minutes));
      }
      invalidateGcalCache();
      logActivity('settings_updated', 'Google Calendar settings updated');
    }

    if ('save_ages' in data || data.ages) {
      if (data.ages && typeof data.ages === 'object') {
        for (const [idStr, ageVal] of Object.entries(data.ages)) {
          const parsed = ageVal === '' || ageVal === null ? null : parseInt(String(ageVal), 10);
          await sqlRun('UPDATE person SET age = ? WHERE id = ?', [
            Number.isNaN(parsed as number) ? null : parsed,
            Number(idStr),
          ]);
        }
      } else {
        const people = await findMany<{ id: number }>(personTable);
        for (const p of people) {
          const k = `person_age_${p.id}`;
          if (k in data) {
            const raw = data[k];
            const parsed = raw === '' || raw === null ? null : parseInt(String(raw), 10);
            await sqlRun('UPDATE person SET age = ? WHERE id = ?', [Number.isNaN(parsed as number) ? null : parsed, p.id]);
          }
        }
      }
      logActivity('settings_updated', 'Family member ages updated');
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
}

settingsRouter.post('/settings', formParser.none(), requireAdult, handleSettingsPost);
settingsRouter.post(['/api/settings', '/api/save_settings'], formParser.none(), requireAdult, handleSettingsPost);

settingsRouter.post('/api/clear_pin', requireAdult, (_req: Request, res: Response) => {
  AppSetting.set('master_pin', '');
  logActivity('settings_updated', 'Master PIN removed');
  res.json({ success: true });
});

settingsRouter.post('/api/save_quiz_settings', requireAdult, (req: Request, res: Response) => {
  const raw = req.body?.quiz_questions_enabled;
  const enabled = raw === true || raw === 'true' || raw === 'on' || raw === '1';
  AppSetting.set('quiz_questions_enabled', enabled ? 'true' : 'false');
  logActivity('settings_updated', `Daily brain quiz ${enabled ? 'enabled' : 'disabled'}`);
  res.json({ success: true, quiz_questions_enabled: enabled });
});

settingsRouter.post('/api/save_timezone', (req: Request, res: Response) => {
  const tzVal = String(req.body?.timezone || 'Australia/Brisbane').trim();
  AppSetting.set('timezone', tzVal);
  AppSetting.set('app_timezone', tzVal);
  logActivity('settings_updated', `Timezone updated to ${tzVal}`);
  res.json({ success: true, timezone: tzVal });
});

settingsRouter.post('/api/save_reward_system', (req: Request, res: Response) => {
  const sys = String(req.body?.reward_system || 'points').trim();
  AppSetting.setRewardSystem(sys);
  logActivity('settings_updated', `Reward system changed to ${sys}`);
  res.json({ success: true, reward_system: sys });
});

settingsRouter.post('/api/save_weather_settings', (req: Request, res: Response) => {
  const loc = String(req.body?.location_name || '').trim();
  AppSetting.set('weather_location_name', loc);
  res.json({ success: true, location_name: loc });
});

settingsRouter.post('/api/save_pin_settings', (req: Request, res: Response) => {
  const pin = String(req.body?.pin || '').trim();
  if (pin && /^\d{4}$/.test(pin)) {
    AppSetting.set('master_pin', hashPin(pin));
    logActivity('settings_updated', 'Master PIN updated');
  }
  res.json({ success: true });
});

settingsRouter.post('/api/save_reset_hour', (req: Request, res: Response) => {
  const hr = Math.max(0, Math.min(23, parseInt(String(req.body?.daily_reset_hour ?? '0'), 10) || 0));
  AppSetting.set('daily_reset_hour', String(hr));
  logActivity('settings_updated', `Daily chore reset hour set to ${String(hr).padStart(2, '0')}:00`);
  res.json({ success: true, daily_reset_hour: hr });
});

settingsRouter.post('/api/reset_daily_chores_now', async (_req: Request, res: Response) => {
  const today = getFamilyToday();
  await sqlRun('UPDATE chore SET completed = false, due_date = ? WHERE is_daily = true AND deleted = false', [today]);
  await resetDailyChores();
  AppSetting.set('last_daily_reset', today);
  logActivity('daily_chores_reset', 'Manual daily chores reset triggered from Settings');
  res.json({ success: true, date: today });
});

settingsRouter.post('/api/save_calendar_settings', requireAdult, async (req: Request, res: Response) => {
  const data = req.body || {};
  if (data.gcal_ical_url !== undefined || data.ical_url !== undefined) {
    AppSetting.set('gcal_ical_url', String(data.gcal_ical_url ?? data.ical_url ?? '').trim());
  }
  if (data.gcal_embed_url !== undefined || data.embed_url !== undefined) {
    AppSetting.set('gcal_embed_url', String(data.gcal_embed_url ?? data.embed_url ?? '').trim());
  }
  if (data.google_calendar_enabled !== undefined || data.enabled !== undefined) {
    const en = data.google_calendar_enabled ?? data.enabled;
    AppSetting.set('google_calendar_enabled', en ? 'true' : 'false');
  }
  if (data.refresh_minutes !== undefined || data.google_calendar_refresh_minutes !== undefined) {
    const mins = Math.max(1, Number(data.refresh_minutes ?? data.google_calendar_refresh_minutes) || 15);
    AppSetting.set('google_calendar_refresh_minutes', String(mins));
  }
  invalidateGcalCache();
  logActivity('settings_updated', 'Google Calendar configuration updated');
  const fresh = await getGoogleCalendarData(true);
  res.json({
    success: true,
    calendar: {
      enabled: fresh.enabled,
      events: fresh.events,
      today_events: fresh.today_events,
      error: fresh.error,
      last_sync: fresh.last_sync,
    },
  });
});

settingsRouter.post('/api/save_discord_settings', requireAdult, (req: Request, res: Response) => {
  const data = req.body || {};
  if (data.webhook_url !== undefined || data.discord_webhook_url !== undefined) {
    AppSetting.set('discord_webhook_url', String(data.webhook_url ?? data.discord_webhook_url).trim());
  }
  const boolFlag = (v: any) => v === true || v === 'true' || v === 'on' || v === '1';
  if (data.notify_chores !== undefined || data.discord_notify_chores !== undefined) {
    AppSetting.set('discord_notify_chores', boolFlag(data.notify_chores ?? data.discord_notify_chores) ? 'true' : 'false');
  }
  if (data.notify_rewards !== undefined || data.discord_notify_rewards !== undefined) {
    AppSetting.set('discord_notify_rewards', boolFlag(data.notify_rewards ?? data.discord_notify_rewards) ? 'true' : 'false');
  }
  logActivity('settings_updated', 'Discord webhook configuration updated');
  res.json({ success: true });
});

settingsRouter.post('/api/test_discord', requireAdult, async (req: Request, res: Response) => {
  const webhookUrl = String(req.body?.webhook_url || req.body?.discord_webhook_url || AppSetting.get('discord_webhook_url', '') || '').trim();
  if (webhookUrl) {
    AppSetting.set('discord_webhook_url', webhookUrl);
  }

  const ok = await sendGotifyNotification(
    'Discord Notification Test',
    '✅ Connection test successful! Your Chores & Rewards app is connected to Discord.',
    5
  );

  res.json({
    success: ok,
    message: ok ? 'Test message sent to Discord!' : 'Failed to send test message. Check your Webhook URL.',
  });
});


settingsRouter.post('/api/sync_calendar', async (_req: Request, res: Response) => {
  invalidateGcalCache();
  const fresh = await getGoogleCalendarData(true);
  res.json({
    success: !fresh.error,
    events: fresh.events,
    today_events: fresh.today_events,
    week_columns: fresh.weekColumns,
    error: fresh.error,
    last_sync: fresh.last_sync,
  });
});

settingsRouter.post('/settings/notification', formParser.none(), requireAdult, (req: Request, res: Response) => {
  const data = req.body || {};
  if (data.discord_webhook_url !== undefined) {
    AppSetting.set('discord_webhook_url', String(data.discord_webhook_url).trim());
  }
  const boolFlag = (v: any) => v === true || v === 'true' || v === 'on' || v === '1';
  if (data.discord_notify_chores !== undefined) {
    AppSetting.set('discord_notify_chores', boolFlag(data.discord_notify_chores) ? 'true' : 'false');
  }
  if (data.discord_notify_rewards !== undefined) {
    AppSetting.set('discord_notify_rewards', boolFlag(data.discord_notify_rewards) ? 'true' : 'false');
  }

  logActivity('settings_updated', 'Discord notification settings updated');
  res.json({ success: true });
});

settingsRouter.all('/settings/discord/test', async (req: Request, res: Response) => {
  const webhookUrl = String(req.body?.discord_webhook_url || req.body?.webhook_url || AppSetting.get('discord_webhook_url', '') || '').trim();
  if (webhookUrl) {
    AppSetting.set('discord_webhook_url', webhookUrl);
  }

  const ok = await sendGotifyNotification(
    'Discord Notification Test',
    '✅ Connection test successful! Your Chores & Rewards app is connected to Discord.',
    5
  );

  res.json({
    success: ok,
    message: ok ? 'Test message sent to Discord!' : 'Failed to send test message. Check your Webhook URL.',
  });
});

settingsRouter.get('/api/sounds', (_req: Request, res: Response) => {
  res.json({ success: true, sounds: listSoundEntries() });
});

settingsRouter.post(
  ['/api/sounds/upload', '/api/upload_sound'],
  requireAdult,
  soundUpload.fields([
    { name: 'sound_file', maxCount: 1 },
    { name: 'file', maxCount: 1 },
    { name: 'sound', maxCount: 1 },
  ]),
  (req: Request, res: Response) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const uploaded = files?.sound_file?.[0] || files?.file?.[0] || files?.sound?.[0];
    if (!uploaded) {
      res.status(400).json({ success: false, error: 'No sound file uploaded' });
      return;
    }
    const hidden = loadHiddenSounds();
    if (hidden.has(uploaded.filename)) {
      hidden.delete(uploaded.filename);
      saveHiddenSounds(hidden);
    }
    res.json({
      success: true,
      filename: uploaded.filename,
      url: `/static/uploads/sounds/${encodeURIComponent(uploaded.filename)}`,
    });
  }
);

settingsRouter.post(['/api/sounds/delete', '/api/delete_sound'], requireAdult, (req: Request, res: Response) => {
  const rawName = String(req.body?.filename || '').trim();
  const base = path.basename(rawName);
  if (!base || !SOUND_EXTENSIONS.includes(path.extname(base).toLowerCase())) {
    res.status(400).json({ success: false, error: 'Invalid sound filename' });
    return;
  }

  const customPath = path.join(UPLOADS_DIR, 'sounds', base);
  const bundledPath = path.join(STATIC_DIR, 'sounds', base);
  let found = false;

  if (fs.existsSync(customPath)) {
    try {
      fs.unlinkSync(customPath);
      found = true;
    } catch {
      // ignore
    }
  }
  if (fs.existsSync(bundledPath)) {
    const hidden = loadHiddenSounds();
    hidden.add(base);
    saveHiddenSounds(hidden);
    found = true;
  }

  if (!found) {
    res.status(404).json({ success: false, error: 'Sound file not found' });
    return;
  }
  res.json({ success: true });
});

settingsRouter.get('/api/images', (_req: Request, res: Response) => {
  const imagesDir = path.join(STATIC_DIR, 'images');
  const exts = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
  const list: string[] = [];
  if (fs.existsSync(imagesDir)) {
    for (const f of fs.readdirSync(imagesDir)) {
      if (exts.includes(path.extname(f).toLowerCase())) {
        list.push(`/static/images/${f}`);
      }
    }
  }
  list.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  res.json({ success: true, images: list });
});

settingsRouter.post('/settings/quiz', formParser.none(), requireAdult, (req: Request, res: Response) => {
  try {
    const raw = req.body?.quiz_questions_json ?? req.body?.questions;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      res.status(400).json({ success: false, error: 'Invalid quiz questions array' });
      return;
    }
    saveQuizQuestions(parsed);
    logActivity('settings_updated', 'Quiz questions updated');
    res.json({ success: true, questions: parsed });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

settingsRouter.post('/settings/extras', formParser.none(), requireAdult, (req: Request, res: Response) => {
  try {
    const raw = req.body?.extra_chores_json ?? req.body?.extras;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      res.status(400).json({ success: false, error: 'Invalid extra chores list' });
      return;
    }
    const cleaned = parsed.map((item, idx) => normaliseExtraChore(item, idx)).filter(Boolean) as any[];
    if (cleaned.length === 0) {
      res.status(400).json({ success: false, error: 'Add at least one extra chore' });
      return;
    }
    saveExtraChores(cleaned);
    logActivity('settings_updated', 'Extra chores catalog updated');
    res.json({ success: true, extras: cleaned });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

settingsRouter.post(
  ['/settings/screensaver', '/api/screensaver/config'],
  formParser.none(),
  requireAdult,
  (req: Request, res: Response) => {
    const data = req.body || {};
    const boolFlag = (v: any) => v === true || v === 'true' || v === 'on' || v === '1';
    const rawEnabled = 'screensaver_enabled' in data ? data.screensaver_enabled : data.enabled;
    if (rawEnabled !== undefined) {
      AppSetting.set('screensaver_enabled', boolFlag(rawEnabled) ? 'true' : 'false');
    }

    if (data.idle_minutes !== undefined) {
      const mins = Math.max(1, Number(data.idle_minutes) || 5);
      AppSetting.set('screensaver_idle_timeout', String(mins * 60));
    } else if (data.screensaver_idle_timeout !== undefined || data.idle_timeout !== undefined) {
      const secs = Math.max(15, Number(data.screensaver_idle_timeout ?? data.idle_timeout) || 180);
      AppSetting.set('screensaver_idle_timeout', String(secs));
    }

    const rawSlide = data.slide_seconds ?? data.slide_duration ?? data.screensaver_slide_duration;
    if (rawSlide !== undefined) {
      AppSetting.set('screensaver_slide_duration', String(Math.max(3, Number(rawSlide) || 15)));
    }
    if (data.screensaver_transition !== undefined) {
      AppSetting.set('screensaver_transition', String(data.screensaver_transition));
    }
    if (data.screensaver_order !== undefined) {
      AppSetting.set('screensaver_order', String(data.screensaver_order));
    }
    if ('screensaver_overlay_clock' in data) {
      AppSetting.set('screensaver_overlay_clock', boolFlag(data.screensaver_overlay_clock) ? 'true' : 'false');
    }
    if ('screensaver_overlay_chores' in data) {
      AppSetting.set('screensaver_overlay_chores', boolFlag(data.screensaver_overlay_chores) ? 'true' : 'false');
    }
    logActivity('settings_updated', 'Screensaver settings updated');
    res.json({ success: true });
  }
);

settingsRouter.get('/api/screensaver/config', (_req: Request, res: Response) => {
  const photos = syncScreensaverPhotos();
  const idleTimeout = Number(AppSetting.get('screensaver_idle_timeout', '300') || 300);
  const slideDuration = Number(AppSetting.get('screensaver_slide_duration', '15') || 15);
  const mediaItems = photos.map((p) => {
    const ext = path.extname(p.filename).toLowerCase();
    const isVideo = ['.mp4', '.webm', '.mov'].includes(ext);
    return {
      filename: p.filename,
      url: `/static/uploads/screensaver/${encodeURIComponent(p.filename)}?v=${p.uploaded_at || 1}`,
      type: isVideo ? 'video' : 'image',
    };
  });
  res.json({
    success: true,
    enabled: (AppSetting.get('screensaver_enabled', 'false') || 'false').toLowerCase() === 'true',
    idle_timeout: idleTimeout,
    idle_minutes: Math.max(1, Math.round(idleTimeout / 60)),
    slide_duration: slideDuration,
    slide_seconds: slideDuration,
    transition: AppSetting.get('screensaver_transition', 'kenburns') || 'kenburns',
    order: AppSetting.get('screensaver_order', 'shuffle') || 'shuffle',
    overlay_clock: (AppSetting.get('screensaver_overlay_clock', 'true') || 'true').toLowerCase() === 'true',
    overlay_chores: (AppSetting.get('screensaver_overlay_chores', 'false') || 'false').toLowerCase() === 'true',
    photos: screensaverPhotoUrls(photos),
    photo_items: mediaItems.map(({ filename, url }) => ({ filename, url })),
    media: mediaItems,
  });
});

settingsRouter.get('/api/screensaver/chore_summary', async (_req: Request, res: Response) => {
  const today = getFamilyToday();
  const { weekdayLower } = getLocalNowNaive(getAppTimezone());
  const peopleRows = await findMany(personTable, {
    orderBy: [asc(personTable.order), asc(personTable.id)],
  });
  const openChores = await findMany(choreTable, {
    where: and(
      eq(choreTable.completed, false),
      or(eq(choreTable.isDaily, false), lte(choreTable.dueDate, today))
    ),
  });

  const people = peopleRows.map((p) => {
    const mine = openChores.filter((c) => {
      if (c.assigned_to_id !== p.id && c.assigned_to !== p.name) return false;
      if (!c.days_of_week || !String(c.days_of_week).trim()) return true;
      return String(c.days_of_week)
        .split(',')
        .map((d: string) => d.trim().toLowerCase())
        .includes(weekdayLower);
    });
    return {
      id: p.id,
      name: p.name,
      avatar: p.avatar || 'default_avatar.png',
      color: p.color || '#ffffff',
      remaining: mine.length,
      chores: mine.slice(0, 6).map((c) => c.title),
    };
  });

  const gcal = await getGoogleCalendarData();
  res.json({
    success: true,
    people,
    events: gcal.events.slice(0, 3),
  });
});

settingsRouter.post(
  '/api/screensaver/upload',
  requireAdult,
  screensaverUpload.any(),
  (req: Request, res: Response) => {
    const files = (req.files as Express.Multer.File[]) || [];
    const current = syncScreensaverPhotos();
    for (const f of files) {
      current.push({ filename: f.filename, uploaded_at: Math.floor(Date.now() / 1000) });
    }
    saveScreensaverPhotosRaw(current);
    res.json({
      success: true,
      photos: screensaverPhotoUrls(current),
      uploaded: files.map((f) => f.filename),
      added: files.length,
      errors: [],
    });
  }
);

settingsRouter.post(['/api/screensaver/delete', '/api/screensaver/delete_media'], requireAdult, (req: Request, res: Response) => {
  const filename = path.basename(String(req.body?.filename || '').trim());
  if (!filename) {
    res.status(400).json({ success: false, error: 'filename required' });
    return;
  }
  const photos = getScreensaverPhotosRaw();
  const remaining = photos.filter((p) => p.filename !== filename);
  saveScreensaverPhotosRaw(remaining);
  const filePath = path.join(UPLOADS_DIR, 'screensaver', filename);
  if (fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // ignore
    }
  }
  res.json({ success: true, photos: screensaverPhotoUrls(remaining) });
});

settingsRouter.post('/api/screensaver/rescan', requireAdult, (_req: Request, res: Response) => {
  const before = new Set(getScreensaverPhotosRaw().map((p) => p.filename));
  const photos = syncScreensaverPhotos();
  const added = photos.filter((p) => !before.has(p.filename)).length;
  res.json({ success: true, photos: screensaverPhotoUrls(photos), added, count: photos.length });
});

settingsRouter.post('/api/screensaver/clear', requireAdult, (_req: Request, res: Response) => {
  const folder = path.join(UPLOADS_DIR, 'screensaver');
  const photos = getScreensaverPhotosRaw();
  for (const p of photos) {
    const filePath = path.join(folder, path.basename(p.filename));
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
    }
  }
  saveScreensaverPhotosRaw([]);
  res.json({ success: true, photos: [], deleted: photos.length });
});

const handleActivityLog = async (req: Request, res: Response) => {
  const typeFilter = String(req.query.type || req.query.action_type || '').trim();
  const userFilter = String(req.query.user || '').trim();

  let sql = 'SELECT * FROM activity_log WHERE 1=1';
  const params: any[] = [];
  if (typeFilter) {
    sql += ' AND type = ?';
    params.push(typeFilter);
  }
  if (userFilter) {
    sql += ' AND user_name = ?';
    params.push(userFilter);
  }
  sql += ' ORDER BY date DESC, id DESC LIMIT 500';
  const logs = await sqlAll(sql, [...params]) as Array<any>;

  const people = await findMany<{ name: string }>(personTable);
  const completedChores = await findMany(choreTable, {
    where: eq(choreTable.completed, true),
  });

  const choresByPerson: Record<string, number> = {};
  const monthlyChoresByPerson: Record<string, number> = {};
  const monthPrefix = getFamilyToday().slice(0, 7);

  for (const p of people) {
    choresByPerson[p.name] = 0;
    monthlyChoresByPerson[p.name] = 0;
  }
  for (const c of completedChores) {
    if (c.assigned_to) {
      choresByPerson[c.assigned_to] = (choresByPerson[c.assigned_to] || 0) + 1;
      if (c.date_completed && String(c.date_completed).startsWith(monthPrefix)) {
        monthlyChoresByPerson[c.assigned_to] = (monthlyChoresByPerson[c.assigned_to] || 0) + 1;
      }
    }
  }

  const distinctTypes = (await sqlAll('SELECT DISTINCT type FROM activity_log ORDER BY type') as Array<{ type: string }>).map(
    (r) => r.type
  );
  const distinctUsers = (
    await sqlAll('SELECT DISTINCT user_name FROM activity_log WHERE user_name IS NOT NULL ORDER BY user_name') as Array<{
      user_name: string;
    }>
  ).map((r) => r.user_name);

  // Normalize logs with action_type and timestamp aliases for frontend compatibility
  const normalizedLogs = logs.map(l => ({
    ...l,
    action_type: l.type,
    timestamp: l.date || l.created_at,
  }));

  res.json({
    success: true,
    logs: normalizedLogs,
    types: distinctTypes,
    users: distinctUsers,
    chores_by_person: choresByPerson,
    monthly_chores_by_person: monthlyChoresByPerson,
  });
};

settingsRouter.get('/api/activity_log', handleActivityLog);
settingsRouter.get('/api/activity_log_data', handleActivityLog);

const handleChoreHistory = async (_req: Request, res: Response) => {
  const completedChores = await findMany(choreTable, {
    where: eq(choreTable.completed, true),
    orderBy: desc(choreTable.dateCompleted),
  });
  const people = await findMany(personTable);

  const choresByPerson: Record<string, number> = {};
  const pointsByPerson: Record<string, number> = {};
  for (const p of people) {
    choresByPerson[p.name] = 0;
    pointsByPerson[p.name] = 0;
  }
  for (const c of completedChores) {
    if (c.assigned_to) {
      choresByPerson[c.assigned_to] = (choresByPerson[c.assigned_to] || 0) + 1;
      pointsByPerson[c.assigned_to] = roundPoints((pointsByPerson[c.assigned_to] || 0) + Number(c.points || 0));
    }
  }

  const today = getFamilyToday();
  const dayKeys = Array.from({ length: 7 }, (_, i) => addDays(today, -(6 - i)));
  const choresPerDay: Record<string, number> = {};
  for (const dk of dayKeys) choresPerDay[dk] = 0;
  for (const c of completedChores) {
    const dk = c.date_completed ? String(c.date_completed).slice(0, 10) : '';
    if (dk && dk in choresPerDay) {
      choresPerDay[dk] += 1;
    }
  }

  const leaderboard = people.map(p => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    completed_count: choresByPerson[p.name] || 0,
    points_earned: pointsByPerson[p.name] || 0,
    current_streak: choresByPerson[p.name] > 0 ? 1 : 0,
    longest_streak: choresByPerson[p.name] > 0 ? 1 : 0,
  }));

  res.json({
    success: true,
    leaderboard,
    completed_chores: completedChores,
    chores_by_person: choresByPerson,
    points_by_person: pointsByPerson,
    chores_per_day: choresPerDay,
    day_keys: dayKeys,
    reward_system: AppSetting.getRewardSystem(),
  });
};

settingsRouter.get('/api/chore_history', handleChoreHistory);
settingsRouter.get('/api/chore_history_data', handleChoreHistory);
