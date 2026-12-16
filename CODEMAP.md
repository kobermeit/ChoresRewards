# ChoresRewards Codebase Index & Map (CODEMAP)

*A rapid architectural lookup and feature index designed for fast navigation, vibe coding, and agent comprehension. Keep this map updated whenever modules are added, refactored, or rearranged.*

---

## 1. Directory Structure Overview

```
choresrewards/
├── client/                     # React 18 + Vite + TypeScript Frontend
│   ├── src/
│   │   ├── features/           # Domain feature modules (Pure UI, hooks, subcomponents)
│   │   │   ├── chores/         # Chores kanban, cards, timer reverse face, celebrations
│   │   │   ├── meals/          # 1/2-week meal planner, recipe cards, view/edit modals
│   │   │   ├── shopping/       # Store columns, quick add, history, suggestions
│   │   │   ├── rewards/        # Reward cards, claim modal, edit modal, redeemed pool
│   │   │   ├── dashboard/      # Family stats, visual timer widget, quick shortcuts, mini widgets
│   │   │   ├── calendar/       # Month grid, upcoming schedule view, event modal
│   │   │   ├── notes/          # Rich text sticky notes, Reddit-style note feed, view/edit modal
│   │   │   ├── settings/       # Settings tabs (General, Family, Chores, Seasonal, Sounds, etc.)
│   │   │   ├── overlays/       # Screensaver ambient clock, visual timer modal, kids play games, sync splash
│   │   │   ├── offline/        # Connectivity monitor (wake/reconnect probe) + non-blocking offline banner
│   │   │   └── header/         # Weather widget, clock widget, forecast modal
│   │   ├── components/         # Top-level coordinators, legacy backward-compat shims, & shared UI
│   │   │   ├── ui/             # Design system primitives: Button, Card, CardShell, TimerRing, Input, Select, AssigneeSelect, CustomDropdown, Badge
│   │   │   └── common/         # Common dialogs, Modal, ColorPicker
│   │   ├── context/            # Global React contexts (AppContext, TimerContext)
│   │   ├── store/              # Redux Toolkit, RTK Query (api.ts), uiSlice.ts (redux-persist), connectivitySlice.ts (runtime)
│   │   ├── hooks/              # Custom hooks (useSettings, useNavigation, useBodyScrollLock)
│   │   ├── types/              # Domain TypeScript types (*.types.ts)
│   │   ├── services/           # Web Audio synth (soundService.ts), service worker registration (serviceWorker.ts)
│   │   └── styles/             # Design tokens (tokens.css) & global styles (components.css)
│   ├── public/                 # Copied verbatim into dist: sw.js (offline shell/snapshot cache), manifest.json
│   └── package.json
├── server/                     # Node.js + Express + TypeScript Backend
│   ├── src/
│   │   ├── config.ts           # Port/paths/version resolution (PORT, DATA_DIR, UPLOADS_DIR, CR_SECRET_KEY)
│   │   ├── index.ts            # Boot sequence: bind port → bootDatabase() (retried) → background work; SIGTERM drain
│   │   ├── db.ts               # Boot (Drizzle migrations + seeds), AppSetting cache, logActivity
│   │   ├── db/                 # Postgres layer: schema.ts, client.ts (pool + many/one), migrate.ts (advisory lock), sql.ts, retry.ts
│   │   ├── routes/             # Express API route handlers (health.ts = /api/health + /api/ping probes, backup.ts = export/import)
│   │   └── services/           # Background services (gotify push, seasons/Easter engine, scraper, mutationDedupe, imageDownloader, backup/restore archives, bootState.ts, dbWatchdog.ts)
│   └── package.json
├── choresrewards/              # Optional Home Assistant add-on (config.yaml = version source of truth + add-on Dockerfile)
├── static/                     # Bundled images & audio clips; static/uploads is the local-dev upload target
├── scripts/verify_ingress.js   # Ingress/path-safety audit (npm run verify — also runs inside the Docker build)
├── scripts/verify_deploy.js    # Container deploy verification (npm run verify:deploy — builds the real image, boots it against a throwaway Postgres, asserts boot/health/recovery)
├── scripts/convert-v1-backup.js # Offline converter: legacy v1 SQLite .tar.gz -> format v2 .tar.gz
├── Dockerfile                  # Production image for Coolify/Docker: port 8099, state volume /data, HEALTHCHECK /api/health (60s start period)
├── docker-compose.yml          # Local / self-hosted Docker run (production is Coolify, not compose)
├── .env.example                # Documented runtime env vars (TZ, DATA_DIR, CR_SECRET_KEY, ENABLE_GOOGLE_CALENDAR)
├── AGENTS.md                   # Agent working memory, rules, and development guidelines
├── DESIGN_SYSTEM.md            # Tokens, UI primitives, and styling constraints
└── CODEMAP.md                  # This file
```

