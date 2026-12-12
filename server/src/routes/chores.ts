import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { and, asc, eq, gte, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { AppSetting, logActivity, roundPoints, nowNaive } from '../db';
import { downloadAndStoreImage } from '../services/imageDownloader';
import { sqlAll, sqlOne, sqlRun } from '../db/sql';
import { findMany, findOne, softDelete } from '../db/baseQuery';
import { chore as choreTable, person as personTable } from '../db/schema';
import { UPLOADS_DIR } from '../config';
import { requireAuth, requireAdult } from './auth';
import { getAppTimezone, getFamilyToday, getLocalNowNaive, addDays, isChoreOverdue, isDayOfWeekScheduled } from '../utils/time';
import {
  calculateWeeklyProgress,
  checkAndAwardBadges,
  getExtraChores,
  saveExtraChores,
  seedExtraChores,
  normaliseExtraChore,
  getExtrasForPerson,
  getPersonAgeValue,
  extraMatchesAge,
} from '../services/chores';
import { sendGotifyNotification, shouldNotifyPerson } from '../services/gotify';

const CHORES_UPLOAD_DIR = path.join(UPLOADS_DIR, 'chores');
if (!fs.existsSync(CHORES_UPLOAD_DIR)) {
  fs.mkdirSync(CHORES_UPLOAD_DIR, { recursive: true });
}

const choreUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, CHORES_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      const safeBase = path
        .basename(file.originalname, path.extname(file.originalname))
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40);
      cb(null, `${crypto.randomUUID().slice(0, 8)}_${safeBase}${ext}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
});
const formParser = multer();

function formFlagIsTrue(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') return ['on', 'true', '1', 'yes'].includes(val.trim().toLowerCase());
  return false;
}

async function personForAssignment(assignedToId?: number | null, assignedTo?: string | null): Promise<any | null> {
  if (assignedToId) {
    const p = await findOne(personTable, { where: eq(personTable.id, Number(assignedToId)) });
    if (p) return p;
  }
  if (assignedTo) {
    const p = await findOne(personTable, { where: eq(personTable.name, String(assignedTo).trim()) });
    if (p) return p;
  }
  return null;
}

export const choresRouter = Router();

choresRouter.get(['/get_chores', '/chores/get_chores'], async (req: Request, res: Response) => {
  const targetDate = req.query?.date ? String(req.query.date).trim() : null;
  // ?all=1 → every non-deleted chore regardless of today's schedule (used by Settings → All Chores Catalog)
  const includeAll = String(req.query?.all || '') === '1';
  const familyToday = getFamilyToday();
  const isPastDate = Boolean(targetDate && targetDate < familyToday);
  const effectiveDate = targetDate || familyToday;

  const rows = await findMany(choreTable, {
    where: isPastDate
      ? or(isNull(choreTable.createdAt), lte(choreTable.createdAt, `${effectiveDate} 23:59:59`))
      : undefined,
    orderBy: [asc(choreTable.dueDate), asc(choreTable.id)],
  });

  // Get chore_log entries for the target date to know completion state for that date
  const logs = await sqlAll('SELECT * FROM chore_log WHERE for_date = ?', [effectiveDate]) as Array<any>;
  const logByChoreId: Record<number, any> = {};
  for (const l of logs) {
    logByChoreId[l.chore_id] = l;
  }

  // Per-chore current streak (consecutive days with a completion, counting back from today)
  const streakRows = (await sqlAll(
    "SELECT chore_id, for_date FROM chore_log WHERE for_date >= (CAST(? AS date) - INTERVAL '60 day') GROUP BY chore_id, for_date",
    [familyToday]
  )) as Array<{ chore_id: number; for_date: string }>;
  const daysByChore: Record<number, Set<string>> = {};
  for (const row of streakRows) {
    const key = Number(row.chore_id);
    const day = String(row.for_date).slice(0, 10);
    if (!daysByChore[key]) daysByChore[key] = new Set();
    daysByChore[key].add(day);
  }
  const streakForChore = (choreId: number): number => {
    const daySet = daysByChore[choreId];
    if (!daySet) return 0;
    let cursor = daySet.has(familyToday) ? familyToday : addDays(familyToday, -1);
    let streak = 0;
    while (daySet.has(cursor)) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    return streak;
  };

  const chores = rows
    .filter((c) => {
      if (includeAll) return true;
      if (isPastDate) {
        const hasLog = Boolean(logByChoreId[c.id]);
        if (c.is_daily) {
          return isDayOfWeekScheduled(effectiveDate, c.days_of_week) || hasLog;
        } else {
          // Non-daily / one-off chore: only show on past date if it was due on that specific date or completed on that date
          return (c.due_date && String(c.due_date).slice(0, 10) === effectiveDate) || hasLog;
        }
      }
      return true;
    })
    .map((c) => {
      const logEntry = logByChoreId[c.id];
      const isCompleted = isPastDate ? Boolean(logEntry) : (Boolean(c.completed) || Boolean(logEntry));
      return {
        id: c.id,
        title: c.title,
        description: c.description || null,
        assigned_to_id: c.assigned_to_id,
        assigned_to: c.assigned_to,
        points: c.points,
        completed: isCompleted,
        is_daily: Boolean(c.is_daily),
        days_of_week: c.days_of_week || null,
        due_date: c.due_date || null,
        due_datetime: c.due_datetime || null,
        date_completed: logEntry?.completed_at || (isPastDate ? null : (c.date_completed || null)),
        icon: c.icon || null,
        image_url: c.image_url || null,
        is_extra: Boolean(c.is_extra),
        extra_id: c.extra_id || null,
        duration_seconds: c.duration_seconds || null,
        streak: streakForChore(c.id),
        chore_log: logEntry || null,
      };
    });

  res.json({ success: true, date: effectiveDate, is_past: isPastDate, chores });
});

choresRouter.post(
  '/add_chore',
  choreUpload.fields([
    { name: 'chore_image_file', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  requireAdult,
  async (req: Request, res: Response) => {
    try {
      const data = req.body || {};
      const title = String(data.title || '').trim();
      const assignedTo = String(data.assigned_to || '').trim();
      const points = Math.max(0, roundPoints(data.points ?? 1));
      let isDaily = formFlagIsTrue(data.is_daily);
      const dueDatetimeRaw = String(data.due_datetime || '').trim();
      const icon = data.icon ? String(data.icon).trim().slice(0, 20) : null;

      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedFile = files?.chore_image_file?.[0] || files?.image?.[0];
      let imageUrl: string | null = null;
      if (uploadedFile) {
        imageUrl = `/static/uploads/chores/${uploadedFile.filename}`;
      } else if (data.image_url) {
        imageUrl = await downloadAndStoreImage(String(data.image_url).trim(), 'chores');
      }

      let daysOfWeekRaw = data.days_of_week ?? data['days_of_week[]'] ?? [];
      if (typeof daysOfWeekRaw === 'string') {
        daysOfWeekRaw = daysOfWeekRaw.split(',').map((s: string) => s.trim()).filter(Boolean);
      }
      const cleanedDays: string[] = Array.isArray(daysOfWeekRaw)
        ? daysOfWeekRaw.map((d: any) => String(d).trim().toLowerCase()).filter(Boolean)
        : [];

      if (!title || !assignedTo) {
        res.json({ success: false, error: 'Title and Assigned To are required fields.' });
        return;
      }

      const person = await findOne(personTable, { where: eq(personTable.name, assignedTo) });
      if (!person) {
        res.json({ success: false, error: 'Assigned person not found.' });
        return;
      }

      let daysOfWeekStr: string | null = null;
      if (cleanedDays.length > 0) {
        daysOfWeekStr = cleanedDays.join(',');
        isDaily = true;
      }

      let dueDatetime: string | null = null;
      let dueDate: string | null = null;
      if (dueDatetimeRaw) {
        dueDatetime = dueDatetimeRaw.replace('T', ' ').slice(0, 19);
        dueDate = dueDatetime.slice(0, 10);
      } else if (isDaily) {
        dueDate = getFamilyToday();
      }

      const parsedDuration = data.duration_seconds !== undefined && data.duration_seconds !== '' && data.duration_seconds !== null
        ? parseInt(String(data.duration_seconds), 10)
        : 0;
      const durationSeconds = parsedDuration > 0 ? Math.max(10, parsedDuration) : null;
      const description = data.description !== undefined && data.description !== null ? String(data.description).trim() : null;
      const bonusPoints = Math.max(0, roundPoints(data.bonus_points ?? 0));

      const now = nowNaive();
      const info = await sqlRun(`INSERT INTO chore (title, assigned_to_id, assigned_to, points, bonus_points, completed, is_daily, days_of_week, due_date, due_datetime, deleted, icon, image_url, is_extra, extra_id, duration_seconds, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, false, ?, ?, ?, ?, false, ?, ?, ?, ?, ?, ?, ?, ?)`, [title,
          person.id,
          person.name,
          points,
          bonusPoints,
          isDaily,
          daysOfWeekStr,
          dueDate,
          dueDatetime,
          icon,
          imageUrl,
          formFlagIsTrue(data.is_extra),
          data.extra_id ? String(data.extra_id).slice(0, 32) : null,
          durationSeconds,
          description,
          now,
          now]);

      logActivity('chore_added', `Chore '${title}' was added for ${person.name} (${points} pts)`, person.name);

      const notifyNew = AppSetting.get('gotify_notify_new_chore', 'true') === 'true';
      if (notifyNew && (shouldNotifyPerson(person.name) || shouldNotifyPerson(person.id))) {
        sendGotifyNotification('New Chore Added', `Chore '${title}' was assigned to ${person.name} (${points} points).`).catch(() => {});
      }

      res.json({
        success: true,
        chore_id: Number(info.lastInsertRowid),
        is_daily: isDaily,
        image_url: imageUrl,
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Error adding chore' });
    }
  }
);

choresRouter.post(
  '/edit_chore',
  choreUpload.fields([
    { name: 'chore_image_file', maxCount: 1 },
    { name: 'image', maxCount: 1 },
  ]),
  requireAdult,
  async (req: Request, res: Response) => {
    try {
      const data = req.body || {};
      const choreId = Number(data.chore_id ?? data.id);
      const title = String(data.title || '').trim();
      const assignedTo = String(data.assigned_to || '').trim();
      const points = Math.max(0, roundPoints(data.points ?? 1));

      if (!choreId || !title || !assignedTo) {
        res.status(400).json({ success: false, error: 'Missing required fields' });
        return;
      }

      const chore = await findOne(choreTable, { where: eq(choreTable.id, choreId) });
      if (!chore) {
        res.status(404).json({ success: false, error: 'Chore not found' });
        return;
      }

      const person = await findOne(personTable, { where: eq(personTable.name, assignedTo) });
      const assignedToId = person ? person.id : null;

      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedFile = files?.chore_image_file?.[0] || files?.image?.[0];
      let imageUrl = chore.image_url;
      if (uploadedFile) {
        imageUrl = `/static/uploads/chores/${uploadedFile.filename}`;
      } else if (formFlagIsTrue(data.remove_image)) {
        imageUrl = null;
      } else if ('image_url' in data) {
        const raw = data.image_url ? String(data.image_url).trim() : null;
        imageUrl = raw ? await downloadAndStoreImage(raw, 'chores') : null;
      }

      let daysRaw = data.days_of_week ?? data['days_of_week[]'] ?? [];
      if (typeof daysRaw === 'string') {
        daysRaw = daysRaw.split(',').map((s: string) => s.trim()).filter(Boolean);
      }
      const cleanedDays: string[] = Array.isArray(daysRaw)
        ? daysRaw.map((d: any) => String(d).trim().toLowerCase()).filter(Boolean)
        : [];

      let isDaily = Boolean(chore.is_daily);
      let daysOfWeek: string | null = null;
      if (cleanedDays.length > 0) {
        daysOfWeek = cleanedDays.join(',');
        isDaily = true;
      } else if ('is_daily' in data) {
        isDaily = formFlagIsTrue(data.is_daily);
      } else {
        isDaily = false;
      }

      const dueDatetimeRaw = 'due_datetime' in data ? String(data.due_datetime || '').trim() : null;
      let dueDatetime = chore.due_datetime;
      let dueDate = chore.due_date;
      if (dueDatetimeRaw !== null) {
        if (dueDatetimeRaw) {
          dueDatetime = dueDatetimeRaw.replace('T', ' ').slice(0, 19);
          dueDate = dueDatetime.slice(0, 10);
        } else {
          dueDatetime = null;
          dueDate = isDaily ? getFamilyToday() : null;
        }
      }

      const icon = 'icon' in data ? (data.icon ? String(data.icon).trim().slice(0, 20) : null) : chore.icon;
      let durationSeconds: number | null = null;
      if ('duration_seconds' in data) {
        const raw = data.duration_seconds;
        if (raw !== '' && raw !== null && raw !== undefined) {
          const parsed = parseInt(String(raw), 10);
          durationSeconds = parsed > 0 ? parsed : null;
        } else {
          durationSeconds = null;
        }
      } else {
        durationSeconds = chore.duration_seconds && chore.duration_seconds > 0 ? chore.duration_seconds : null;
      }

      const description = 'description' in data ? (data.description ? String(data.description).trim() : null) : (chore.description || null);
      const bonusPoints = 'bonus_points' in data ? Math.max(0, roundPoints(data.bonus_points ?? 0)) : Number(chore.bonus_points || 0);

      await sqlRun(`UPDATE chore SET title = ?, assigned_to = ?, assigned_to_id = ?, points = ?, bonus_points = ?, days_of_week = ?, is_daily = ?, icon = ?, image_url = ?, due_date = ?, due_datetime = ?, duration_seconds = ?, description = ? WHERE id = ?`, [title, assignedTo, assignedToId, points, bonusPoints, daysOfWeek, isDaily, icon, imageUrl, dueDate, dueDatetime, durationSeconds, description, choreId]);

      logActivity('chore_edited', `Chore '${title}' was edited for ${assignedTo}`, assignedTo);
      res.json({
        success: true,
        is_daily: isDaily,
        days_of_week: daysOfWeek || '',
        image_url: imageUrl,
        duration_seconds: durationSeconds,
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Error editing chore' });
    }
  }
);

choresRouter.post('/delete_chore', requireAdult, async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const choreId = Number(data.chore_id || data.id);
    const permanent = formFlagIsTrue(data.permanent);
    if (!choreId) {
      res.status(400).json({ success: false, error: 'Chore ID is required' });
      return;
    }
    const chore = await findOne(choreTable, { where: eq(choreTable.id, choreId) });
    if (!chore) {
      res.status(404).json({ success: false, error: 'Chore not found' });
      return;
    }

    let message = '';
    if (chore.is_daily && !permanent) {
      const tomorrow = addDays(getFamilyToday(), 1);
      await sqlRun('UPDATE chore SET due_date = ?, completed = false WHERE id = ?', [tomorrow, choreId]);
      logActivity('daily_chore_skipped', `Daily chore '${chore.title}' skipped for today`, chore.assigned_to);
      message = `Daily chore '${chore.title}' removed for today and will return tomorrow`;
    } else {
      await softDelete(choreTable, eq(choreTable.id, choreId));
      const logType = chore.is_daily ? 'daily_chore_deleted' : 'chore_deleted';
      logActivity(
        logType,
        chore.is_daily
          ? `Daily chore '${chore.title}' was permanently deleted`
          : `Chore '${chore.title}' was deleted`,
        chore.assigned_to
      );
      message = chore.is_daily
        ? `Daily chore '${chore.title}' has been permanently deleted`
        : `Chore '${chore.title}' deleted successfully`;
    }

    res.json({ success: true, message, chore_id: choreId });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Error deleting chore' });
  }
});

choresRouter.post('/add_daily_chore', formParser.none(), requireAdult, async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const title = String(data.title || '').trim();
    const assignedTo = String(data.assigned_to || '').trim();
    const points = Math.max(0, roundPoints(data.points ?? 1));
    if (!title || !assignedTo) {
      res.status(400).json({ success: false, error: 'Title and Assigned To are required' });
      return;
    }
    const person = await findOne(personTable, { where: eq(personTable.name, assignedTo) });
    const today = getFamilyToday();
    const now = nowNaive();
    const info = await sqlRun('INSERT INTO chore (title, assigned_to_id, assigned_to, points, is_daily, due_date, completed, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, true, ?, false, false, ?, ?)', [title, person ? person.id : null, assignedTo, points, today, now, now]);

    logActivity('daily_chore_added', `Daily chore '${title}' added for ${assignedTo}`, assignedTo);
    const progress = await calculateWeeklyProgress(assignedTo);
    res.json({
      success: true,
      chore_id: Number(info.lastInsertRowid),
      progress,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post('/edit_daily_chore', requireAdult, async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const choreId = Number(data.chore_id || data.id);
    const chore = await findOne(choreTable, { where: and(eq(choreTable.id, choreId), eq(choreTable.isDaily, true)) });
    if (!chore) {
      res.status(404).json({ success: false, error: 'Daily chore not found' });
      return;
    }
    const title = String(data.title || chore.title).trim();
    const assignedTo = String(data.assigned_to || chore.assigned_to).trim();
    const points = Math.max(0, roundPoints(data.points ?? chore.points));
    const person = await findOne(personTable, { where: eq(personTable.name, assignedTo) });
    const daysRaw = Array.isArray(data.days_of_week) ? data.days_of_week : [];
    const cleanedDays = daysRaw.map((d: any) => String(d).trim().toLowerCase()).filter(Boolean);

    await sqlRun('UPDATE chore SET title = ?, assigned_to = ?, assigned_to_id = ?, points = ?, days_of_week = ?, is_daily = true WHERE id = ?', [title, assignedTo, person ? person.id : null, points, cleanedDays.length ? cleanedDays.join(',') : null, choreId]);

    logActivity('daily_chore_edited', `Daily chore '${title}' was edited for ${assignedTo}`, assignedTo);
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post('/delete_daily_chore', requireAdult, async (req: Request, res: Response) => {
  const choreId = Number(req.body?.chore_id);
  if (!choreId) {
    res.status(400).json({ success: false, error: 'Chore ID is required' });
    return;
  }
  const chore = await findOne(choreTable, { where: eq(choreTable.id, choreId) });
  if (!chore) {
    res.status(404).json({ success: false, error: 'Chore not found' });
    return;
  }
  if (!chore.is_daily) {
    res.status(400).json({ success: false, error: 'This endpoint is only for daily chores' });
    return;
  }
  await softDelete(choreTable, eq(choreTable.id, choreId));
  logActivity('daily_chore_deleted', `Daily chore '${chore.title}' was permanently deleted for ${chore.assigned_to}`, chore.assigned_to);
  res.json({
    success: true,
    message: `Daily chore '${chore.title}' has been permanently deleted`,
    chore_id: choreId,
  });
});

choresRouter.post('/complete_chore', requireAuth, async (req: Request, res: Response) => {
  try {
    const choreId = Number(req.body?.chore_id);
    const chore = await findOne(choreTable, { where: eq(choreTable.id, choreId) });
    if (!chore) {
      res.status(404).json({ success: false, error: 'Chore not found' });
      return;
    }

    const tz = getAppTimezone();
    const { isoNaive, dateStr, hour, weekdayLower } = getLocalNowNaive(tz);
    const requestedDate = req.body?.for_date ? String(req.body.for_date).trim() : null;
    const forDate = requestedDate || dateStr;
    const isPastDate = forDate < dateStr;

    // Check if chore was already completed for the target date
    const existingLog = await sqlOne('SELECT id FROM chore_log WHERE chore_id = ? AND for_date = ?', [choreId, forDate]) as any;
    if (isPastDate ? Boolean(existingLog) : (Boolean(chore.completed) || Boolean(existingLog))) {
      res.status(409).json({ success: false, already_completed: true, error: 'This chore is already completed for that date' });
      return;
    }

    if (chore.is_daily && !isDayOfWeekScheduled(forDate, chore.days_of_week)) {
      res.status(400).json({ success: false, error: 'This recurring chore was not scheduled for that date' });
      return;
    }

    const person = await personForAssignment(chore.assigned_to_id, chore.assigned_to);
    const assignedName = person ? person.name : chore.assigned_to;
    const completedBy = req.body?.completed_by ? String(req.body.completed_by).trim() : null;
    const isCompletedForAnother = Boolean(completedBy && completedBy.toLowerCase() !== assignedName.toLowerCase());

    // Timer tracking values
    const targetSeconds = req.body?.target_seconds !== undefined && req.body.target_seconds !== null
      ? Number(req.body.target_seconds)
      : (chore.duration_seconds ? Number(chore.duration_seconds) : null);
    const actualSeconds = req.body?.actual_seconds !== undefined && req.body.actual_seconds !== null
      ? Math.max(0, Number(req.body.actual_seconds))
      : 0;
    const secondsSaved = targetSeconds ? Math.max(0, targetSeconds - actualSeconds) : 0;
    let timerStatus = req.body?.timer_status || 'untimed';
    if (targetSeconds && !req.body?.timer_status) {
      timerStatus = actualSeconds > 0
        ? (actualSeconds <= targetSeconds ? 'completed_early' : 'completed_overtime')
        : 'skipped';
    }

    // Only update chore table completed flag if completed for today
    if (!isPastDate) {
      await sqlRun('UPDATE chore SET completed = true, date_completed = ?, assigned_to = ? WHERE id = ?', [isoNaive,
        assignedName,
        choreId]);
    }

    let pointsAwarded = 0;
    let bonusAwarded = 0;
    let overdue = false;
    let newBadges: Array<any> = [];
    let currentStreak = 0;
    let newPoints = 0;

    if (person) {
      overdue = !isPastDate && !chore.is_extra && Boolean(chore.due_datetime) && isChoreOverdue(chore, isoNaive);
      if (!overdue) {
        pointsAwarded = roundPoints(chore.points);
        let updatedPts = roundPoints(Number(person.points || 0) + pointsAwarded);

        // Check Weekly Milestone Bonus Points
        const configuredBonus = roundPoints(Number(chore.bonus_points || 0));
        if (configuredBonus > 0) {
          const [fy, fm, fd] = forDate.split('-').map(Number);
          const forDateDt = new Date(Date.UTC(fy, fm - 1, fd));
          const dayOfWeek = (forDateDt.getUTCDay() + 6) % 7; // 0=Mon, 6=Sun
          const mondayDt = new Date(forDateDt);
          mondayDt.setUTCDate(forDateDt.getUTCDate() - dayOfWeek);
          const mondayIso = mondayDt.toISOString().slice(0, 10);
          const sundayDt = new Date(mondayDt);
          sundayDt.setUTCDate(mondayDt.getUTCDate() + 6);
          const sundayIso = sundayDt.toISOString().slice(0, 10);

          const scheduledWeekDates: string[] = [];
          for (let i = 0; i < 7; i++) {
            const checkDt = new Date(mondayDt);
            checkDt.setUTCDate(mondayDt.getUTCDate() + i);
            const dateIso = checkDt.toISOString().slice(0, 10);
            if (isDayOfWeekScheduled(dateIso, chore.days_of_week)) {
              scheduledWeekDates.push(dateIso);
            }
          }

          if (scheduledWeekDates.length > 0) {
            const weekLogs = (await sqlAll(
              'SELECT DISTINCT for_date FROM chore_log WHERE chore_id = ? AND for_date >= ? AND for_date <= ?',
              [choreId, mondayIso, sundayIso]
            )) as any[];
            const completedSet = new Set(weekLogs.map((l: any) => l.for_date));
            completedSet.add(forDate);

            const allDaysDone = scheduledWeekDates.every((d) => completedSet.has(d));
            const existingBonus = await sqlOne(
              "SELECT id FROM activity_log WHERE type = 'milestone_bonus' AND description LIKE ? AND date >= ? AND date <= ?",
              [`%chore_${choreId}_bonus%`, mondayIso + ' 00:00:00', sundayIso + ' 23:59:59']
            );

            if (allDaysDone && !existingBonus) {
              bonusAwarded = configuredBonus;
              updatedPts = roundPoints(updatedPts + bonusAwarded);
              logActivity(
                'milestone_bonus',
                `Milestone bonus achieved! Chore '${chore.title}' (chore_${choreId}_bonus) was completed for all ${scheduledWeekDates.length} scheduled days this week. ${bonusAwarded} bonus points awarded to ${assignedName}!`,
                assignedName
              );
            }
          }
        }

        await sqlRun('UPDATE person SET points = ? WHERE id = ?', [updatedPts, person.id]);
        newPoints = roundPoints(updatedPts + Number(person.bonus_points || 0));

        if (req.session) {
          req.session.celebrate_person = assignedName;
          req.session.celebrate_avatar = person.avatar || 'default_avatar.png';
        }

        const dateNote = isPastDate ? ` (for ${forDate})` : '';
        const timerNote = targetSeconds
          ? (actualSeconds > 0
            ? ` [Finished in ${Math.floor(actualSeconds / 60)}m ${actualSeconds % 60}s]`
            : ' [Timer skipped]')
          : '';

        const logMsg = isCompletedForAnother
          ? `Chore '${chore.title}' was completed by ${completedBy} for ${assignedName}${dateNote}${timerNote} and ${pointsAwarded} points were awarded`
          : `Chore '${chore.title}' was completed${dateNote}${timerNote} and ${pointsAwarded} points were awarded`;

        logActivity('chore_completed', logMsg, assignedName);

        const notifyCompleted = AppSetting.get('gotify_notify_chores_completed', 'false') === 'true';
        if (notifyCompleted && (shouldNotifyPerson(person.id) || shouldNotifyPerson(assignedName))) {
          const notifMsg = isCompletedForAnother
            ? `Chore '${chore.title}' was completed by ${completedBy} for ${assignedName}. ${pointsAwarded} points awarded.`
            : `Chore '${chore.title}' was completed by ${assignedName}. ${pointsAwarded} points awarded.`;
          sendGotifyNotification('Chore Completed', notifMsg).catch(() => {});
        }

        if (!isPastDate) {
          const badgeRes = await checkAndAwardBadges(person.id, dateStr, hour, weekdayLower);
          newBadges = badgeRes.newBadges;
          currentStreak = badgeRes.currentStreak;
        }
      } else {
        newPoints = roundPoints(Number(person.points || 0) + Number(person.bonus_points || 0));
        const overdueMsg = isCompletedForAnother
          ? `Chore '${chore.title}' was completed by ${completedBy} for ${assignedName} but was overdue. No points awarded.`
          : `Chore '${chore.title}' was completed but was overdue. No points awarded.`;
        logActivity('chore_completed', overdueMsg, assignedName);
      }
    }

    // Insert structured immutable completion entry in chore_log
    await sqlRun(`
      INSERT INTO chore_log (
        chore_id, chore_title, person_id, person_name,
        completed_by_id, completed_by_name, points_awarded,
        for_date, completed_at, target_seconds, actual_seconds,
        seconds_saved, timer_status, was_overdue
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [choreId,
      chore.title,
      person ? person.id : null,
      assignedName,
      (req.session as any)?.person_id || null,
      completedBy || assignedName,
      pointsAwarded,
      forDate,
      isoNaive,
      targetSeconds,
      actualSeconds,
      secondsSaved,
      timerStatus,
      Boolean(overdue)]);

    const progress = await calculateWeeklyProgress(assignedName);

    res.json({
      success: true,
      assigned_to: assignedName,
      chore_title: chore.title,
      for_date: forDate,
      progress,
      new_points: newPoints,
      points_awarded: pointsAwarded,
      bonus_awarded: bonusAwarded,
      overdue,
      target_seconds: targetSeconds,
      actual_seconds: actualSeconds,
      seconds_saved: secondsSaved,
      timer_status: timerStatus,
      new_badges: newBadges,
      newly_awarded_badges: newBadges,
      current_streak: currentStreak,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || 'Error completing chore' });
  }
});

