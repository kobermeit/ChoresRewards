import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { and, asc, desc, eq, isNotNull, or } from 'drizzle-orm';
import { logActivity } from '../db';
import { sqlAll, sqlOne, sqlRun } from '../db/sql';
import { findMany, findOne, softDelete } from '../db/baseQuery';
import { chore as choreTable, organiseItem as organiseItemTable, vehicleService as vehicleServiceTable } from '../db/schema';
import { UPLOADS_DIR } from '../config';
import { requireAdult } from './auth';
import { getFamilyToday, isChoreOverdue, nowNaive } from '../utils/time';

const organisePhotoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, path.join(UPLOADS_DIR, 'organise'));
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
      cb(null, `${req.params.itemId}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function diffDays(targetIso: string, todayIso: string): number {
  const [ty, tm, td] = targetIso.slice(0, 10).split('-').map(Number);
  const [cy, cm, cd] = todayIso.slice(0, 10).split('-').map(Number);
  const tUtc = Date.UTC(ty, tm - 1, td);
  const cUtc = Date.UTC(cy, cm - 1, cd);
  return Math.round((tUtc - cUtc) / 86400000);
}

export function formatOrganiseItem(row: any, todayIso = getFamilyToday()) {
  let status = 'ok';
  let daysUntilDue: number | null = null;
  if (row.due_date) {
    daysUntilDue = diffDays(String(row.due_date), todayIso);
    if (!row.paid) {
      if (daysUntilDue < 0) status = 'overdue';
      else if (daysUntilDue <= (Number(row.reminder_days) || 30)) status = 'due_soon';
    }
  }
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    provider: row.provider || null,
    notes: row.notes || null,
    due_date: row.due_date || null,
    last_date: row.last_date || null,
    paid: Boolean(row.paid),
    cost: row.cost !== null && row.cost !== undefined ? Number(row.cost) : null,
    reminder_days: row.reminder_days ?? 30,
    icon: row.icon || null,
    sort_order: row.sort_order ?? 0,
    status,
    days_until_due: daysUntilDue,
    photo_url: row.photo_filename ? `/static/uploads/organise/${row.photo_filename}` : null,
    vehicle_make: row.vehicle_make || null,
    vehicle_model: row.vehicle_model || null,
    vehicle_year: row.vehicle_year ?? null,
    vehicle_rego: row.vehicle_rego || null,
    current_odometer: row.current_odometer ?? null,
    next_service_date: row.next_service_date || null,
    next_service_mileage: row.next_service_mileage ?? null,
    parent_id: row.parent_id ?? null,
  };
}

export function formatVehicleService(row: any) {
  return {
    id: row.id,
    organise_item_id: row.organise_item_id,
    service_type: row.service_type,
    service_date: row.service_date || null,
    next_service_date: row.next_service_date || null,
    next_service_mileage: row.next_service_mileage ?? null,
    mileage: row.mileage ?? null,
    cost: row.cost !== null && row.cost !== undefined ? Number(row.cost) : null,
    provider: row.provider || null,
    notes: row.notes || null,
  };
}

function optionalInt(raw: any): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = parseInt(String(raw), 10);
  return Number.isNaN(n) ? null : n;
}

function optionalDate(raw: any): string | null {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function validateParentId(raw: any, excludeId?: number): Promise<number | null> {
  if (raw === null || raw === undefined || raw === '' || raw === 0 || raw === '0') return null;
  const parentId = Number(raw);
  if (Number.isNaN(parentId)) throw new Error('Invalid linked car');
  if (excludeId && parentId === excludeId) throw new Error('A car cannot be linked to itself');
  const parent = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, parentId) });
  if (!parent) throw new Error('Linked car not found');
  if (parent.parent_id) throw new Error('Can only link to a car, not another document');
  if (parent.category !== 'Car') throw new Error('Linked item must be a car');
  return parentId;
}

export const organiseRouter = Router();

organiseRouter.get('/api/notifications', async (_req: Request, res: Response) => {
  const today = getFamilyToday();
  const alerts: Array<any> = [];

  // 1. Organise items due within 7 days or overdue
  const orgItems = await findMany(organiseItemTable, {
    where: and(eq(organiseItemTable.paid, false), isNotNull(organiseItemTable.dueDate)),
  });
  for (const item of orgItems) {
    const days = diffDays(String(item.due_date), today);
    if (days <= 7) {
      alerts.push({
        id: `organise:${item.id}`,
        kind: 'organise',
        severity: days < 0 ? 'overdue' : 'due_soon',
        days,
        title: item.title,
        detail:
          days < 0
            ? `Overdue by ${Math.abs(days)}d (${item.category})`
            : days === 0
              ? `Due today (${item.category})`
              : `Due in ${days}d (${item.category})`,
        target: 'organise-section',
        admin_only: true,
      });
    }
  }

  // 2. Vehicle services next_service_date due within 7 days
  const svcRows = await sqlAll(`SELECT vs.*, oi.title as vehicle_title
       FROM vehicle_service vs
       JOIN organise_item oi ON oi.id = vs.organise_item_id
       WHERE vs.next_service_date IS NOT NULL
         AND vs.deleted = false
         AND oi.deleted = false`) as Array<any>;
  for (const svc of svcRows) {
    const days = diffDays(String(svc.next_service_date), today);
    if (days <= 7) {
      alerts.push({
        id: `service:${svc.id}`,
        kind: 'service',
        severity: days < 0 ? 'overdue' : 'due_soon',
        days,
        title: `${svc.vehicle_title}: ${svc.service_type}`,
        detail: days < 0 ? `Service overdue by ${Math.abs(days)}d` : days === 0 ? 'Service due today' : `Service in ${days}d`,
        target: 'organise-section',
        admin_only: true,
      });
    }
  }

  // 3. Chores with deadlines
  const openChores = await findMany(choreTable, {
    where: and(
      eq(choreTable.completed, false),
      or(isNotNull(choreTable.dueDatetime), and(eq(choreTable.isDaily, false), isNotNull(choreTable.dueDate)))
    ),
  });
  for (const c of openChores) {
    const dueStr = c.due_datetime ? String(c.due_datetime).slice(0, 10) : String(c.due_date).slice(0, 10);
    const days = diffDays(dueStr, today);
    if (days <= 7) {
      const overdue = days < 0 || isChoreOverdue(c);
      alerts.push({
        id: `chore:${c.id}`,
        kind: 'chore',
        severity: overdue ? 'overdue' : 'due_soon',
        days,
        title: c.title,
        detail: `${c.assigned_to || 'Unassigned'} — ${overdue ? 'Overdue' : days === 0 ? 'Due today' : `Due in ${days}d`}`,
        target: 'kanban',
        admin_only: false,
      });
    }
  }

  alerts.sort((a, b) => {
    const sevA = a.severity === 'overdue' ? 0 : 1;
    const sevB = b.severity === 'overdue' ? 0 : 1;
    if (sevA !== sevB) return sevA - sevB;
    return a.days - b.days;
  });

  // Persist unread alerts (idempotent upsert by dedupe key, preserving read state)
  const nowIso = nowNaive();
  for (const alert of alerts) {
    const payload: unknown[] = [
      alert.kind,
      alert.severity,
      alert.days,
      alert.title,
      alert.detail,
      alert.target,
      Boolean(alert.admin_only),
    ];
    const existing = (await sqlOne('SELECT id, read_at, dismissed_at, severity, days, title, detail FROM notifications WHERE dedupe_key = ?', [alert.id])) as any;
    if (!existing) {
      await sqlRun(`INSERT INTO notifications (dedupe_key, kind, severity, days, title, detail, target, admin_only)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [alert.id, ...payload]);
      continue;
    }
    const changed =
      existing.severity !== alert.severity ||
      Number(existing.days) !== Number(alert.days) ||
      existing.title !== alert.title ||
      existing.detail !== alert.detail;

    // Dismissed alerts stay hidden until the underlying alert meaningfully changes
    if (existing.dismissed_at != null) {
      if (changed) {
        await sqlRun(`UPDATE notifications
           SET kind = ?, severity = ?, days = ?, title = ?, detail = ?, target = ?, admin_only = ?, updated_at = ?, read_at = NULL, dismissed_at = NULL
           WHERE dedupe_key = ?`, [...payload, nowIso, alert.id]);
      }
      continue;
    }
    if (existing.read_at == null) {
      await sqlRun(`UPDATE notifications
         SET kind = ?, severity = ?, days = ?, title = ?, detail = ?, target = ?, admin_only = ?, updated_at = ?
         WHERE dedupe_key = ? AND read_at IS NULL AND dismissed_at IS NULL`, [...payload, nowIso, alert.id]);
    }
  }

  // Drop stale notifications that no longer have a live backing item
  const liveKeys = new Set(alerts.map((a) => a.id));
  const storedRows = (await sqlAll('SELECT dedupe_key FROM notifications')) as Array<{ dedupe_key: string }>;
  const staleKeys = storedRows.filter((r) => !liveKeys.has(r.dedupe_key)).map((r) => r.dedupe_key);
  for (const key of staleKeys) {
    await sqlRun('DELETE FROM notifications WHERE dedupe_key = ?', [key]);
  }

  const rows = await sqlAll('SELECT * FROM notifications WHERE read_at IS NULL AND dismissed_at IS NULL ORDER BY created_at DESC') as Array<any>;
  const notifAlerts = rows.map((r) => ({
    id: r.dedupe_key,
    kind: r.kind,
    severity: r.severity,
    days: r.days,
    title: r.title,
    detail: r.detail,
    target: r.target,
    admin_only: !!r.admin_only,
  }));

  const recentLogs = await sqlAll('SELECT * FROM activity_log ORDER BY date DESC, id DESC LIMIT 12') as Array<any>;
  const recent = recentLogs.map((l) => ({
    id: l.id,
    type: l.type,
    description: l.description,
    user_name: l.user_name || 'System',
    date_label: String(l.date).slice(0, 16),
  }));

  const overdueCount = notifAlerts.filter((a) => a.severity === 'overdue').length;
  res.json({
    success: true,
    alerts: notifAlerts,
    recent,
    alert_count: notifAlerts.length,
    overdue_count: overdueCount,
  });
});