---

## 2. Feature & File Registry

| User Feature / Page | Primary Frontend Feature Module | Compatibility Shim | Backend Route / Database |
| :--- | :--- | :--- | :--- |
| **Chores Kanban & Cards** | `client/src/features/chores/ChoresKanbanSection.tsx`<br>`features/chores/components/ChoreCard.tsx`<br>`features/chores/components/ChoreKanbanColumn.tsx`<br>`features/chores/components/ChoreCelebrationModal.tsx`<br>`features/chores/components/WeeklyMilestoneModal.tsx`<br>`features/chores/components/AdjustPointsModal.tsx`<br>`components/PointsHistoryModal.tsx` | `components/ChoresKanbanSection.tsx` | `/api/chores`, `/api/adjust_points`, `/api/activity_log` (`server/src/routes/chores.ts`, `settings.ts`)<br>Table: `chore`, `activity_log` |
| **Chore Timer (Card Reverse)** | `client/src/components/ChoreTimerCardBack.tsx` | - | `client/src/context/TimerContext.tsx` |
| **Weekly Earning Potential (All Chores)** | `client/src/features/settings/tabs/ChoresSettingsTab.tsx`<br>`features/settings/tabs/ChoresPointsSummary.tsx` (member pills "balance / week")<br>`features/settings/tabs/ChoresPointsBreakdown.tsx` (per-chore × days = pts/wk)<br>`features/settings/choreWeeklyPoints.ts` (pure maths: `scheduledDaysPerWeek`, `computeWeeklyPotential`) | - | `server/src/routes/chores.ts` (`get_chores?all=1`) — bonus points and the extra pool are excluded |
| **PIN Keypads (physical keyboard)** | `client/src/components/PinModals.tsx` (master / adult PIN), `client/src/components/ProfileSwitcherModal.tsx` (profile PIN) — digits, Backspace, Enter, Escape | - | `server/src/routes/auth.ts` |

