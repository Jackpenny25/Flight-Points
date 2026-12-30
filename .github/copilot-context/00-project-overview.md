# Flight Points - Comprehensive Project Overview

Last verified: 2026-12-30

This file is a repository-safe handover overview. It intentionally contains no secrets,
credentials, private tokens, database values, or environment-variable contents.

## Product purpose

Flight Points is a squadron management web application for:
- maintaining a cadet roster and flight assignments;
- awarding, editing, reviewing, and reporting points;
- recording and reporting attendance;
- showing leaderboards and personal points/attendance views;
- managing rewards and reward suggestions;
- submitting, reviewing, and resolving achievement/support tickets;
- administering accounts, permissions, cadets, reports, integrity checks, and presentation mode.

The application is intended for authorised squadron users. The repository README states
that the repository is private and must not be shared, deployed, run, forked, cloned, or
distributed without the owner's explicit authorisation.

## High-level architecture

- Frontend: React 18, TypeScript, Vite, Tailwind CSS, shadcn/Radix UI primitives, Lucide
  icons, Recharts, and Motion.
- Backend: Express 5 with TypeScript, run through `tsx`.
- Database: PostgreSQL using `pg` and `DATABASE_URL`.
- Authentication: username/password login, bcrypt password hashing, JWT sessions, role
  checks, account permissions, and optional admin safeguard verification.
- Production hosting: Windows Server, Cloudflare Tunnel, and a public domain of
  `flightpoints.uk`.
- API: Express routes under `/api`, with dedicated domain routes and generic data CRUD.
- Control plane: a separate standalone panel on port 4000 for service, deployment,
  database, log, tunnel, process, and command operations.

Main frontend entry flow:
1. `src/main.tsx` mounts React.
2. `src/app/App.tsx` restores authentication state and selects Login or Dashboard.
3. `src/app/components/Dashboard.tsx` selects and renders permission-aware modules.
4. `src/utils/api.ts` communicates with the backend.
5. `src/utils/auth.ts` manages browser authentication state.

The application is API-backed. The repository instructions require all data to come from
the live API; removed legacy local-storage/local-mode implementations must not be restored.

## Frontend modules

The main dashboard uses role and effective-permission checks to expose modules. Current
component areas include:

- Login and session handling.
- Dashboard and TopNav.
- Home shows linked cadets their own totals. Staff shortcuts follow existing tab and action permissions. Presentation accounts still open the editor directly.
- Leaderboards accept optional inclusive dates, show award and attendance contributions, and group joint winners.
- Rewards and reward suggestion/voting workflow.
- Points management.
- Personal "My Points".
- Attendance management and personal "My Attendance".
- Attendance reports.
- Tickets and ticket administration.
- Cadets management.
- Accounts/admin signups and account management.
- Reports/export UI.
- Integrity checks and effective-permission matrix.
- Presentation editor and presentation mode.
- Notification center.
- Privacy policy modal.
- Reusable confirmation dialogs and admin safeguard dialogs.
- Dual-TOTP verification dialog for high-impact bulk cadet operations.

Current permission tab keys are:
`leaderboards`, `rewards`, `points`, `attendance`, `cadets`, `reports`, `integrity`,
`tickets`, `admin`, `signups`, `presentation`, `mypoints`, and `myattendance`.

Current permission action keys are:
`givePoints`, `editPoints`, `deletePoints`, `markAttendance`, `editAttendance`,
`deleteAttendanceSessions`, `manageCadets`, `manageAccounts`, and `unlockAdmin`.

## Roles and access model

Built-in roles in the frontend permission model include:
- `snco`: broad/full operational access.
- `admin`: full operational access in the backend permission model.
- `pointgiver`: points for their own flight and attendance-related actions.
- `staff`: points access across flights, with no attendance administration.
- `cadet`: leaderboards, rewards, tickets, personal points, and personal attendance.
- `presentation`: presentation tab only.