choresRouter.post('/undo_complete_chore', requireAuth, async (req: Request, res: Response) => {
  try {
    const choreId = Number(req.body?.chore_id);
    const chore = await findOne(choreTable, { where: eq(choreTable.id, choreId) });
    if (!chore) {
      res.status(404).json({ success: false, error: 'Chore not found' });
      return;
    }

    const tz = getAppTimezone();
    const { dateStr } = getLocalNowNaive(tz);
    const forDate = req.body?.for_date ? String(req.body.for_date).trim() : null;

    // Find chore_log entry to undo
    const choreLog = forDate
      ? (await sqlOne('SELECT * FROM chore_log WHERE chore_id = ? AND for_date = ? ORDER BY id DESC LIMIT 1', [choreId, forDate]) as any)
      : (await sqlOne('SELECT * FROM chore_log WHERE chore_id = ? ORDER BY id DESC LIMIT 1', [choreId]) as any);

    if (!choreLog && !chore.completed) {
      res.status(400).json({ success: false, error: 'Chore is not completed' });
      return;
    }

    if (choreLog) {
      await sqlRun('DELETE FROM chore_log WHERE id = ?', [choreLog.id]);
    }

    const person = await personForAssignment(chore.assigned_to_id, chore.assigned_to);
    const assignedName = person ? person.name : chore.assigned_to;

    // Only reset chore.completed if undoing for today or no specific past date
    if (!forDate || forDate === dateStr) {
      await sqlRun('UPDATE chore SET completed = false, date_completed = NULL, assigned_to = ? WHERE id = ?', [assignedName,
        choreId]);
    }

    const pointsToDeduct = choreLog ? Number(choreLog.points_awarded || 0) : Number(chore.points || 0);

    let newPoints = 0;
    if (person && pointsToDeduct > 0) {
      const updatedPts = roundPoints(Math.max(0, Number(person.points || 0) - pointsToDeduct));
      await sqlRun('UPDATE person SET points = ? WHERE id = ?', [updatedPts, person.id]);
      newPoints = roundPoints(updatedPts + Number(person.bonus_points || 0));
      logActivity(
        'chore_undone',
        `Chore '${chore.title}' was undone and ${pointsToDeduct} points were deducted`,
        assignedName
      );
    } else if (person) {
      newPoints = roundPoints(Number(person.points || 0) + Number(person.bonus_points || 0));
      logActivity(
        'chore_undone',
        `Chore '${chore.title}' was undone. No points were deducted.`,
        assignedName
      );
    }

    const progress = await calculateWeeklyProgress(assignedName);
    res.json({
      success: true,
      assigned_to: assignedName,
      chore_id: chore.id,
      chore_title: chore.title,
      for_date: forDate || dateStr,
      new_points: newPoints,
      progress,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || 'Error undoing chore' });
  }
});