| **Add / Edit Chore Modal** | `client/src/components/ChoreModal.tsx` | - | `/api/add_chore`, `/api/update_chore` |
| **Meal Planner & Recipes** | `client/src/features/meals/MealPlannerSection.tsx`<br>`features/meals/RecipeLibrarySection.tsx`<br>`features/meals/components/MealDayColumn.tsx`<br>`features/meals/components/RecipeCard.tsx`<br>`features/meals/components/RecipeViewModal.tsx`<br>`features/meals/components/RecipeEditModal.tsx`<br>`features/meals/components/ImportingRecipeModal.tsx` | `components/MealAndShoppingSection.tsx` | `/api/meals`, `/api/recipes/transcribe_photo`, `/api/recipes/transcribe_status/:jobId`, `/api/recipes/delete` (`server/src/routes/household.ts`, `services/gemini.ts`)<br>Tables: `meal_plan`, `recipes`, `shopping_catalog` |
| **Smart Shopping List** | `client/src/features/shopping/ShoppingListSection.tsx`<br>`features/shopping/components/ShoppingStoreLane.tsx`<br>`features/shopping/components/ShoppingIntelligenceModal.tsx` (unified Popular / Restock / History / Catalog modal)<br>`components/ui/StoreSelector.tsx` (shared store selector with icons & `+ Add store…`)<br>`components/ui/Input.tsx` (`<SearchInput />` with prefix icon & suffix clear `✕`)<br>`features/shopping/components/LaneQuickAddDropdown.tsx` | `components/MealAndShoppingSection.tsx` | `/api/shopping`, `/api/shopping/catalog/delete`, `/api/shopping/catalog/toggle_staple`<br>Tables: `shopping_catalog`, `shopping_purchase_log` |
| **Mobile Navigation** | `client/src/components/MobileBottomNav.tsx`<br>`client/src/components/MobileDrawer.tsx` | - | Redux `uiSlice.ts` (`mobileDrawerOpen`) |
| **Offline Mode, Reconnect & PWA** | `client/src/features/offline/ConnectivityMonitor.tsx` (wake / visibility / backoff probe, ingress-token reload)<br>`client/src/features/offline/OfflineStatusBanner.tsx` (non-blocking banner + dismissable pill; the syncing state has Retry **and** Discard)<br>`client/src/components/OfflineSyncManager.tsx` (headless replay engine — replays get a 20 s timeout, give up after 4 failed attempts or 12 h)<br>`client/public/sw.js` (app-shell + bootstrap snapshot cache, `cr-v3`)<br>`client/public/manifest.json`<br>`client/src/services/serviceWorker.ts` | - | `/api/ping` (`server/src/routes/health.ts`)<br>Replay dedupe: `server/src/services/mutationDedupe.ts` — table `applied_mutation`<br>Client state: `connectivitySlice.ts` + `uiSlice.ts` (`offlineQueue` with `attempts`/`lastAttemptAt`, `shoppingCheckedOverrides`, `choreCompletionOverrides`, `offlineBannerDismissed`) |
| **Rewards & Redemption** | `client/src/features/rewards/RewardsSection.tsx`<br>`features/rewards/components/RewardCard.tsx`<br>`features/rewards/components/RewardEditModal.tsx`<br>`features/rewards/components/ClaimRewardModal.tsx` | `components/RewardsSection.tsx` | `/api/rewards`, `/api/rewards/import_url`, `/api/rewards/sync_reward`<br>Daily price sync cron (`server/src/routes/rewards.ts`)<br>Table: `reward` |
| **Family Dashboard** | `client/src/features/dashboard/DashboardSection.tsx`<br>`features/dashboard/widgets/*` (8 memoized widgets) | `components/DashboardSection.tsx` | Aggregated via `/api/data` |
| **Family Calendar** | `client/src/features/calendar/CalendarView.tsx`<br>`features/calendar/components/CalendarMonthView.tsx`<br>`features/calendar/components/CalendarScheduleView.tsx`<br>`features/calendar/components/CalendarDayModal.tsx` | `components/CalendarView.tsx` | `/api/sync_calendar`<br>Table: `google_calendar_settings` |
| **Household Notes** | `client/src/features/notes/NotesSection.tsx`<br>`features/notes/components/NoteRowCard.tsx`<br>`features/notes/components/NoteEditModal.tsx` | `components/CalendarAndNotesSection.tsx` | `/api/text_pads`<br>Table: `text_pad` |
| **System Settings** | `client/src/features/settings/*` (13 tabs: General, Family, Chores, Seasonal, Sounds, Google Gemini AI, Backup, etc.) | `components/SettingsAndLogsViews.tsx` | `/api/prefs`, `/api/seasonal`, `/api/settings`, `/api/settings/gemini`, `/api/settings/test_gemini` |
| **Full-Screen Overlays** | `client/src/features/overlays/ScreensaverOverlay.tsx`<br>`features/overlays/VisualTimerModal.tsx`<br>`features/overlays/KidsPlayWidgetModal.tsx`<br>`features/overlays/SyncSplashOverlay.tsx` | `components/Overlays.tsx` | Redux / `TimerRing.tsx` |
| **Header, Weather & Clock** | `client/src/features/header/WeatherWidget.tsx`<br>`features/header/ClockWidget.tsx`<br>`features/header/WeatherForecastModal.tsx` | `components/Header.tsx` | Open-Meteo API + device clock |
| **Health Probes (containers & offline)** | - | - | `server/src/routes/health.ts` — `/api/health` (`200`/`503` + version + DB status + boot phase, used by the Docker `HEALTHCHECK` and Coolify) and `/api/ping` (`204`, the client's reconnect/wake probe) |
| **Deploy Verification & Boot Resilience** | - | - | `scripts/verify_deploy.js` (`npm run verify:deploy`: real image + throwaway Postgres, asserts boot-while-DB-down, health, restart idempotency, runtime DB loss)<br>`server/src/db/retry.ts` (`withDbRetry`, `DB_BOOT_TIMEOUT_MS` budget 45 s)<br>`server/src/services/bootState.ts` (`starting`/`ready`/`failed`)<br>`server/src/services/dbWatchdog.ts` (logs DB down/up transitions)<br>`server/src/db/migrate.ts` (advisory lock for concurrent boots)<br>`Dockerfile` `HEALTHCHECK --start-period=60s` (must stay above the retry budget) |

| **Backup & Restore (household export/import)** | `client/src/features/settings/tabs/BackupSettingsTab.tsx` | `features/settings/SettingsView.tsx` (`tab === 'backup'`) | `/api/backup/info`, `/api/backup/export`, `/api/backup/import` (`server/src/routes/backup.ts` → `server/src/services/backup.ts`)<br>Archive = `manifest.json` + `database.json` (logical dump of every table) + `secret_key` + `uploads/**`<br>Restore: whitelist-validated tar (v1 SQLite `database.db` still accepted) → safety copy `backups/pre-restore-*.json` → transactional table replace in Postgres + media copy back (no restart) |
| **Notification Bell (Alerts)** | `client/src/components/Header.tsx` (`header-notif-*`, mark read / dismiss; panel is a direct child of `.header-nav-actions` so the tablet burger menu can open it at 769–1400px) | - | `/api/notifications`, `/api/notifications/mark_read`, `/api/notifications/delete` (`server/src/routes/organise.ts`)<br>Table: `notifications` (`dedupe_key`, `read_at`, `dismissed_at`) |
| **Seasonal Scene & Idle Phases** | `client/src/features/seasonal/ChristmasScene.tsx` (coordinator)<br>`client/src/features/seasonal/SceneStills.tsx` (always-on gutter vignette)<br>`client/src/features/seasonal/scene/` → `LivingSceneCanvas.tsx` (high-performance single-layer 2D canvas engine), `terrain.ts` (geometry), `flight.ts` (Santa's 6-beat flight plan), `SkyLayer` / `TerrainLayer` / `VillageLayer`<br>`client/src/hooks/useIdlePhase.ts` (single ladder: active → ambient → screensaver)<br>`client/src/features/overlays/IdleOverlay.tsx` (wake layer + screensaver clock) | `client/src/styles/idlePhases.css` (`data-idle-phase` on `<html>`) | Google `3.svg` village night-graded (`brightness .30 / saturate .5 / contrast 1.15`); actors (Santa, skier, walkers) rendered directly to a single hardware-accelerated 2D canvas with pre-computed spline paths and zero DOM mutations; Santa's 6-beat flight (cruise → dive → **land on the street** → rest → launch → dash), always-on gutter vignette. One idle ladder (`active` → `ambient` → `screensaver` via `data-idle-phase` on `<html>`) replaces the old `useAmbientIdle` + screensaver double-timer; ghosted content is inert, and the waking tap is consumed by `useIdlePhase()` (capture-phase contact + 900 ms click guard) so it can never click the ghosted card underneath |

---

## 3. Types Registry (`client/src/types/`)

All domain types are cleanly separated:
- `chore.types.ts`: `Chore`, `ChoreCelebration`, `ChoreDayTag`, `ChoreLogEntry`
- `reward.types.ts`: `Reward`, `RedeemedReward`
- `meal.types.ts`: `MealPlan`, `Recipe`, `MealType`
- `shopping.types.ts`: `ShoppingItem`, `ShoppingStore`
- `user.types.ts`: `Person`, `UserRole`, `ParentPinAuth`
- `calendar.types.ts`: `CalendarEvent`, `CalendarMonthCell`
- `notes.types.ts`: `NoteItem`, `KanbanNote`, `DashboardStickyNote`
- `navigation.types.ts`: `ViewMode`, `AppTab`
- `seasonal.types.ts`: `SeasonalCharacter`, `SeasonalEvent`, `SeasonalSceneProps`
- `bootstrap.types.ts`: `AppData`, `HouseholdConfig`, `FamilySummary`

---

## 4. State Management Architecture

- **Redux Toolkit & Persistence** (`client/src/store/`):
  - `uiSlice.ts`: Fast local device preferences (`activeView`, `sideNavCollapsed`, `parentManageMode`, `activeTimers`). Also owns the persisted `offlineQueue` (each entry carries a `mutationId` idempotency key) and `shoppingCheckedOverrides` (ticks that survive navigation / reload / offline). Changes here do NOT re-render the monolithic app context.
  - `connectivitySlice.ts`: Runtime-only (never persisted) connectivity truth (`status`, failure count, cached-snapshot timestamp) shared by the banner, sync manager and probe.
  - `api.ts`: RTK Query for caching and invalidating household preferences and seasonal themes.
  - `persistReconciler.ts`: Typed `mergePersistedDefaults` reconciler (equivalent of `autoMergeLevel2`) used as the redux-persist `stateReconciler`. Deep-merges the persisted payload over `initialUiState` so slices shipped after a device last saved its state cannot arrive as `undefined`. Bump `persistConfig.version` + add a `createMigrate` step whenever the persisted shape changes.
  - **Persistence guard rails**: every `uiSlice` reducer that touches a record/array runs through `repairUiState()`; `initialUiState` and `UI_VIEWS` are exported for migration/reconciliation; an unknown persisted `activeView` falls back to a valid view instead of rendering nothing.
- **Resilience & Recovery** (`client/src/services/`):
  - `deviceReset.ts`: `clearDeviceCache()` / `resetDeviceAndReload()` — removes only app-local storage (`persist:choresrewards`, `cr:`, `cr-`) and `cr-` service-worker caches. Never blanket-clears localStorage (HA Ingress shares the origin with `hassTokens`/Lovelace).
  - `globalErrorLog.ts`: `installGlobalErrorHandlers()` (window `error` + `unhandledrejection`), `recordLastError()`, `readLastError()`, `clearLastError()` on the `cr:lastError` key, surfaced by `ErrorBoundary`'s "Technical details".
  - `components/common/ErrorBoundary.tsx`: two levels — `level="section"` (per-view, keeps shell/nav alive) and root (full-screen fallback with Try Again / Reload Page / Clear device cache & reload).
  - `client/src/api.ts`: fetch wrapper — dispatches connectivity results, attaches `X-Client-Mutation-Id`, suppresses duplicate offline toasts, and detects service-worker cache replays (`X-CR-From-Cache`).
- **Context API** (`client/src/context/`):
  - `AppContext.tsx`: Household server payload (`data`), session role gating (`isParent`, `isChild`), toasts, and confirmation dialogs.
  - `TimerContext.tsx`: High-precision choreography timer tick engine synced to Redux storage.
- **Backend Session Persistence** (`server/src/services/sessionStore.ts`):
  - `PgSessionStore`: `connect-pg-simple` store on the shared Postgres pool (`session` table, created by the Drizzle migrations). Parent unlock sessions survive backend restarts, redeploys and multi-device use without dropping back to kiosk mode.
- **Soft-Delete Base Query Layer** (`server/src/db/baseQuery.ts`):
  - `findMany`, `findOne`, `countActive`, `softDelete`, `restoreDeleted`, and `withActiveWhere` automatically filter `deleted = false` on all user-deletable tables (`person`, `chore`, `reward`, `organise_item`, `vehicle_service`, `shopping_catalog`, `recipes`) while allowing `{ includeDeleted: true }` when historical or restore lookups need deleted rows.
- **Rules**:
  - ZERO direct `localStorage` calls.
  - Mobile Navigation: Thumb-reachable bottom bar (`[ Today | Chores | Rewards | Shopping | ☰ Menu ]`) opens unified `MobileDrawer` containing primary/secondary navigation, quick tools (Timer, Clock, Sound), and active profile card with switcher.
  - Keep components pure; memoize cards and kanban lanes with `React.memo`.
  - Use `useMemo` for derived datasets and `useCallback` for stable handlers.