Access is not role-only. Effective permissions are merged from:
1. built-in or database-configured role defaults; and
2. per-user permission overrides stored with the account.

The server refreshes effective permissions during authenticated requests. The frontend
also consumes effective permissions to decide which tabs and actions to show. Server-side
action checks remain authoritative.

## Authentication and account behavior

- Signup is disabled; administrators create accounts.
- Login is username-oriented. Internally, usernames are stored with the
  `@flightpoints.local` email-shaped identifier used by the server.
- Passwords are bcrypt-hashed.
- JWT sessions are intended to last seven days.
- JWT payload/account data includes identity and account metadata such as role, linked
  cadet identity, and flight where applicable.
- Login has progressive delays and a temporary lockout after repeated failed attempts.
- Main-site sensitive actions can use a short-lived server-issued safeguard token.
- The main-site safeguard accepts either the configured 6-digit admin PIN or an
  optional authenticator code through `ADMIN_TOTP_SECRET`.
- Bulk cadet add/remove uses a dual-TOTP challenge flow that requires two different
  authenticator codes, separated by code rotation.
- Account changes, role changes, password resets, account deletion, and role-default
  changes should be treated as high-impact operations.

## Role demonstrations

The Preview roles button is available to Flight Point Leads and admins who can unlock admin controls. It uses the existing safeguard. Starting a demo locks elevated controls again. The presenter stays signed in and should keep control of the device because exiting returns to the real dashboard.

The demo uses the usual Cadet, Staff and Point Giver screens with built in role defaults and fictional records. It does not impersonate a named account or reproduce individual overrides. Changes last across role switches in one demo. Exit or reload discards them. Evidence uploads are unavailable.

Keep data access for all demo screens scoped through FlightSession. The demo client has no live fallback. Keep any new administration screens outside preview and test each role with network requests blocked. The main site uses the original pale blue theme in theme.css. Keep the navy header with its thin teal lower border. Header, Home and demo styles are in src/styles/flight.css.

## Points behavior

- Dedicated awarding endpoint: `POST /api/points`.
- Awarding roles include SNCO, staff, and pointgiver.
- Pointgivers are restricted to their own flight.
- Staff can award points across flights.
- NCO and HQ cadets are blocked from receiving points.
- PointsManager validates the selected cadet/flight and uses API-backed records.
- Edit/delete behavior is permission-controlled.
- Recent-point counts are used for informational tab badges.
- Point changes are included in revision/audit history for supported write paths.

## Attendance behavior

- Attendance uses both per-cadet records and bulk-session metadata.
- Bulk attendance submission saves records for the selected flight and selected scope.
- The sticky save bar shows the selected flight, date and present count. Saving includes all non-HQ cadets in scope, even in collapsed sections.
- Register inserts and eligible awards run in batches under the existing transaction lock. Replaying the same request ID preserves one session. Separate sessions can coexist but cannot grant a second attendance award for that day.
- Newly created bulk attendance defaults to absent.
- Recent bulk sessions can be expanded and edited inline.
- Edit and delete-session operations are permission-controlled.
- Attendance reports are available to authorised users.
- Attendance status updates are included in revision/audit history.

## Rewards and suggestions

- Rewards move through active -> claimed -> expired states.
- Reward suggestions move through pending -> approved/rejected states.
- Any role except SNCO can submit a reward suggestion.
- Approved suggestions can be voted on.
- Rewards, suggestions, and votes use dedicated API/schema initialization.
- Reward counts are informational badges and are cleared when their tab is viewed.

## Tickets

- Users can submit tickets with optional evidence and supporting information.
- Ticket creation accepts a file or an HTTPS evidence link. Local evidence downloads require ticket access.
- Tickets have admin review/update workflows.
- Open tickets are counted for action badges.
- Ticket creation and ticket-related operations are rate-limited.
- The server stores ticket attachments privately. Existing local attachments download through the same authenticated route as new files.

## Leaderboards, reports, and presentation