organiseRouter.post('/api/notifications/mark_read', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const ids: string[] = Array.isArray(body.ids) ? body.ids.map((v: any) => String(v)) : [];

    const keys =
      ids.length > 0
        ? ids
        : ((await sqlAll('SELECT dedupe_key FROM notifications WHERE read_at IS NULL')) as Array<{ dedupe_key: string }>).map(
            (r) => r.dedupe_key
          );

    const nowIso = nowNaive();
    let updated = 0;
    for (const key of keys) {
      const result = await sqlRun('UPDATE notifications SET read_at = ? WHERE dedupe_key = ? AND read_at IS NULL', [
        nowIso,
        key,
      ]);
      if (Number(result.changes) > 0) {
        updated += 1;
      }
    }
    res.json({ success: true, updated, ids: keys });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.post('/api/notifications/delete', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const ids: string[] = Array.isArray(body.ids) ? body.ids.map((v: any) => String(v)) : [];
    if (!ids.length) {
      return res.status(400).json({ success: false, error: 'No notification ids supplied' });
    }
    const nowIso = nowNaive();
    let deleted = 0;
    for (const key of ids) {
      const result = await sqlRun('UPDATE notifications SET read_at = COALESCE(read_at, ?), dismissed_at = ?, updated_at = ? WHERE dedupe_key = ?', [nowIso, nowIso, nowIso, key]);
      if (Number(result.changes) > 0) {
        deleted += 1;
      }
    }
    res.json({ success: true, deleted });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.get(['/api/organise', '/api/organise/items'], async (_req: Request, res: Response) => {
  const rows = await findMany(organiseItemTable, {
    orderBy: [asc(organiseItemTable.category), asc(organiseItemTable.sortOrder), asc(organiseItemTable.id)],
  });
  const today = getFamilyToday();
  res.json({
    success: true,
    items: rows.map((r) => formatOrganiseItem(r, today)),
  });
});

organiseRouter.post(['/api/organise', '/api/organise/items'], requireAdult, async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const title = String(data.title || '').trim().slice(0, 200);
    if (!title) {
      res.status(400).json({ success: false, error: 'Title is required' });
      return;
    }
    const category = String(data.category || 'General').trim().slice(0, 80) || 'General';
    const provider = String(data.provider || '').trim().slice(0, 200) || null;
    const notes = String(data.notes || '').trim().slice(0, 2000) || null;
    const icon = String(data.icon || '').trim().slice(0, 10) || null;
    const paid = Boolean(data.paid);
    const cost = data.cost !== null && data.cost !== undefined && data.cost !== '' ? Number(data.cost) : null;
    const reminderDays = Math.max(1, Math.min(365, parseInt(String(data.reminder_days ?? 30), 10) || 30));
    const dueDate = optionalDate(data.due_date);
    const lastDate = optionalDate(data.last_date);
    const parentId = await validateParentId(data.parent_id);

    let vehicleMake = String(data.vehicle_make || '').trim().slice(0, 100) || null;
    let vehicleModel = String(data.vehicle_model || '').trim().slice(0, 100) || null;
    let vehicleYear = optionalInt(data.vehicle_year);
    let vehicleRego = String(data.vehicle_rego || '').trim().slice(0, 20) || null;
    let currentOdometer = optionalInt(data.current_odometer);
    let nextServiceDate = optionalDate(data.next_service_date);
    let nextServiceMileage = optionalInt(data.next_service_mileage);

    if (parentId) {
      vehicleMake = null;
      vehicleModel = null;
      vehicleYear = null;
      vehicleRego = null;
      currentOdometer = null;
      nextServiceDate = null;
      nextServiceMileage = null;
    }

    const info = await sqlRun(`INSERT INTO organise_item (
          category, title, provider, notes, due_date, last_date, paid, cost, reminder_days, icon,
          vehicle_make, vehicle_model, vehicle_year, vehicle_rego, current_odometer,
          next_service_date, next_service_mileage, parent_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [category,
        title,
        provider,
        notes,
        dueDate,
        lastDate,
        Boolean(paid),
        cost,
        reminderDays,
        icon,
        vehicleMake,
        vehicleModel,
        vehicleYear,
        vehicleRego,
        currentOdometer,
        nextServiceDate,
        nextServiceMileage,
        parentId]);

    const inserted = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, Number(info.lastInsertRowid)) });
    logActivity('organise_added', `Organise item '${title}' added in category '${category}'`);
    res.json({ success: true, item: formatOrganiseItem(inserted) });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.post(['/api/organise/:itemId/renew', '/api/organise/items/:itemId/renew'], requireAdult, async (req: Request, res: Response) => {
  const itemId = Number(req.params.itemId);
  const row = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
  if (!row) {
    res.status(404).json({ success: false, error: 'Item not found' });
    return;
  }
  const months = Math.max(1, Number(req.body?.months) || 12);
  const base = row.due_date ? new Date(row.due_date) : new Date();
  base.setMonth(base.getMonth() + months);
  const newDue = base.toISOString().slice(0, 10);
  await sqlRun('UPDATE organise_item SET due_date = ?, last_date = ?, paid = true WHERE id = ?', [newDue,
    row.due_date || getFamilyToday(),
    itemId]);
  logActivity('organise_renewed', `Renewed ${row.title} to ${newDue}`);
  const updated = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
  res.json({ success: true, item: formatOrganiseItem(updated) });
});

organiseRouter.put(['/api/organise/:itemId', '/api/organise/items/:itemId'], requireAdult, async (req: Request, res: Response) => {
  try {
    const itemId = Number(req.params.itemId);
    const existing = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
    if (!existing) {
      res.status(404).json({ success: false, error: 'Item not found' });
      return;
    }
    const data = req.body || {};

    const title = 'title' in data ? String(data.title || '').trim().slice(0, 200) : existing.title;
    if (!title) {
      res.status(400).json({ success: false, error: 'Title cannot be empty' });
      return;
    }
    const category = 'category' in data ? String(data.category || '').trim().slice(0, 80) || 'General' : existing.category;
    const provider = 'provider' in data ? String(data.provider || '').trim().slice(0, 200) || null : existing.provider;
    const notes = 'notes' in data ? String(data.notes || '').trim().slice(0, 2000) || null : existing.notes;
    const icon = 'icon' in data ? String(data.icon || '').trim().slice(0, 10) || null : existing.icon;
    const paid = 'paid' in data ? Boolean(data.paid) : Boolean(existing.paid);
    const cost =
      'cost' in data
        ? data.cost !== null && data.cost !== undefined && data.cost !== ''
          ? Number(data.cost)
          : null
        : existing.cost;
    const reminderDays =
      'reminder_days' in data
        ? Math.max(1, Math.min(365, parseInt(String(data.reminder_days || 30), 10) || 30))
        : existing.reminder_days;
    const dueDate = 'due_date' in data ? optionalDate(data.due_date) : existing.due_date;
    const lastDate = 'last_date' in data ? optionalDate(data.last_date) : existing.last_date;
    const parentId = 'parent_id' in data ? await validateParentId(data.parent_id, itemId) : existing.parent_id;

    let vehicleMake =
      'vehicle_make' in data ? String(data.vehicle_make || '').trim().slice(0, 100) || null : existing.vehicle_make;
    let vehicleModel =
      'vehicle_model' in data ? String(data.vehicle_model || '').trim().slice(0, 100) || null : existing.vehicle_model;
    let vehicleYear = 'vehicle_year' in data ? optionalInt(data.vehicle_year) : existing.vehicle_year;
    let vehicleRego =
      'vehicle_rego' in data ? String(data.vehicle_rego || '').trim().slice(0, 20) || null : existing.vehicle_rego;
    let currentOdometer = 'current_odometer' in data ? optionalInt(data.current_odometer) : existing.current_odometer;
    let nextServiceDate = 'next_service_date' in data ? optionalDate(data.next_service_date) : existing.next_service_date;
    let nextServiceMileage =
      'next_service_mileage' in data ? optionalInt(data.next_service_mileage) : existing.next_service_mileage;

    if (parentId) {
      vehicleMake = null;
      vehicleModel = null;
      vehicleYear = null;
      vehicleRego = null;
      currentOdometer = null;
      nextServiceDate = null;
      nextServiceMileage = null;
    }

    await sqlRun(`UPDATE organise_item SET
        category = ?, title = ?, provider = ?, notes = ?, due_date = ?, last_date = ?,
        paid = ?, cost = ?, reminder_days = ?, icon = ?,
        vehicle_make = ?, vehicle_model = ?, vehicle_year = ?, vehicle_rego = ?,
        current_odometer = ?, next_service_date = ?, next_service_mileage = ?, parent_id = ?
       WHERE id = ?`, [category,
      title,
      provider,
      notes,
      dueDate,
      lastDate,
      Boolean(paid),
      cost,
      reminderDays,
      icon,
      vehicleMake,
      vehicleModel,
      vehicleYear,
      vehicleRego,
      currentOdometer,
      nextServiceDate,
      nextServiceMileage,
      parentId,
      itemId]);

    const updated = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
    logActivity('organise_updated', `Organise item '${title}' updated`);
    res.json({ success: true, item: formatOrganiseItem(updated) });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.post(
  ['/api/organise/:itemId/photo', '/api/organise/items/:itemId/photo'],
  requireAdult,
  organisePhotoUpload.single('photo'),
  async (req: Request, res: Response) => {
    const itemId = Number(req.params.itemId);
    const item = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
    if (!item) {
      res.status(404).json({ success: false, error: 'Item not found' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file provided' });
      return;
    }

    if (item.photo_filename) {
      const oldPath = path.join(UPLOADS_DIR, 'organise', item.photo_filename);
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          // ignore
        }
      }
    }

    await sqlRun('UPDATE organise_item SET photo_filename = ? WHERE id = ?', [req.file.filename, itemId]);
    logActivity('organise_photo', `Photo uploaded for '${item.title}'`);
    res.json({
      success: true,
      photo_url: `/static/uploads/organise/${req.file.filename}`,
    });
  }
);

organiseRouter.delete(['/api/organise/:itemId', '/api/organise/items/:itemId'], requireAdult, async (req: Request, res: Response) => {
  const itemId = Number(req.params.itemId);
  const item = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
  if (!item) {
    res.status(404).json({ success: false, error: 'Item not found' });
    return;
  }
  await softDelete(organiseItemTable, eq(organiseItemTable.parentId, itemId));
  await softDelete(vehicleServiceTable, eq(vehicleServiceTable.organiseItemId, itemId));
  await softDelete(organiseItemTable, eq(organiseItemTable.id, itemId));
  logActivity('organise_deleted', `Organise item '${item.title}' deleted`);
  res.json({ success: true });
});

organiseRouter.get(['/api/organise/:itemId/services', '/api/organise/items/:itemId/services'], async (req: Request, res: Response) => {
  const itemId = Number(req.params.itemId);
  const item = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
  if (!item) {
    res.status(404).json({ success: false, error: 'Vehicle not found' });
    return;
  }
  const services = await findMany(vehicleServiceTable, {
    where: eq(vehicleServiceTable.organiseItemId, itemId),
    orderBy: [desc(vehicleServiceTable.serviceDate), desc(vehicleServiceTable.id)],
  });
  res.json({ success: true, services: services.map(formatVehicleService) });
});

organiseRouter.post(['/api/organise/:itemId/services', '/api/organise/items/:itemId/services'], requireAdult, async (req: Request, res: Response) => {
  try {
    const itemId = Number(req.params.itemId);
    const item = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
    if (!item) {
      res.status(404).json({ success: false, error: 'Vehicle not found' });
      return;
    }
    const data = req.body || {};
    const serviceType = String(data.service_type || '').trim().slice(0, 200);
    if (!serviceType) {
      res.status(400).json({ success: false, error: 'Service type is required' });
      return;
    }
    const serviceDate = optionalDate(data.service_date);
    const mileage = optionalInt(data.mileage);
    const cost = data.cost !== null && data.cost !== undefined && data.cost !== '' ? Number(data.cost) : null;
    const provider = String(data.provider || '').trim().slice(0, 200) || null;
    const notes = String(data.notes || '').trim().slice(0, 2000) || null;
    const nextServiceDate = optionalDate(data.next_service_date);
    const nextServiceMileage = optionalInt(data.next_service_mileage);

    const info = await sqlRun(`INSERT INTO vehicle_service (
          organise_item_id, service_type, service_date, mileage, cost, provider, notes, next_service_date, next_service_mileage
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [itemId, serviceType, serviceDate, mileage, cost, provider, notes, nextServiceDate, nextServiceMileage]);

    if (mileage !== null && (item.current_odometer === null || mileage > item.current_odometer)) {
      await sqlRun('UPDATE organise_item SET current_odometer = ? WHERE id = ?', [mileage, itemId]);
    }
    if (nextServiceDate !== null) {
      await sqlRun('UPDATE organise_item SET next_service_date = ? WHERE id = ?', [nextServiceDate, itemId]);
    }
    if (nextServiceMileage !== null) {
      await sqlRun('UPDATE organise_item SET next_service_mileage = ? WHERE id = ?', [nextServiceMileage, itemId]);
    }

    const svc = await findOne(vehicleServiceTable, { where: eq(vehicleServiceTable.id, Number(info.lastInsertRowid)) });
    logActivity('vehicle_service_added', `Service '${serviceType}' added to '${item.title}'`);
    res.json({ success: true, service: formatVehicleService(svc) });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.put(['/api/organise/:itemId/services/:serviceId', '/api/organise/items/:itemId/services/:serviceId'], requireAdult, async (req: Request, res: Response) => {
  try {
    const itemId = Number(req.params.itemId);
    const serviceId = Number(req.params.serviceId);
    const svc = await findOne(vehicleServiceTable, {
      where: and(eq(vehicleServiceTable.id, serviceId), eq(vehicleServiceTable.organiseItemId, itemId)),
    });
    if (!svc) {
      res.status(404).json({ success: false, error: 'Service record not found' });
      return;
    }
    const item = await findOne(organiseItemTable, { where: eq(organiseItemTable.id, itemId) });
    const data = req.body || {};

    const serviceType = 'service_type' in data ? String(data.service_type || '').trim().slice(0, 200) : svc.service_type;
    if (!serviceType) {
      res.status(400).json({ success: false, error: 'Service type cannot be empty' });
      return;
    }
    const serviceDate = 'service_date' in data ? optionalDate(data.service_date) : svc.service_date;
    const mileage = 'mileage' in data ? optionalInt(data.mileage) : svc.mileage;
    const cost =
      'cost' in data
        ? data.cost !== null && data.cost !== undefined && data.cost !== ''
          ? Number(data.cost)
          : null
        : svc.cost;
    const provider = 'provider' in data ? String(data.provider || '').trim().slice(0, 200) || null : svc.provider;
    const notes = 'notes' in data ? String(data.notes || '').trim().slice(0, 2000) || null : svc.notes;
    const nextServiceDate = 'next_service_date' in data ? optionalDate(data.next_service_date) : svc.next_service_date;
    const nextServiceMileage =
      'next_service_mileage' in data ? optionalInt(data.next_service_mileage) : svc.next_service_mileage;

    await sqlRun(`UPDATE vehicle_service SET
        service_type = ?, service_date = ?, mileage = ?, cost = ?, provider = ?, notes = ?,
        next_service_date = ?, next_service_mileage = ?
       WHERE id = ?`, [serviceType, serviceDate, mileage, cost, provider, notes, nextServiceDate, nextServiceMileage, serviceId]);

    if (item) {
      if (mileage !== null && (item.current_odometer === null || mileage > item.current_odometer)) {
        await sqlRun('UPDATE organise_item SET current_odometer = ? WHERE id = ?', [mileage, itemId]);
      }
      if (nextServiceDate !== null) {
        await sqlRun('UPDATE organise_item SET next_service_date = ? WHERE id = ?', [nextServiceDate, itemId]);
      }
      if (nextServiceMileage !== null) {
        await sqlRun('UPDATE organise_item SET next_service_mileage = ? WHERE id = ?', [nextServiceMileage, itemId]);
      }
    }

    const updated = await findOne(vehicleServiceTable, { where: eq(vehicleServiceTable.id, serviceId) });
    logActivity('vehicle_service_updated', `Service '${serviceType}' updated`);
    res.json({ success: true, service: formatVehicleService(updated) });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message });
  }
});

organiseRouter.delete(['/api/organise/:itemId/services/:serviceId', '/api/organise/items/:itemId/services/:serviceId'], requireAdult, async (req: Request, res: Response) => {
  const itemId = Number(req.params.itemId);
  const serviceId = Number(req.params.serviceId);
  const svc = await findOne(vehicleServiceTable, {
    where: and(eq(vehicleServiceTable.id, serviceId), eq(vehicleServiceTable.organiseItemId, itemId)),
  });
  if (!svc) {
    res.status(404).json({ success: false, error: 'Service record not found' });
    return;
  }
  await softDelete(vehicleServiceTable, eq(vehicleServiceTable.id, serviceId));
  logActivity('vehicle_service_deleted', `Service '${svc.service_type}' deleted`);
  res.json({ success: true });
});