choresRouter.post('/clear_completed_chores', requireAdult, async (req: Request, res: Response) => {
  try {
    const personId = req.body?.person_id ? Number(req.body.person_id) : null;
    if (personId) {
      const person = await findOne(personTable, { where: eq(personTable.id, personId) });
      if (person) {
        // Soft delete non-daily completed chores for this person
        const info = await softDelete(
          choreTable,
          and(
            or(eq(choreTable.assignedToId, person.id), eq(choreTable.assignedTo, person.name)),
            eq(choreTable.completed, true),
            eq(choreTable.isDaily, false)
          )
        );
        res.json({ success: true, deleted_count: info.changes });
        return;
      }
    }
    const info = await softDelete(
      choreTable,
      and(eq(choreTable.completed, true), eq(choreTable.isDaily, false))
    );
    res.json({ success: true, deleted_count: info.changes });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.get('/completed_chores_fragment', async (_req: Request, res: Response) => {
  const today = getFamilyToday();
  const completedChores = await findMany(choreTable, {
    where: and(
      eq(choreTable.completed, true),
      isNotNull(choreTable.dateCompleted),
      gte(choreTable.dateCompleted, today)
    ),
  });
  res.json({ success: true, chores: completedChores });
});

choresRouter.get(['/api/extra_chores', '/extra_chores'], requireAuth, async (req: Request, res: Response) => {
  const personIdRaw = req.query.person_id;
  if (personIdRaw !== undefined && personIdRaw !== '') {
    const person = await findOne(personTable, { where: eq(personTable.id, Number(personIdRaw)) });
    if (!person) {
      res.status(404).json({ success: false, error: 'Person not found' });
      return;
    }
    const extras = getExtrasForPerson(person);
    res.json({ success: true, extras, chores: extras, person_age: person.age ?? null });
    return;
  }
  const allExtras = getExtraChores();
  res.json({ success: true, extras: allExtras, chores: allExtras });
});

choresRouter.post(
  ['/claim_extra_chore', '/api/claim_extra_chore', '/extra_chores/claim', '/api/extra_chores/claim'],
  requireAuth,
  async (req: Request, res: Response) => {
    const body = req.body || {};
    const extraKey = body.extra_id || body.extra_chore_id;
    const personId = body.person_id;
    if (!extraKey || !personId) {
      res.status(400).json({ success: false, error: 'extra_id and person_id are required' });
      return;
    }
    const person = await findOne(personTable, { where: eq(personTable.id, Number(personId)) });
    if (!person) {
      res.status(404).json({ success: false, error: 'Person not found' });
      return;
    }
    const extra = getExtraChores().find(
      (e) => (e.id === String(extraKey) || e.title.toLowerCase() === String(extraKey).toLowerCase()) && e.enabled
    );
    if (!extra) {
      res.status(404).json({ success: false, error: 'Extra chore not found' });
      return;
    }
    if (!extraMatchesAge(extra, getPersonAgeValue(person))) {
      res.status(403).json({ success: false, error: 'Extra chore not available for this age' });
      return;
    }

    const openExtras = await findMany(choreTable, {
      where: and(
        eq(choreTable.assignedToId, person.id),
        eq(choreTable.isExtra, true),
        eq(choreTable.completed, false)
      ),
    });

    if (openExtras.some((c) => c.extra_id === extra.id)) {
      res.status(409).json({ success: false, error: 'That extra is already on their list' });
      return;
    }
    if (openExtras.length >= 3) {
      res.status(400).json({ success: false, error: 'Finish an extra first — max 3 at a time' });
      return;
    }

    const now = nowNaive();
    const info = await sqlRun(`INSERT INTO chore (title, assigned_to_id, assigned_to, points, completed, is_daily, due_date, deleted, icon, is_extra, extra_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, false, false, NULL, false, ?, true, ?, ?, ?)`, [extra.title, person.id, person.name, extra.points, extra.icon || null, extra.id, now, now]);

    logActivity('chore_added', `Extra chore '${extra.title}' claimed by ${person.name}`, person.name);

    res.json({
      success: true,
      chore_id: Number(info.lastInsertRowid),
      title: extra.title,
      points: extra.points,
      icon: extra.icon || '',
      assigned_to: person.name,
      person_id: person.id,
      is_extra: true,
      extra_id: extra.id,
    });
  }
);

// Admin Extra Chores Pool CRUD
choresRouter.post(['/api/extra_chores/add', '/extra_chores/add'], requireAdult, (req: Request, res: Response) => {
  try {
    const { title, points, icon, min_age, max_age, enabled } = req.body || {};
    const cleanTitle = String(title || '').trim().slice(0, 100);
    if (!cleanTitle) {
      res.status(400).json({ success: false, error: 'Chore title cannot be empty' });
      return;
    }
    const extras = getExtraChores();
    const newId = `extra_${crypto.randomBytes(6).toString('hex')}`;
    const newChore = normaliseExtraChore({
      id: newId,
      title: cleanTitle,
      points: points !== undefined ? Number(points) : 2,
      icon: String(icon || '⚡').trim() || '⚡',
      min_age: min_age !== undefined ? Number(min_age) : 0,
      max_age: max_age !== undefined && max_age !== null && max_age !== '' ? Number(max_age) : null,
      enabled: enabled !== undefined ? Boolean(enabled) : true,
      sort_order: extras.length,
    }, extras.length);

    if (!newChore) {
      res.status(400).json({ success: false, error: 'Invalid bonus chore data' });
      return;
    }
    extras.push(newChore);
    saveExtraChores(extras);
    logActivity('settings_updated', `Bonus chore '${cleanTitle}' added to pool`);
    res.json({ success: true, chore: newChore, extras });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post(['/api/extra_chores/edit', '/extra_chores/edit', '/api/extra_chores/update', '/extra_chores/update'], requireAdult, (req: Request, res: Response) => {
  try {
    const { id, title, points, icon, min_age, max_age, enabled } = req.body || {};
    const choreId = String(id || '').trim();
    if (!choreId) {
      res.status(400).json({ success: false, error: 'Bonus chore ID is required' });
      return;
    }
    const cleanTitle = String(title || '').trim().slice(0, 100);
    if (!cleanTitle) {
      res.status(400).json({ success: false, error: 'Chore title cannot be empty' });
      return;
    }
    const extras = getExtraChores();
    const idx = extras.findIndex((e) => e.id === choreId);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Bonus chore not found' });
      return;
    }
    const existing = extras[idx];
    const updated = normaliseExtraChore({
      ...existing,
      title: cleanTitle,
      points: points !== undefined ? Number(points) : existing.points,
      icon: icon !== undefined ? String(icon).trim() || '⚡' : existing.icon,
      min_age: min_age !== undefined ? Number(min_age) : existing.min_age,
      max_age: max_age !== undefined ? (max_age !== null && max_age !== '' ? Number(max_age) : null) : existing.max_age,
      enabled: enabled !== undefined ? Boolean(enabled) : existing.enabled,
    }, idx);

    if (!updated) {
      res.status(400).json({ success: false, error: 'Failed to update bonus chore' });
      return;
    }
    extras[idx] = updated;
    saveExtraChores(extras);
    logActivity('settings_updated', `Bonus chore '${cleanTitle}' updated`);
    res.json({ success: true, chore: updated, extras });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post(['/api/extra_chores/delete', '/extra_chores/delete'], requireAdult, (req: Request, res: Response) => {
  try {
    const choreId = String(req.body?.id || '').trim();
    if (!choreId) {
      res.status(400).json({ success: false, error: 'Bonus chore ID is required' });
      return;
    }
    const extras = getExtraChores();
    const existing = extras.find((e) => e.id === choreId);
    const filtered = extras.filter((e) => e.id !== choreId);
    saveExtraChores(filtered);
    logActivity('settings_updated', `Bonus chore '${existing?.title || choreId}' deleted`);
    res.json({ success: true, extras: filtered });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post(['/api/extra_chores/reset_defaults', '/extra_chores/reset_defaults'], requireAdult, (_req: Request, res: Response) => {
  try {
    const seeded = seedExtraChores();
    saveExtraChores(seeded);
    logActivity('settings_updated', 'Bonus chores pool reset to defaults');
    res.json({ success: true, extras: seeded });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

choresRouter.post(['/api/adjust_points', '/adjust_points'], requireAuth, async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const personId = Number(data.person_id);
    const pointsDelta = roundPoints(Number(data.points));
    const reason = String(data.reason || '').trim();

    if (!personId) {
      res.status(400).json({ success: false, error: 'Please choose a family member' });
      return;
    }
    if (Number.isNaN(pointsDelta) || pointsDelta === 0) {
      res.status(400).json({ success: false, error: 'Please enter a valid non-zero points amount' });
      return;
    }
    if (!reason) {
      res.status(400).json({ success: false, error: 'Please enter a reason for the points adjustment' });
      return;
    }

    const person = (await sqlOne('SELECT * FROM person WHERE id = ?', [personId])) as any;
    if (!person) {
      res.status(404).json({ success: false, error: 'Family member not found' });
      return;
    }

    const currentPoints = roundPoints(Number(person.points || 0));
    const newTotal = roundPoints(currentPoints + pointsDelta);

    if (newTotal < 0) {
      res.status(400).json({
        success: false,
        error: `Cannot deduct ${Math.abs(pointsDelta)} points: ${person.name} only has ${currentPoints} points. Points cannot go negative.`,
      });
      return;
    }

    await sqlRun('UPDATE person SET points = ? WHERE id = ?', [newTotal, personId]);

    const isAdd = pointsDelta > 0;
    const actionDesc = isAdd
      ? `Added ${pointsDelta} points to ${person.name}. Reason: ${reason}`
      : `Deducted ${Math.abs(pointsDelta)} points from ${person.name}. Reason: ${reason}`;

    logActivity('points_adjusted', actionDesc, person.name);

    res.json({
      success: true,
      person_id: person.id,
      person_name: person.name,
      previous_points: currentPoints,
      new_points: newTotal,
      points_delta: pointsDelta,
      reason,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || 'Error adjusting points' });
  }
});