- Leaderboards aggregate points and rank users/cadets.
- Presentation statistics support a dedicated presentation workflow.
- Presentation mode provides a slide-based, auto-advancing display.
- Reports provide authorised views and exports for operational reporting.
- CSV export was deliberately removed and should not be restored.

## Data model

Primary PostgreSQL tables and concepts:
- `cadets`: cadet roster, name, flight, rank, NCO status, and timestamps.
- `points`: awarded point records, reason/type, date, flight, giver, and timestamps.
- `attendance_bulks`: metadata for bulk attendance submissions.
- `attendance`: per-cadet attendance status, date, flight, submitter, and bulk-session link.
- `rewards`: reward title, instructions, prize, end date, creator, and timestamps.
- `reward_suggestions`: suggestion queue, status, submitter, metadata, and moderation.
- `reward_votes`: votes for reward suggestions.
- `app_users`: login identity, role, linked cadet, password data, and permission overrides.
- `role_permission_defaults`: database-configured full permission defaults by role.
- `tickets`: ticket state, requester, details, evidence references, and review metadata.
- `revision_history`: audit trail with record type/id, action, actor, role, changed fields,
  change summary, and before/after data.

Generic CRUD uses `mapToDb` for camelCase -> snake_case mapping and `mapToClient` for the
reverse. Generic responses are normally flat arrays and callers should guard with
`Array.isArray(data)`.

## API surface

Important dedicated endpoints include:
- Authentication: `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`,
  `/api/auth/users`, `/api/auth/lookup-email`.
- Main-site safeguards: `/api/admin/verify-pin`, `/api/admin/dual-totp-step1`,
  `/api/admin/dual-totp-step2`, `/api/admin/reset-account-password`,
  `/api/admin/create-account`.
- Permissions: `/api/role-defaults`.
- Points: `/api/points`, `/api/my-points`, `/api/leaderboards`,
  `/api/presentation-stats`, `/api/points/recent-count`.
- Attendance: `/api/attendance/bulk`, `/api/attendance/bulks`,
  `/api/attendance/reports`, `/api/attendance/:id/status`.
- Rewards: `/api/reward-suggestions`, `/api/rewards/active-count`,
  `/api/rewards/potential-list`.
- Tickets: `/api/tickets`, `/api/tickets/count`.
- Integrity/audit: `/api/integrity-check`, `/api/integrity-check/count`,
  `/api/revision-history/:type/:id`.
- Ticket attachments: multipart `POST /api/tickets` and authenticated `GET /api/tickets/:id/evidence`.
- Operations: `/api/health`, `/api/deploy-status`, `/api/test-error-alert`.

Generic endpoints:
- `GET/POST /api/data/:type`
- `GET/PUT/DELETE /api/data/:type/:id`

The server also has badge-count endpoints that dashboard components poll approximately
every two minutes.

## Security and privacy posture

Security controls currently present:
- Helmet HTTP security headers.
- CORS allowlists for local development and production domains.
- CSP with restricted default sources.
- JWT_SECRET startup requirement rather than an insecure fallback.
- bcrypt password hashing.
- Authentication middleware and effective-permission refresh.
- Signed sessions have independent request limits. Anonymous requests and failed sign ins still have network limits. Account lockout and admin code protections remain in place.
- Home and leaderboard refreshes pause in hidden tabs. The server shares concurrent leaderboard reads only when the requested dates match.
- Login delay/lockout controls.
- Upload MIME and size checks with randomized server filenames.
- Server-side authorization for points, attendance, accounts, and other sensitive operations.
- Optional TOTP/admin safeguard verification.
- Short-lived server-issued admin safeguard tokens.
- Revision history for supported writes.
- Integrity checks and deployment-status monitoring.

Open or incomplete areas to review:
- Verify attachment downloads after deployment and purge any cached responses or separate reverse-proxy routes for legacy upload paths.
- CSP and authentication should continue to be reviewed for inline-script and token-storage
  risks.
- Certificate-verifying PostgreSQL SSL modes should be used where the deployment supports
  them.
- Account lockout, TOTP, and safeguard flows should be tested against production timing
  and Windows service environments.

## Deployment and operations

Production processes are split:
- `flight-points`: main Express API/NSSM Windows service on port 3001.
- `flight-points-tunnel`: dedicated Cloudflare tunnel/NSSM service.
- `flight-points-panel`: standalone control panel/NSSM service on port 4000.

The scheduled task `Flight-Points_Server_Tunnel` should remain disabled when the tunnel
is owned by the dedicated NSSM service to avoid overlapping owners.

Auto-deploy:
1. resolves Git lock safety;
2. resets/cleans/pulls the configured branch;
3. installs dependencies;
4. runs TypeScript pre-deploy checks;
5. builds the frontend;
6. restarts the API service;
7. performs repeated `/api/health` smoke checks;
8. rolls back to the previous commit if smoke checks fail.

Scheduled operations include auto-deploy every two minutes and weekly backups.

Production logs are normally under:
`C:\inetpub\wwwroot\Flight-Points\Logs\{Server,Tunnel,Deploy,Backup}`

The control panel:
- runs `panel/panel-server.cjs` and `panel/index.html`;
- uses Node.js built-ins in the backend;
- supports TOTP plus a long backup code;
- exposes overview, service, git/deploy, log, database, process, tunnel, port, system, and
  command-center APIs;
- provides an editable PowerShell command runner and command catalog;
- can expose elevated operations only when the panel service context permits elevation;
- should be kept running with restart recovery because it is useful when the main API is
  unhealthy.

For the panel, `panel/panel-server.cjs` is the current runtime. The legacy
`panel/panel-server.js` must not be used as a substitute.

## Development and validation

Package scripts:
- `npm run dev`: Vite development server.
- `npm run server`: Express server via `tsx watch`.
- `npm run dev:all`: frontend + backend concurrently.
- `npm run build`: Vite production build.
- `npm run preview`: preview built frontend.
- `npm run panel`: standalone control panel.

For major changes, the repository instructions require:
- `npm run build`;
- `npm run server` briefly for smoke testing, stopping it after a bounded check.

Do not wait indefinitely for `npm run server` in the workspace environment. The production
server is on a different device/host and may require external database/network access.

## Repository-safety rules

- Never commit or document secrets or private configuration values.
- Never restore removed local-mode/local-storage application data flows.
- Do not restore CSV export functionality.
- Keep role restrictions and action permissions server-enforced.
- Keep deployment pre-checks and post-deploy smoke checks enabled.
- Preserve the no-secrets rule in context files, logs, screenshots, and examples.
- Avoid destructive Git actions unless explicitly requested.
- Do not commit changes on behalf of the user unless explicitly requested.

## Known removed/deprecated files

- `setupFetch.ts`
- `localApiShim.ts`
- `localStore.ts`
- `RoleChangePanel.tsx`
- `AdminPinManager.tsx`
- `DownloadCsvButton.tsx`
- `downloadCsvUtil.ts`

These represent removed local-mode/CSV/admin-panel approaches and should not be recreated
without a new explicit product decision.

## Source map

- Frontend entry: `src/main.tsx`, `src/app/App.tsx`
- Main application UI: `src/app/components/Dashboard.tsx`
- Navigation: `src/app/components/TopNav.tsx`
- API client: `src/utils/api.ts`
- Authentication helpers: `src/utils/auth.ts`
- Permission model: `src/utils/permissions.ts`
- Main backend: `server/server.ts`
- Database connection: `server/db.ts`
- Base SQL schema: `server/schema.sql`
- Migrations: `migrations/`
- Control panel backend: `panel/panel-server.cjs`
- Control panel UI: `panel/index.html`
- Deployment scripts: `auto-deploy.ps1`, `deploy.bat`, `restart-server.ps1`,
  `start-server-and-tunnel.ps1`
- Operational and feature context:
  `.github/copilot-context/`
