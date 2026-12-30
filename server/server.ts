import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
// Wrap ipKeyGenerator to satisfy keyGenerator's (req, res) => string signature
const ipKeyGen = (req: import('express').Request) => ipKeyGenerator(req.ip ?? '');
import { inTransaction, query } from './db';

// --- Types ---
import type { Request, Response, NextFunction } from 'express';

type PermissionTabKey =
  | 'leaderboards'
  | 'rewards'
  | 'points'
  | 'attendance'
  | 'cadets'
  | 'reports'
  | 'integrity'
  | 'tickets'
  | 'admin'
  | 'signups'
  | 'presentation'
  | 'mypoints'
  | 'myattendance';

type PermissionActionKey =
  | 'givePoints'
  | 'editPoints'
  | 'deletePoints'
  | 'markAttendance'
  | 'editAttendance'
  | 'deleteAttendanceSessions'
  | 'manageCadets'
  | 'manageAccounts'
  | 'unlockAdmin';

type PermissionTabs = Record<PermissionTabKey, boolean>;
type PermissionActions = Record<PermissionActionKey, boolean>;

interface StoredPermissionOverrides {
  tabs?: Partial<Record<PermissionTabKey, boolean>>;
  actions?: Partial<Record<PermissionActionKey, boolean>>;
}

interface EffectivePermissions {
  tabs: PermissionTabs;
  actions: PermissionActions;
}

const PERMISSION_TAB_KEYS: PermissionTabKey[] = [
  'leaderboards',
  'rewards',
  'points',
  'attendance',
  'cadets',
  'reports',
  'integrity',
  'tickets',
  'admin',
  'signups',
  'presentation',
  'mypoints',
  'myattendance',
];

const PERMISSION_ACTION_KEYS: PermissionActionKey[] = [
  'givePoints',
  'editPoints',
  'deletePoints',
  'markAttendance',
  'editAttendance',
  'deleteAttendanceSessions',
  'manageCadets',
  'manageAccounts',
  'unlockAdmin',
];

const ROLE_PERMISSION_DEFAULTS: Record<string, EffectivePermissions> = {
  snco: {
    tabs: {
      leaderboards: true,
      rewards: true,
      points: true,
      attendance: true,
      cadets: true,
      reports: true,
      integrity: true,
      tickets: true,
      admin: true,
      signups: true,
      presentation: true,
      mypoints: false,
      myattendance: false,
    },
    actions: {
      givePoints: true,
      editPoints: true,
      deletePoints: true,
      markAttendance: true,
      editAttendance: true,
      deleteAttendanceSessions: true,
      manageCadets: true,
      manageAccounts: true,
      unlockAdmin: true,
    },
  },
  admin: {
    tabs: {
      leaderboards: true,
      rewards: true,
      points: true,
      attendance: true,
      cadets: true,
      reports: true,
      integrity: true,
      tickets: true,
      admin: true,
      signups: true,
      presentation: true,
      mypoints: false,
      myattendance: false,
    },
    actions: {
      givePoints: true,
      editPoints: true,
      deletePoints: true,
      markAttendance: true,
      editAttendance: true,
      deleteAttendanceSessions: true,
      manageCadets: true,
      manageAccounts: true,
      unlockAdmin: true,
    },
  },
  pointgiver: {
    tabs: {
      leaderboards: true,
      rewards: true,
      points: true,
      attendance: true,
      cadets: false,
      reports: false,
      integrity: false,
      tickets: false,
      admin: false,
      signups: false,
      presentation: false,
      mypoints: false,
      myattendance: false,
    },
    actions: {
      givePoints: true,
      editPoints: false,
      deletePoints: false,
      markAttendance: true,
      editAttendance: true,
      deleteAttendanceSessions: false,
      manageCadets: false,
      manageAccounts: false,
      unlockAdmin: false,
    },
  },
  staff: {
    tabs: {
      leaderboards: true,
      rewards: true,
      points: true,
      attendance: false,
      cadets: false,
      reports: false,
      integrity: false,
      tickets: false,
      admin: false,
      signups: false,
      presentation: false,
      mypoints: false,
      myattendance: false,
    },
    actions: {
      givePoints: true,
      editPoints: false,
      deletePoints: false,
      markAttendance: false,
      editAttendance: false,
      deleteAttendanceSessions: false,
      manageCadets: false,
      manageAccounts: false,
      unlockAdmin: false,
    },
  },
  cadet: {
    tabs: {
      leaderboards: true,
      rewards: true,
      points: false,
      attendance: false,
      cadets: false,
      reports: false,
      integrity: false,
      tickets: true,
      admin: false,
      signups: false,
      presentation: false,
      mypoints: true,
      myattendance: true,
    },
    actions: {
      givePoints: false,
      editPoints: false,
      deletePoints: false,
      markAttendance: false,
      editAttendance: false,
      deleteAttendanceSessions: false,
      manageCadets: false,
      manageAccounts: false,
      unlockAdmin: false,
    },
  },
  presentation: {
    tabs: {
      leaderboards: false,
      rewards: false,
      points: false,
      attendance: false,
      cadets: false,
      reports: false,
      integrity: false,
      tickets: false,
      admin: false,
      signups: false,
      presentation: true,
      mypoints: false,
      myattendance: false,
    },
    actions: {
      givePoints: false,
      editPoints: false,
      deletePoints: false,
      markAttendance: false,
      editAttendance: false,
      deleteAttendanceSessions: false,
      manageCadets: false,
      manageAccounts: false,
      unlockAdmin: false,
    },
  },
};

function clonePermissions(input: EffectivePermissions): EffectivePermissions {
  return {
    tabs: { ...input.tabs },
    actions: { ...input.actions },
  };
}

function sanitizePermissionOverrides(raw: any): StoredPermissionOverrides {
  const output: StoredPermissionOverrides = {};
  if (!raw || typeof raw !== 'object') return output;

  if (raw.tabs && typeof raw.tabs === 'object') {
    output.tabs = {};
    for (const key of PERMISSION_TAB_KEYS) {
      if (typeof raw.tabs[key] === 'boolean') {
        output.tabs[key] = raw.tabs[key];
      }
    }
  }

  if (raw.actions && typeof raw.actions === 'object') {
    output.actions = {};
    for (const key of PERMISSION_ACTION_KEYS) {
      if (typeof raw.actions[key] === 'boolean') {
        output.actions[key] = raw.actions[key];
      }
    }
  }

  return output;
}

function sanitizeFullPermissions(raw: any): EffectivePermissions | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.tabs || typeof raw.tabs !== 'object') return null;
  if (!raw.actions || typeof raw.actions !== 'object') return null;
  const tabs = {} as PermissionTabs;
  const actions = {} as PermissionActions;
  for (const key of PERMISSION_TAB_KEYS) {
    tabs[key] = raw.tabs[key] === true;
  }
  for (const key of PERMISSION_ACTION_KEYS) {
    actions[key] = raw.actions[key] === true;
  }
  return { tabs, actions };
}

// In-memory cache for DB-stored role defaults
let roleDefaultsCache: Record<string, EffectivePermissions> | null = null;

function getRoleDefaultPermissions(role: string): EffectivePermissions {
  const normalized = String(role || '').toLowerCase();
  if (roleDefaultsCache) {
    return clonePermissions(roleDefaultsCache[normalized] || roleDefaultsCache['cadet'] || ROLE_PERMISSION_DEFAULTS.cadet);
  }
  return clonePermissions(ROLE_PERMISSION_DEFAULTS[normalized] || ROLE_PERMISSION_DEFAULTS.cadet);
}

function getEffectivePermissions(role: string, overridesRaw: any): EffectivePermissions {
  const effective = getRoleDefaultPermissions(role);
  const overrides = sanitizePermissionOverrides(overridesRaw);

  if (overrides.tabs) {
    for (const key of PERMISSION_TAB_KEYS) {
      if (typeof overrides.tabs[key] === 'boolean') {
        effective.tabs[key] = overrides.tabs[key] as boolean;
      }
    }
  }

  if (overrides.actions) {
    for (const key of PERMISSION_ACTION_KEYS) {
      if (typeof overrides.actions[key] === 'boolean') {
        effective.actions[key] = overrides.actions[key] as boolean;
      }
    }
  }

  return effective;
}

interface UserJwtPayload {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions?: EffectivePermissions;
  cadetName?: string;
  flight?: string;
  sessionVersion?: number;
  iat?: number;
  exp?: number;
}
interface AuthRequest extends Request {
  user?: UserJwtPayload;
}
interface LoginRequestBody {
  email: string;
  password: string;
}
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const _envFilePath = path.join(projectRoot, '.env.local');
const _envFileExists = fs.existsSync(_envFilePath);
console.log(`[startup] projectRoot: ${projectRoot}`);
console.log(`[startup] .env.local: ${_envFilePath} (exists: ${_envFileExists})`);
dotenv.config({ path: _envFilePath, override: false });

// Catch unhandled rejections so the process doesn't silently die mid-startup
process.on('unhandledRejection', (reason) => {
  console.error('[server] Unhandled Rejection (non-fatal):', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[server] Uncaught Exception (process will exit):', err);
  process.exit(1);
});

// ========== CONFIGURABLE CONSTANTS ==========
// Points awarded to each cadet marked 'present' during attendance
const ATTENDANCE_POINTS = 2;

const app = express();
const PORT = Number(process.env.PORT) || 3001;

// Trust proxy (Cloudflare) - trust only first hop
app.set('trust proxy', 1);

const DATA_DIR = process.env.FLIGHT_POINTS_DATA_DIR || path.join(__dirname, '../data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DEFAULT_CENTRAL_LOG_ROOT = 'C:\\inetpub\\wwwroot\\Flight-Points\\Logs';
const LOCAL_LOG_ROOT = path.join(projectRoot, 'Logs');

function resolveServerLogDir() {
  const preferredRoot = process.env.LOG_ROOT || DEFAULT_CENTRAL_LOG_ROOT;
  const preferredServerDir = path.join(preferredRoot, 'Server');
  try {
    if (!fs.existsSync(preferredServerDir)) {
      fs.mkdirSync(preferredServerDir, { recursive: true });
    }
    return preferredServerDir;
  } catch (error) {
    const fallbackServerDir = path.join(LOCAL_LOG_ROOT, 'Server');
    try {
      if (!fs.existsSync(fallbackServerDir)) {
        fs.mkdirSync(fallbackServerDir, { recursive: true });
      }
      console.warn(`Log root '${preferredRoot}' is not writable. Falling back to '${LOCAL_LOG_ROOT}'.`);
      return fallbackServerDir;
    } catch (fallbackError) {
      console.error('Unable to create either preferred or fallback server log directories.', error, fallbackError);
      return preferredServerDir;
    }
  }
}

const SERVER_LOG_DIR = resolveServerLogDir();
const SERVER_ERROR_LOG_FILE = path.join(SERVER_LOG_DIR, `server-errors-${new Date().toISOString().slice(0, 10)}.log`);
// Ensure directories exist
[DATA_DIR, UPLOADS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
});
// Configure multer for file uploads with security restrictions
const EVIDENCE_EXTENSIONS = new Map([
  ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/gif', '.gif'], ['image/webp', '.webp'],
  ['application/pdf', '.pdf'], ['text/plain', '.txt'],
]);
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const uploadEvidence = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 4, fieldSize: 8192, parts: 5 },
  fileFilter: (_req, file, cb) => {
    if (!EVIDENCE_EXTENSIONS.has(file.mimetype)) return cb(new Error('Unsupported evidence file type'));
    cb(null, true);
  },
}).single('file');

function parseTicketEvidence(req: Request, res: Response, next: NextFunction) {
  if (!req.is('multipart/form-data')) return next();
  uploadEvidence(req, res, error => {
    if (!error) return next();
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Evidence must be 5 MB or smaller' : 'Invalid evidence upload' });
  });
}

// Rate limiters
// A whole squadron may share one public IP. Only use the signed user ID
// for quota accounting. requireAuth still checks current permissions and revocation.
function sessionKey(req: Request, res: Response) {
  const token = req.header('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      if (typeof decoded === 'object' && !decoded.purpose && isUuid(decoded.id)) {
        res.locals.session = decoded;
        return 'user:' + decoded.id;
      }
    } catch { /* Invalid credentials share the anonymous quota. */ }
  }
  return 'ip:' + ipKeyGen(req);
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => {
    // Separate anonymous lookup and login budgets, including for stale clients.
    const path = req.path.toLowerCase().replace(/\/$/, '');
    if (path === '/auth/login' || path === '/auth/lookup-email') return path + ':' + ipKeyGen(req);
    return sessionKey(req, res);
  },
});

// Bound concurrent guesses against one account, in addition to the lockout below.
const authLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: { error: 'Too many login attempts, please try again later.' },
  skipSuccessfulRequests: true,
  keyGenerator: req => String(req.body?.email || '').trim().toLowerCase().slice(0, 320),
});

// Count completed failures across accounts. Requests still waiting for bcrypt
// must not count as failures for everyone on the same network.
const networkFailures = new Map<string, { count: number; until: number }>();
function limitFailedLogins(req: Request, res: Response, next: NextFunction) {
  const key = ipKeyGen(req);
  const previous = networkFailures.get(key);
  if (previous && previous.until > Date.now() && previous.count >= 40) {
    res.setHeader('Retry-After', Math.ceil((previous.until - Date.now()) / 1000));
    return res.status(429).json({ error: 'Too many failed sign ins on this network. Please try again later.' });
  }
  res.once('finish', () => {
    if (res.statusCode !== 401 && res.statusCode !== 429) return;
    const now = Date.now();
    const failures = networkFailures.get(key);
    if (failures && failures.until > now) failures.count++;
    else networkFailures.set(key, { count: 1, until: now + 15 * 60 * 1000 });
  });
  next();
}

const accountKey = (req: AuthRequest) => req.user!.id;

// Rate limiter for admin PIN verification (brute-force protection)
const pinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Only 5 attempts per 15 minutes
  message: { error: 'Too many PIN attempts, please try again later.' },
  skipSuccessfulRequests: false,
  keyGenerator: ipKeyGen,
});

// Rate limiter for ticket creation
const ticketLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: { error: 'Too many tickets submitted, please try again later.' },
  keyGenerator: accountKey,
});

// Rate limiter for points awarding
const pointsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50,
  message: { error: 'Too many points awarded, please try again later.' },
  keyGenerator: accountKey,
});

// Rate limiter for file uploads
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: { error: 'Too many file uploads, please try again later.' },
  keyGenerator: ipKeyGen,
});

// ========== ACCOUNT LOCKOUT / PROGRESSIVE DELAY ==========
interface LoginAttemptRecord {
  failures: number;
  lastFailure: number;
  lockedUntil: number;
}
const loginAttempts = new Map<string, LoginAttemptRecord>();
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of networkFailures) if (record.until <= now) networkFailures.delete(key);
  for (const [key, record] of loginAttempts) if (record.lastFailure + LOGIN_ATTEMPT_WINDOW_MS < now) loginAttempts.delete(key);
}, 15 * 60 * 1000).unref();
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_ATTEMPT_WINDOW_MS = 60 * 60 * 1000;   // 1 hour — failures reset after this

function getLoginAttempt(key: string): LoginAttemptRecord {
  const existing = loginAttempts.get(key);
  if (!existing) return { failures: 0, lastFailure: 0, lockedUntil: 0 };
  // Reset if window expired
  if (Date.now() - existing.lastFailure > LOGIN_ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(key);
    return { failures: 0, lastFailure: 0, lockedUntil: 0 };
  }
  return existing;
}

function recordLoginFailure(key: string): { locked: boolean; retryAfterMs: number } {
  const record = getLoginAttempt(key);
  record.failures++;
  record.lastFailure = Date.now();
  if (record.failures >= LOGIN_MAX_FAILURES) {
    record.lockedUntil = Date.now() + LOGIN_LOCKOUT_DURATION_MS;
    loginAttempts.set(key, record);
    return { locked: true, retryAfterMs: LOGIN_LOCKOUT_DURATION_MS };
  }
  // Progressive delay: 0s, 1s, 2s, 4s before lockout
  const delayMs = Math.min(Math.pow(2, record.failures - 1) * 1000, 8000);
  loginAttempts.set(key, record);
  return { locked: false, retryAfterMs: delayMs };
}

function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

function isAccountLocked(key: string): { locked: boolean; retryAfterMs: number } {
  const record = getLoginAttempt(key);
  if (record.lockedUntil > Date.now()) {
    return { locked: true, retryAfterMs: record.lockedUntil - Date.now() };
  }
  // Unlock expired
  if (record.lockedUntil > 0 && record.lockedUntil <= Date.now()) {
    loginAttempts.delete(key);
  }
  return { locked: false, retryAfterMs: 0 };
}

// Security headers with Content Security Policy
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        'https://static.cloudflareinsights.com',
      ],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: [
        "'self'",
        'https://flightpoints.uk',
        'https://api.flightpoints.uk',
        'https://cloudflareinsights.com',
        'https://static.cloudflareinsights.com',
      ],
      objectSrc: ["'none'"],
      frameSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  strictTransportSecurity: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  referrerPolicy: {
    policy: 'strict-origin-when-cross-origin',
  },
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  crossOriginEmbedderPolicy: false,
}));

app.use((_req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=(), xr-spatial-tracking=()'
  );
  next();
});

// Serve static assets BEFORE CORS middleware — static files are public and don't
// need cross-origin protection. This also prevents spurious CORS errors when
// something accesses localhost:3001 directly (e.g. health checks, system monitor).
app.use('/uploads', (_req, res) => res.sendStatus(404));
app.use(express.static(path.join(__dirname, '../dist'), {
  setHeaders: (res, filePath) => {
    const normalizedPath = filePath.replace(/\\/g, '/').toLowerCase();
    if (/\/assets\/[^/]+-[\w-]{8}\.(js|css)$/.test(normalizedPath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    if (normalizedPath.endsWith('/robots.txt') || normalizedPath.endsWith('/sitemap.xml')) {
      res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
      res.setHeader('Pragma', 'public');
      res.setHeader('Expires', new Date(Date.now() + 3600 * 1000).toUTCString());
    }
  },
}));

// Middleware
// Lock CORS to exact allowed origins (no wildcards)
const ALLOWED_ORIGINS = [
  'https://flightpoints.uk',
  'https://api.flightpoints.uk',
  ...(process.env.NODE_ENV !== 'production' ? [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
  ] : []),
];
app.use('/api', cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (server-to-server, curl, etc.)
    if (!origin || ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true);
    } else {
      callback(Object.assign(new Error('Not allowed by CORS'), { statusCode: 403 }));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Safeguard'],
  exposedHeaders: ['Content-Disposition']
}));
app.use(express.json({ limit: '1mb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use('/api/', apiLimiter);

// JWT secret — refuse to start with the insecure default
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === 'changeme') {
  console.error('FATAL: JWT_SECRET is not set or is the insecure default.');
  console.error(`  .env.local path tried : ${_envFilePath}`);
  console.error(`  .env.local file found : ${_envFileExists}`);
  console.error(`  NODE_ENV              : ${process.env.NODE_ENV ?? '(not set)'}`);
  console.error(`  CWD                   : ${process.cwd()}`);
  console.error('Action: set a strong JWT_SECRET in .env.local and restart the service.');
  process.exit(1);
}

// ========== EMAIL ALERTING (FOR LIMITS AND ERRORS) ==========
function getSmtpConfig() {
  return {
    to: process.env.SMTP_TO || '',
    from: process.env.SMTP_FROM || '',
    server: process.env.SMTP_SERVER || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  };
}

function isEmailConfigured(): boolean {
  const cfg = getSmtpConfig();
  return !!(cfg.to && cfg.from && cfg.server);
}

async function sendAlertEmail(subject: string, body: string): Promise<void> {
  if (!isEmailConfigured()) {
    console.log('[Email] Alerting not configured. Skipping email.');
    return;
  }
  try {
    const nodemailer = await import('nodemailer');
    const cfg = getSmtpConfig();
    const transporter = nodemailer.default.createTransport({
      host: cfg.server,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: cfg.user && cfg.pass ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
    await transporter.sendMail({
      from: cfg.from,
      to: cfg.to,
      subject,
      text: body,
    });
    console.log(`[Email] Alert sent: "${subject}"`);
  } catch (err) {
    console.error('[Email] Failed to send alert:', err);
  }
}

// ========== USAGE RATE LIMITING (ATTENDANCE & POINTS) ==========
interface UsageTracker {
  [userId: string]: {
    attendanceBulk: { count: number; date: string };
    points: { totalPoints: number; date: string };
  };
}

const usageTracker: UsageTracker = {};

function getToday(): string {
  return new Date().toISOString().split('T')[0];
}

function getUserUsage(userId: string) {
  if (!usageTracker[userId]) {
    usageTracker[userId] = {
      attendanceBulk: { count: 0, date: getToday() },
      points: { totalPoints: 0, date: getToday() },
    };
  }
  const usage = usageTracker[userId];
  // Reset if date changed
  const today = getToday();
  if (usage.attendanceBulk.date !== today) {
    usage.attendanceBulk = { count: 0, date: today };
  }
  if (usage.points.date !== today) {
    usage.points = { totalPoints: 0, date: today };
  }
  return usage;
}

function checkAttendanceLimit(user: UserJwtPayload): { allowed: boolean; message?: string; remaining?: number } {
  if (!hasActionPermission(user, 'markAttendance')) {
    return { allowed: false, message: 'You do not have permission to submit attendance' };
  }

  const role = (user.role || '').toLowerCase();

  const usage = getUserUsage(user.id);
  const maxReports = role === 'snco' || role === 'admin' ? 5 : 1;
  const current = usage.attendanceBulk.count;

  if (current >= maxReports) {
    return {
      allowed: false,
      message: `Attendance limit reached. You have submitted ${current}/${maxReports} reports today.`,
    };
  }

  return {
    allowed: true,
    remaining: maxReports - current - 1,
  };
}

function checkPointsLimit(user: UserJwtPayload, pointsValue: number): { allowed: boolean; message?: string } {
  if (!hasActionPermission(user, 'givePoints')) {
    return { allowed: false, message: 'You do not have permission to give points' };
  }

  const role = (user.role || '').toLowerCase();

  if (!Number.isFinite(pointsValue)) {
    return { allowed: false, message: 'Points value must be a valid number' };
  }

  const maxPointsPerEntry = role === 'snco' || role === 'admin' ? 30 : 20;

  if (Math.abs(pointsValue) > maxPointsPerEntry) {
    return {
      allowed: false,
      message: `Points limit exceeded. You can give a maximum of ${maxPointsPerEntry} points in a single entry.`,
    };
  }

  return { allowed: true };
}

function incrementAttendanceCount(userId: string): void {
  const usage = getUserUsage(userId);
  usage.attendanceBulk.count++;
}

async function notifyAdminOfLimitReached(
  user: UserJwtPayload,
  limitType: 'attendance' | 'points',
  details: string
): Promise<void> {
  const subject = `[Flight-Points] User limit reached - ${limitType}`;
  const body = `
User: ${user.name} (${user.email})
Role: ${user.role}
Limit Type: ${limitType}
Details: ${details}
Time: ${new Date().toISOString()}
`;
  await sendAlertEmail(subject, body);
}

// Middleware to catch unhandled errors and send alerts
function globalErrorHandler(
  err: any,
  req: express.Request,
  res: express.Response,
  next: NextFunction
): void {
  console.error('[Error]', err?.message || err);
  
  // Don't alert on client errors; only on server errors (5xx)
  if (res.statusCode >= 500) {
    const errorBody = `
ERROR ALERT
Server: ${req.hostname}
Path: ${req.method} ${req.path}
Error: ${err?.message || String(err)}
Stack: ${err?.stack || 'No stack trace'}
Time: ${new Date().toISOString()}
`;
    sendAlertEmail('[Flight-Points] Server Error Alert', errorBody).catch(e => console.error('Failed to send error alert:', e));
  }

  res.status(res.statusCode >= 400 ? res.statusCode : 500).json({
    error: 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { detail: err?.message }),
  });
}

// Middleware to require authentication
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const tokenUser: UserJwtPayload | undefined = res.locals.session;
  if (!tokenUser) return res.status(401).json({ error: 'Invalid or expired token' });

  try {
    await ensureAdminAccountSchema();
    const result = await query(
      `SELECT u.email, u.name, u.role, u.permissions, u.session_version, c.name AS cadet_name, c.flight
       FROM app_users u LEFT JOIN cadets c ON c.id = u.cadet_id WHERE u.id = $1`,
      [tokenUser.id]
    );
    const latest = result.rows[0];
    if (!latest || latest.session_version !== (tokenUser.sessionVersion ?? 0)) {
      return res.status(401).json({ error: 'Session expired. Sign in again.' });
    }

    req.user = {
      ...tokenUser,
      email: latest.email,
      name: latest.name,
      role: latest.role,
      cadetName: latest.cadet_name,
      flight: latest.flight,
      permissions: getEffectivePermissions(latest.role, latest.permissions),
    };
  } catch (error) {
    console.error('Could not verify account access', error);
    return res.status(503).json({ error: 'Could not verify account access' });
  }
  next();
}

// Middleware to require specific roles
function requireRole(allowedRoles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

function hasActionPermission(user: UserJwtPayload | undefined, action: PermissionActionKey): boolean {
  if (!user) return false;
  const effective = user.permissions || getEffectivePermissions(user.role, null);
  return effective.actions[action] === true;
}

function hasTabPermission(user: UserJwtPayload | undefined, tab: PermissionTabKey): boolean {
  if (!user) return false;
  const effective = user.permissions || getEffectivePermissions(user.role, null);
  return effective.tabs[tab] === true;
}

function requireAnyTab(...tabs: PermissionTabKey[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!tabs.some(tab => hasTabPermission(req.user, tab))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

function canReadRoster(user: UserJwtPayload | undefined) {
  const rosterTabs: PermissionTabKey[] = ['points', 'attendance', 'cadets', 'reports', 'signups', 'admin'];
  return rosterTabs.some(tab => hasTabPermission(user, tab)) ||
    (user?.role === 'snco' && hasTabPermission(user, 'rewards'));
}

function canReadAllAttendance(user: UserJwtPayload | undefined) {
  return hasTabPermission(user, 'attendance') || hasTabPermission(user, 'reports') ||
    hasActionPermission(user, 'editAttendance') || hasActionPermission(user, 'deleteAttendanceSessions');
}

// POST /api/auth/login
app.post('/api/auth/login', limitFailedLogins, authLimiter, async (req: Request, res: Response) => {
  const { email, password } = (req.body || {}) as LoginRequestBody;
  if (typeof email !== 'string' || !email || email.length > 320 || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  // Account lockout check (keyed by email to prevent brute-force per account)
  const lockoutKey = String(email).trim().toLowerCase();
  const lockStatus = isAccountLocked(lockoutKey);
  if (lockStatus.locked) {
    const retryMinutes = Math.ceil(lockStatus.retryAfterMs / 60000);
    return res.status(429).json({
      error: `Account temporarily locked due to too many failed attempts. Try again in ${retryMinutes} minute(s).`,
      retryAfterMs: lockStatus.retryAfterMs,
    });
  }

  try {
    await ensureAdminAccountSchema();
    const result = await query('SELECT u.id, u.email, u.name, u.role, u.password_hash, u.permissions, u.session_version, c.id AS cadet_id, c.name AS cadet_name, c.flight FROM app_users u LEFT JOIN cadets c ON c.id = u.cadet_id WHERE u.email = $1', [email]);
    if (result.rows.length === 0) {
      const failResult = recordLoginFailure(lockoutKey);
      if (failResult.locked) {
        return res.status(429).json({
          error: `Too many failed attempts. Account locked for 15 minutes.`,
          retryAfterMs: failResult.retryAfterMs,
        });
      }
      // Progressive delay
      if (failResult.retryAfterMs > 0) {
        await new Promise(resolve => setTimeout(resolve, failResult.retryAfterMs));
      }
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const user = result.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const failResult = recordLoginFailure(lockoutKey);
      if (failResult.locked) {
        return res.status(429).json({
          error: `Too many failed attempts. Account locked for 15 minutes.`,
          retryAfterMs: failResult.retryAfterMs,
        });
      }
      // Progressive delay
      if (failResult.retryAfterMs > 0) {
        await new Promise(resolve => setTimeout(resolve, failResult.retryAfterMs));
      }
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Successful login — clear failure record
    clearLoginFailures(lockoutKey);

    const effectivePermissions = getEffectivePermissions(user.role, user.permissions);

    // Create JWT
    const token = jwt.sign({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sessionVersion: user.session_version,
      permissions: effectivePermissions,
      cadetId: user.cadet_id || undefined,
      cadetName: user.cadet_name || undefined,
      flight: user.flight || undefined,
    }, JWT_SECRET, { expiresIn: '7d' });
    return res.json({ token });
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/auth/logout
app.post('/api/auth/logout', (req: Request, res: Response) => {
  // JWT is client-side, so just return success
  res.json({ success: true });
});

// GET /api/auth/me
app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  res.json({ user: req.user });
});

function hasSignupAdminRole(user?: UserJwtPayload) {
  return hasActionPermission(user, 'manageAccounts');
}

function hasAdminPinRole(user?: UserJwtPayload) {
  return hasActionPermission(user, 'unlockAdmin');
}

// ========== ADMIN ACCOUNT CREATION HELPERS ==========

const PASSWORD_WORDS = [
  'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel',
  'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa',
  'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey',
  'Xray', 'Yankee', 'Zulu', 'Eagle', 'Falcon', 'Hawk', 'Storm', 'Thunder',
  'Phoenix', 'Viper', 'Cobra', 'Tiger', 'Mustang', 'Raptor', 'Shadow',
  'Arrow', 'Blaze', 'Comet', 'Dagger', 'Flare', 'Granite', 'Horizon',
  'Iron', 'Javelin', 'Kodiak', 'Lance', 'Meteor', 'Noble', 'Onyx',
  'Patriot', 'Quartz', 'Rocket', 'Sabre', 'Titan', 'Unity', 'Valor',
  'Warrior', 'Zenith', 'Bolt', 'Crest', 'Dawn', 'Ember', 'Frost',
  'Gale', 'Haven', 'Ivory', 'Jade', 'Kindle', 'Lunar', 'Marvel',
  'Nimbus', 'Orbit', 'Pulse', 'Ridge', 'Spark', 'Trail', 'Ultra',
  'Venture', 'Willow', 'Apex', 'Bridge', 'Canyon', 'Drift', 'Fleet',
  'Guard', 'Herald', 'Impact', 'Jetstream', 'Keystone', 'Legend', 'Mirage',
  'Nexus', 'Outpost', 'Pinnacle', 'Quest', 'Ranger', 'Sentinel', 'Trident',
];

function generatePassword(): string {
  const shortWords = PASSWORD_WORDS.filter((w) => w.length <= 5);
  const sourceWords = shortWords.length >= 2 ? shortWords : PASSWORD_WORDS;

  const w1 = sourceWords[crypto.randomInt(sourceWords.length)];
  let w2 = sourceWords[crypto.randomInt(sourceWords.length)];
  // Avoid same word twice
  while (w2 === w1) {
    w2 = sourceWords[crypto.randomInt(sourceWords.length)];
  }
  const num = crypto.randomInt(10, 100); // 10-99
  return `${w1}${w2}${num}`;
}

function generateUsername(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s.-]/g, '') // strip special chars
    .replace(/\s+/g, '.')          // spaces to dots
    .replace(/\.{2,}/g, '.')       // collapse dots
    .replace(/^\.+|\.+$/g, '')     // trim dots
    .slice(0, 30);                 // max 30 chars
}

// Ensure role defaults table exists
let roleDefaultsSchemaPromise: Promise<void> | null = null;
async function ensureRoleDefaultsSchema() {
  if (!roleDefaultsSchemaPromise) {
    roleDefaultsSchemaPromise = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS role_permission_defaults (
        role TEXT PRIMARY KEY,
        permissions JSONB NOT NULL
      )`);
    })().catch((error) => {
      roleDefaultsSchemaPromise = null;
      throw error;
    });
  }
  return roleDefaultsSchemaPromise;
}

async function loadRoleDefaults(): Promise<Record<string, EffectivePermissions>> {
  await ensureRoleDefaultsSchema();
  const result = await query('SELECT role, permissions FROM role_permission_defaults');
  const cache: Record<string, EffectivePermissions> = {};
  // Seed with hardcoded defaults for all known roles
  for (const [role, defaults] of Object.entries(ROLE_PERMISSION_DEFAULTS)) {
    cache[role] = clonePermissions(defaults);
  }
  // Override with DB-stored values
  for (const row of result.rows) {
    const perms = sanitizeFullPermissions(row.permissions);
    if (perms) cache[row.role] = perms;
  }
  roleDefaultsCache = cache;
  return cache;
}

// Ensure admin account columns exist
let adminSchemaInitPromise: Promise<void> | null = null;
async function ensureAdminAccountSchema() {
  if (!adminSchemaInitPromise) {
    adminSchemaInitPromise = (async () => {
      await query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS created_by TEXT');
      await query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS cadet_id UUID REFERENCES cadets(id) ON DELETE SET NULL');
      await query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS permissions JSONB');
      await query('ALTER TABLE app_users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0');
      await query('CREATE INDEX IF NOT EXISTS idx_app_users_cadet_id ON app_users (cadet_id)');
    })().catch((error) => {
      adminSchemaInitPromise = null;
      throw error;
    });
  }
  return adminSchemaInitPromise;
}

// POST /api/auth/lookup-email — resolve username to email for login
app.post('/api/auth/lookup-email', async (req: Request, res: Response) => {
  try {
    const { username } = req.body || {};
    if (!username) {
      return res.status(400).json({ error: 'Username is required' });
    }
    const usernameStr = String(username).trim().toLowerCase();

    // Try matching by email prefix (username@flightpoints.local) or exact email or name
    const result = await query(
      `SELECT email FROM app_users
       WHERE LOWER(SPLIT_PART(email, '@', 1)) = $1
          OR LOWER(email) = $1
          OR LOWER(name) = $1
       LIMIT 1`,
      [usernameStr]
    );

    // Return a normalized login email shape even when no row exists to reduce
    // account enumeration via distinct responses.
    const fallbackEmail = usernameStr.includes('@') ? usernameStr : `${usernameStr}@flightpoints.local`;
    const resolvedEmail = result.rows.length > 0 ? String(result.rows[0].email || fallbackEmail) : fallbackEmail;
    return res.json({ email: resolvedEmail });
  } catch (error) {
    console.error('Error in POST /api/auth/lookup-email:', error);
    return res.status(500).json({ error: 'Server error' });
  }
});

// Admin: list accounts for management
app.get('/api/auth/users', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    await ensureAdminAccountSchema();
    const result = await query('SELECT id, email, name, role, cadet_id, created_by, created_at, permissions FROM app_users ORDER BY name ASC');
    const users = result.rows.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      permissions: getEffectivePermissions(u.role, u.permissions),
      cadetId: u.cadet_id,
      createdBy: u.created_by,
      createdAt: u.created_at,
      // Extract username (part before @)
      username: u.email.includes('@') ? u.email.split('@')[0] : u.email,
    }));
    return res.json({ users });
  } catch (error) {
    console.error('Error in GET /api/auth/users:', error);
    return res.status(500).json({ error: 'Failed to list users' });
  }
});

// Admin: update account role
app.put('/api/auth/users/:id', requireAuth, requireAdminSafeguard, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid account ID' });
    const { role, name, username, permissions } = req.body || {};
    if (role !== undefined && (typeof role !== 'string' || !Object.hasOwn(ROLE_PERMISSION_DEFAULTS, role.toLowerCase()))) {
      return res.status(400).json({ error: 'Invalid account role' });
    }
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 150)) {
      return res.status(400).json({ error: 'Invalid account name' });
    }
    const updates: string[] = [];
    const params: any[] = [];

    if (role !== undefined) {
      params.push(String(role).toLowerCase());
      updates.push(`role = $${params.length}`);
    }
    if (name !== undefined) {
      params.push(name.trim());
      updates.push(`name = $${params.length}`);
    }
    if (username !== undefined) {
      // Validate and check for collisions
      const cleanUsername = String(username).trim().toLowerCase()
        .replace(/[^a-z0-9.\-]/g, '')
        .replace(/\.{2,}/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 30);
      if (!cleanUsername) {
        return res.status(400).json({ error: 'Invalid username' });
      }
      const newEmail = `${cleanUsername}@flightpoints.local`;
      // Check collision
      const collision = await query(
        'SELECT id FROM app_users WHERE LOWER(email) = LOWER($1) AND id != $2 LIMIT 1',
        [newEmail, req.params.id]
      );
      if (collision.rows.length > 0) {
        return res.status(409).json({ error: 'Username already taken' });
      }
      params.push(newEmail);
      updates.push(`email = $${params.length}`);
    }
    if (permissions !== undefined) {
      const cleanPermissions = sanitizePermissionOverrides(permissions);
      params.push(JSON.stringify(cleanPermissions));
      updates.push(`permissions = $${params.length}::jsonb`);
    }
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No update fields provided' });
    }

    params.push(req.params.id);
    const result = await query(
      `UPDATE app_users SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING id, email, name, role, permissions`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = result.rows[0];
    return res.json({
      user: {
        ...user,
        permissions: getEffectivePermissions(user.role, user.permissions),
        username: user.email.includes('@') ? user.email.split('@')[0] : user.email,
      },
    });
  } catch (error) {
    console.error('Error in PUT /api/auth/users/:id:', error);
    return res.status(500).json({ error: 'Failed to update user' });
  }
});

// Admin: delete account
app.delete('/api/auth/users/:id', requireAuth, requireAdminSafeguard, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    // Prevent deleting yourself
    if (req.params.id === req.user?.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    const result = await query('DELETE FROM app_users WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error in DELETE /api/auth/users/:id:', error);
    return res.status(500).json({ error: 'Failed to delete user' });
  }
});

// GET /api/role-defaults — return current effective defaults for all roles
app.get('/api/role-defaults', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    const defaults = await loadRoleDefaults();
    return res.json(defaults);
  } catch (error) {
    console.error('Error in GET /api/role-defaults:', error);
    return res.status(500).json({ error: 'Failed to load role defaults' });
  }
});

// PUT /api/role-defaults/:role — update defaults for a specific role
app.put('/api/role-defaults/:role', requireAuth, requireAdminSafeguard, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { role } = req.params;
  const validRoles = Object.keys(ROLE_PERMISSION_DEFAULTS);
  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: `Invalid role. Must be one of: ${validRoles.join(', ')}` });
  }
  try {
    const perms = sanitizeFullPermissions(req.body);
    if (!perms) {
      return res.status(400).json({ error: 'Invalid permissions payload — expected { tabs: {...}, actions: {...} }' });
    }
    await ensureRoleDefaultsSchema();
    await query(
      `INSERT INTO role_permission_defaults (role, permissions) VALUES ($1, $2)
       ON CONFLICT (role) DO UPDATE SET permissions = EXCLUDED.permissions`,
      [role, JSON.stringify(perms)]
    );
    roleDefaultsCache = null; // bust cache
    return res.json({ success: true, role, permissions: perms });
  } catch (error) {
    console.error('Error in PUT /api/role-defaults/:role:', error);
    return res.status(500).json({ error: 'Failed to update role defaults' });
  }
});

// Admin: create account for a cadet
app.post('/api/admin/create-account', requireAuth, requireAdminSafeguard, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    await ensureAdminAccountSchema();
    const { cadetId, role: requestedRole } = req.body || {};
    if (!cadetId) {
      return res.status(400).json({ error: 'cadetId is required' });
    }

    // 1. Look up cadet
    const cadetResult = await query('SELECT id, name, flight, rank FROM cadets WHERE id = $1', [cadetId]);
    if (cadetResult.rows.length === 0) {
      return res.status(404).json({ error: 'Cadet not found' });
    }
    const cadet = cadetResult.rows[0];

    // 2. Check if account already exists for this cadet
    const existingResult = await query('SELECT id, email FROM app_users WHERE cadet_id = $1 LIMIT 1', [cadetId]);
    if (existingResult.rows.length > 0) {
      const existing = existingResult.rows[0];
      const existingUsername = existing.email.includes('@') ? existing.email.split('@')[0] : existing.email;
      return res.status(409).json({
        error: 'This cadet already has an account',
        username: existingUsername,
      });
    }

    // 3. Generate username
    let baseUsername = generateUsername(cadet.name);
    if (!baseUsername) baseUsername = 'user';
    let username = baseUsername;
    let suffix = 2;

    // Check for collisions
    while (true) {
      const collision = await query(
        'SELECT id FROM app_users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [`${username}@flightpoints.local`]
      );
      if (collision.rows.length === 0) break;
      username = `${baseUsername}${suffix}`;
      suffix++;
      if (suffix > 100) {
        return res.status(500).json({ error: 'Could not generate unique username' });
      }
    }

    // 4. Generate password
    const password = generatePassword();
    const passwordHash = await bcrypt.hash(password, 10);

    // 5. Determine role
    const role = String(requestedRole || (cadet.flight === 'hq' ? 'staff' : 'cadet')).toLowerCase();

    // 6. Insert into app_users
    const userId = crypto.randomUUID();
    const email = `${username}@flightpoints.local`;
    const createdBy = req.user?.name || req.user?.email || 'admin';

    await query(
      `INSERT INTO app_users (id, email, name, role, password_hash, cadet_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, email, cadet.name, role, passwordHash, cadetId, createdBy]
    );

    return res.status(201).json({
      account: {
        id: userId,
        username,
        password,
        name: cadet.name,
        role,
        flight: cadet.flight,
      },
    });
  } catch (error) {
    console.error('Error in POST /api/admin/create-account:', error);
    return res.status(500).json({ error: 'Failed to create account' });
  }
});

// Admin: reset account password
app.post('/api/admin/reset-account-password', requireAuth, requireAdminSafeguard, async (req: AuthRequest, res: Response) => {
  if (!hasSignupAdminRole(req.user)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  try {
    const { userId } = req.body || {};
    if (!userId) {
      return res.status(400).json({ error: 'userId is required' });
    }

    const userResult = await query('SELECT id, email, name FROM app_users WHERE id = $1', [userId]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];
    const password = generatePassword();
    const passwordHash = await bcrypt.hash(password, 10);

    await query('UPDATE app_users SET password_hash = $1, session_version = session_version + 1 WHERE id = $2', [passwordHash, userId]);

    const username = user.email.includes('@') ? user.email.split('@')[0] : user.email;
    return res.json({ username, password, name: user.name });
  } catch (error) {
    console.error('Error in POST /api/admin/reset-account-password:', error);
    return res.status(500).json({ error: 'Failed to reset password' });
  }
});

type DataType = 'cadets' | 'points' | 'attendance' | 'attendanceBulks' | 'rewards';

const typeConfig: Record<DataType, { table: string; columns: Record<string, string>; orderBy?: string; hasUpdatedAt?: boolean }> = {
  cadets: {
    table: 'cadets',
    columns: {
      name: 'name',
      flight: 'flight',
      rank: 'rank',
      isNco: 'is_nco',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    orderBy: 'name ASC',
    hasUpdatedAt: true,
  },
  points: {
    table: 'points',
    columns: {
      cadetName: 'cadet_name',
      date: 'date',
      flight: 'flight',
      reason: 'reason',
      points: 'points',
      type: 'type',
      givenBy: 'given_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    orderBy: 'date DESC NULLS LAST',
    hasUpdatedAt: true,
  },
  attendance: {
    table: 'attendance',
    columns: {
      cadetName: 'cadet_name',
      date: 'date',
      flight: 'flight',
      status: 'status',
      submittedBy: 'submitted_by',
      bulkId: 'bulk_id',
      createdAt: 'created_at',
    },
    orderBy: 'date DESC NULLS LAST',
  },
  attendanceBulks: {
    table: 'attendance_bulks',
    columns: {
      date: 'date',
      flightFilter: 'flight_filter',
      totalRecords: 'total_records',
      totalPresent: 'total_present',
      submittedBy: 'submitted_by',
      createdAt: 'created_at',
    },
    orderBy: 'created_at DESC NULLS LAST',
  },
  rewards: {
    table: 'rewards',
    columns: {
      title: 'title',
      howToWin: 'how_to_win',
      prize: 'prize',
      endsAt: 'ends_at',
      winnerName: 'winner_name',
      status: 'status',
      createdBy: 'created_by',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    orderBy: 'created_at DESC NULLS LAST',
    hasUpdatedAt: true,
  },
};

const typeAliases: Record<string, DataType> = {
  cadets: 'cadets',
  points: 'points',
  attendance: 'attendance',
  attendancebulks: 'attendanceBulks',
  attendance_bulks: 'attendanceBulks',
  rewards: 'rewards',
};

function normalizeType(type: string): DataType | null {
  const key = type.toLowerCase();
  return Object.hasOwn(typeAliases, key) ? typeAliases[key] : null;
}

function mapToDb(type: DataType, body: Record<string, any>) {
  const { columns } = typeConfig[type];
  const mapped: Record<string, any> = {};

  for (const [clientKey, dbKey] of Object.entries(columns)) {
    if (body[clientKey] !== undefined) mapped[dbKey] = body[clientKey];
    if (body[dbKey] !== undefined) mapped[dbKey] = body[dbKey];
  }

  return mapped;
}

function mapToClient(type: DataType, row: Record<string, any>) {
  const { columns } = typeConfig[type];
  const reverse: Record<string, string> = {};

  for (const [clientKey, dbKey] of Object.entries(columns)) {
    reverse[dbKey] = clientKey;
  }

  const mapped: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    mapped[reverse[key] || key] = type === 'points' && key === 'points' && value != null ? Number(value) : value;
  }
  return mapped;
}

function mapRowsToClient(type: DataType, rows: Record<string, any>[]) {
  return rows.map(row => mapToClient(type, row));
}

// ========== ADMIN SAFEGUARD ENDPOINTS ==========

const ADMIN_TOTP_SECRET = String(process.env.ADMIN_TOTP_SECRET || '').trim();
const ADMIN_SAFEGUARD_TTL_SECONDS = 10 * 60;
const ADMIN_BACKUP_CODE_MIN_LENGTH = 24;
const ADMIN_BACKUP_CODE_PATH = path.join(projectRoot, 'data', 'admin-backup-code.txt');

function generateBackupCode() {
  return crypto.randomBytes(48).toString('base64url');
}

function normalizeBackupCode(value: string) {
  return String(value || '').trim();
}

function loadOrCreateAdminBackupCode() {
  const envCode = normalizeBackupCode(String(process.env.ADMIN_BACKUP_CODE || ''));
  if (envCode) {
    if (envCode.length < ADMIN_BACKUP_CODE_MIN_LENGTH) {
      console.error(`[startup] FATAL: ADMIN_BACKUP_CODE must be at least ${ADMIN_BACKUP_CODE_MIN_LENGTH} characters.`);
      process.exit(1);
    }
    return envCode;
  }

  try {
    if (fs.existsSync(ADMIN_BACKUP_CODE_PATH)) {
      const fileCode = normalizeBackupCode(fs.readFileSync(ADMIN_BACKUP_CODE_PATH, 'utf8'));
      if (fileCode.length >= ADMIN_BACKUP_CODE_MIN_LENGTH) {
        return fileCode;
      }
    }

    const generated = generateBackupCode();
    fs.mkdirSync(path.dirname(ADMIN_BACKUP_CODE_PATH), { recursive: true });
    fs.writeFileSync(ADMIN_BACKUP_CODE_PATH, generated, { encoding: 'utf8', mode: 0o600 });
    console.warn(`[startup] Generated admin backup code at ${ADMIN_BACKUP_CODE_PATH}. Move it to ADMIN_BACKUP_CODE in .env.local for long-term management.`);
    return generated;
  } catch (error) {
    console.error('[startup] Failed to load or create admin backup code:', error);
    return '';
  }
}

function codesMatchConstantTime(submitted: string, expected: string) {
  const submittedBuffer = Buffer.from(submitted, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  if (submittedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(submittedBuffer, expectedBuffer);
}

const ADMIN_BACKUP_CODE = loadOrCreateAdminBackupCode();

function base32Decode(secret: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;

  for (const char of secret.toUpperCase().replace(/=/g, '')) {
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }

  return Buffer.from(bytes);
}

function generateTotpCodes(secret: string) {
  if (!secret) return [] as string[];
  const key = base32Decode(secret);
  const currentCounter = Math.floor(Date.now() / 1000 / 30);
  const codes: string[] = [];

  for (let offset = -1; offset <= 1; offset++) {
    let counter = currentCounter + offset;
    const buffer = Buffer.alloc(8);
    for (let index = 7; index >= 0; index--) {
      buffer[index] = counter & 0xff;
      counter >>>= 8;
    }
    const hmac = crypto.createHmac('sha1', key).update(buffer).digest();
    const truncationOffset = hmac[hmac.length - 1] & 0x0f;
    const code = (((hmac[truncationOffset] & 0x7f) << 24)
      | ((hmac[truncationOffset + 1] & 0xff) << 16)
      | ((hmac[truncationOffset + 2] & 0xff) << 8)
      | (hmac[truncationOffset + 3] & 0xff)) % 1000000;
    codes.push(code.toString().padStart(6, '0'));
  }

  return codes;
}

function createAdminSafeguardToken(user: UserJwtPayload, method: 'totp' | 'backup') {
  return jwt.sign(
    {
      purpose: 'admin-safeguard',
      sub: user.id,
      role: user.role,
      method,
    },
    JWT_SECRET,
    { expiresIn: ADMIN_SAFEGUARD_TTL_SECONDS },
  );
}

function requireAdminSafeguard(req: AuthRequest, res: Response, next: NextFunction) {
  const safeguardToken = String(req.header('X-Admin-Safeguard') || '').trim();
  if (!safeguardToken) {
    return res.status(403).json({ error: 'Admin safeguard verification required for this action' });
  }

  try {
    const payload = jwt.verify(safeguardToken, JWT_SECRET) as jwt.JwtPayload;
    if (payload?.purpose !== 'admin-safeguard' || payload?.sub !== req.user?.id) {
      return res.status(403).json({ error: 'Invalid admin safeguard token' });
    }
    return next();
  } catch {
    return res.status(403).json({ error: 'Admin safeguard token expired or invalid' });
  }
}

// GET /api/admin/pin-status - Get current user's admin safeguard status
app.get('/api/admin/pin-status', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ error: 'User ID not found' });
    }

    if (!hasAdminPinRole(req.user)) {
      return res.status(403).json({ error: 'Only Flight Point Leads can use admin safeguard actions' });
    }

    res.json({
      is_default: false,
      last_changed: null,
      has_pin: false,
      has_backup_code: ADMIN_BACKUP_CODE.length >= ADMIN_BACKUP_CODE_MIN_LENGTH,
      backup_code_min_length: ADMIN_BACKUP_CODE_MIN_LENGTH,
      totp_enabled: !!ADMIN_TOTP_SECRET,
      totp_required: true,
      safeguard_ttl_seconds: ADMIN_SAFEGUARD_TTL_SECONDS,
    });
  } catch (error) {
    console.error('Error in GET /api/admin/pin-status:', error);
    res.status(500).json({ error: 'Failed to fetch safeguard status' });
  }
});

// POST /api/admin/verify-pin - Verify an authenticator or backup code (rate-limited)
app.post('/api/admin/verify-pin', pinLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!hasAdminPinRole(req.user)) {
      return res.status(403).json({ error: 'Only Flight Point Leads can verify admin safeguard codes' });
    }

    const { pin, code, totp } = req.body || {};
    const rawCode = String(code || totp || pin || '').trim();
    if (!rawCode) {
      return res.status(400).json({ error: 'Authenticator code or backup code is required' });
    }

    if (!ADMIN_TOTP_SECRET) {
      return res.status(500).json({ error: 'Authenticator secret is not configured. Set ADMIN_TOTP_SECRET in .env.local.' });
    }

    if (!ADMIN_BACKUP_CODE || ADMIN_BACKUP_CODE.length < ADMIN_BACKUP_CODE_MIN_LENGTH) {
      return res.status(500).json({ error: 'Backup code is not configured correctly. Set ADMIN_BACKUP_CODE in .env.local.' });
    }

    const totpValid = /^\d{6}$/.test(rawCode) && generateTotpCodes(ADMIN_TOTP_SECRET).includes(rawCode);
    const backupValid = rawCode.length >= ADMIN_BACKUP_CODE_MIN_LENGTH
      ? codesMatchConstantTime(rawCode, ADMIN_BACKUP_CODE)
      : false;

    if (!backupValid && !totpValid) {
      return res.status(403).json({ error: 'Incorrect authenticator or backup code' });
    }

    const method: 'totp' | 'backup' = totpValid ? 'totp' : 'backup';
    res.json({
      success: true,
      method,
      safeguardToken: createAdminSafeguardToken(req.user!, method),
      expiresInSeconds: ADMIN_SAFEGUARD_TTL_SECONDS,
      totpEnabled: true,
    });
  } catch (error) {
    console.error('Error in POST /api/admin/verify-pin:', error);
    res.status(500).json({ error: 'Failed to verify safeguard code' });
  }
});

// POST /api/admin/dual-totp-step1 - First step of dual-TOTP verification
app.post('/api/admin/dual-totp-step1', pinLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!hasAdminPinRole(req.user)) {
      return res.status(403).json({ error: 'Only Flight Point Leads can perform this action' });
    }
    if (!ADMIN_TOTP_SECRET) {
      return res.status(500).json({ error: 'Authenticator secret is not configured. Set ADMIN_TOTP_SECRET in .env.local.' });
    }

    const { code } = req.body || {};
    const rawCode = String(code || '').trim();
    if (!/^\d{6}$/.test(rawCode)) {
      return res.status(400).json({ error: 'A 6-digit authenticator code is required' });
    }

    const validCodes = generateTotpCodes(ADMIN_TOTP_SECRET);
    if (!validCodes.includes(rawCode)) {
      return res.status(401).json({ error: 'Incorrect authenticator code' });
    }

    // Create a short-lived challenge token containing a hash of the first code
    const codeHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    const challengeToken = jwt.sign(
      { purpose: 'dual-totp-challenge', sub: req.user!.id, codeHash },
      JWT_SECRET,
      { expiresIn: 120 }, // 2 minutes to enter the second code
    );

    res.json({ success: true, challengeToken });
  } catch (error) {
    console.error('Error in POST /api/admin/dual-totp-step1:', error);
    res.status(500).json({ error: 'Failed to verify first code' });
  }
});

// POST /api/admin/dual-totp-step2 - Second step: verify a different TOTP code
app.post('/api/admin/dual-totp-step2', pinLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!hasAdminPinRole(req.user)) {
      return res.status(403).json({ error: 'Only Flight Point Leads can perform this action' });
    }
    if (!ADMIN_TOTP_SECRET) {
      return res.status(500).json({ error: 'Authenticator secret is not configured.' });
    }

    const { code, challengeToken } = req.body || {};
    const rawCode = String(code || '').trim();
    if (!/^\d{6}$/.test(rawCode)) {
      return res.status(400).json({ error: 'A 6-digit authenticator code is required' });
    }
    if (!challengeToken) {
      return res.status(400).json({ error: 'Challenge token from step 1 is required' });
    }

    // Verify the challenge token
    let challenge: jwt.JwtPayload;
    try {
      challenge = jwt.verify(String(challengeToken), JWT_SECRET) as jwt.JwtPayload;
    } catch {
      return res.status(403).json({ error: 'Challenge expired or invalid. Please restart from step 1.' });
    }

    if (challenge?.purpose !== 'dual-totp-challenge' || challenge?.sub !== req.user!.id) {
      return res.status(403).json({ error: 'Invalid challenge token' });
    }

    // Verify the second code is a valid TOTP code
    const validCodes = generateTotpCodes(ADMIN_TOTP_SECRET);
    if (!validCodes.includes(rawCode)) {
      return res.status(401).json({ error: 'Incorrect authenticator code' });
    }

    // Ensure the second code is different from the first
    const secondCodeHash = crypto.createHash('sha256').update(rawCode).digest('hex');
    if (secondCodeHash === challenge.codeHash) {
      return res.status(400).json({ error: 'Second code must be different from the first. Wait for your authenticator to show a new code.' });
    }

    // Both codes verified and different — issue safeguard token
    res.json({
      success: true,
      method: 'dual-totp',
      safeguardToken: createAdminSafeguardToken(req.user!, 'totp'),
      expiresInSeconds: ADMIN_SAFEGUARD_TTL_SECONDS,
    });
  } catch (error) {
    console.error('Error in POST /api/admin/dual-totp-step2:', error);
    res.status(500).json({ error: 'Failed to verify second code' });
  }
});

// POST /api/admin/change-pin - Deprecated legacy endpoint
app.post('/api/admin/change-pin', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!hasAdminPinRole(req.user)) {
      return res.status(403).json({ error: 'Only Flight Point Leads can use admin safeguard settings' });
    }

    res.status(400).json({
      error: 'Admin PIN is retired. Use ADMIN_TOTP_SECRET and ADMIN_BACKUP_CODE in .env.local.',
    });
  } catch (error) {
    console.error('Error in POST /api/admin/change-pin:', error);
    res.status(500).json({ error: 'Failed to update safeguard settings' });
  }
});

// POST /api/admin/reset-pin - Deprecated legacy endpoint
app.post('/api/admin/reset-pin', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    res.status(400).json({
      error: 'Admin PIN is retired. Use ADMIN_TOTP_SECRET and ADMIN_BACKUP_CODE in .env.local.',
    });
  } catch (error) {
    console.error('Error in POST /api/admin/reset-pin:', error);
    res.status(500).json({ error: 'Failed to reset safeguard settings' });
  }
});

// ========== TICKETS ENDPOINTS ==========

// GET /api/tickets/count - Get count of open tickets (those needing action)
app.get('/api/tickets/count', requireAuth, requireAnyTab('tickets'), async (req: Request, res: Response) => {
  try {
    await ensureTicketsSchema();
    const result = await query(`SELECT COUNT(*)::int AS count FROM tickets WHERE status = 'open'`).catch(() => ({ rows: [{ count: 0 }] }));
    res.json({ count: Number(result.rows[0]?.count || 0) });
  } catch (error) {
    console.error('Error in GET /api/tickets/count:', error);
    res.json({ count: 0 });
  }
});

// GET /api/integrity-check/count - Get count of integrity issues (failures and warnings)
app.get('/api/integrity-check/count', requireAuth, requireAnyTab('integrity'), async (req: Request, res: Response) => {
  try {
    await ensureRewardsSchema();
    const checks: Array<{ name: string; category: string; status: string; message: string; details?: string }> = [];
    const add = (category: string, name: string, status: 'pass' | 'warning' | 'fail', message: string, details?: string) => {
      checks.push({ category, name, status, message, ...(details ? { details } : {}) });
    };

    // Run all integrity checks (abbreviated version, focusing on count)
    const [
      invalidPointsCadets,
      invalidAttendanceCadets,
      invalidRewardWinners,
      invalidUserCadetLinks,
      duplicateUserEmails,
    ] = await Promise.all([
      query(`SELECT COUNT(*)::int AS count FROM points p LEFT JOIN cadets c ON LOWER(c.name) = LOWER(p.cadet_name) WHERE c.id IS NULL`),
      query(`SELECT COUNT(*)::int AS count FROM attendance a LEFT JOIN cadets c ON LOWER(c.name) = LOWER(a.cadet_name) WHERE c.id IS NULL`),
      query(`SELECT COUNT(*)::int AS count FROM rewards r WHERE r.winner_name IS NOT NULL AND r.winner_name != '' AND NOT EXISTS (SELECT 1 FROM cadets c WHERE LOWER(c.name) = LOWER(r.winner_name))`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM app_users u WHERE u.cadet_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cadets c WHERE c.id = u.cadet_id)`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM app_users GROUP BY email HAVING COUNT(*) > 1`).catch(() => ({ rows: [] })),
    ]);

    // Add checks
    if (invalidPointsCadets.rows[0]?.count > 0) add('Referential Integrity', 'Points → Cadets', 'fail', `${invalidPointsCadets.rows[0].count} point(s) reference non-existent cadets`);
    if (invalidAttendanceCadets.rows[0]?.count > 0) add('Referential Integrity', 'Attendance → Cadets', 'fail', `${invalidAttendanceCadets.rows[0].count} attendance record(s) reference non-existent cadets`);
    if (invalidRewardWinners.rows[0]?.count > 0) add('Referential Integrity', 'Reward Winners → Cadets', 'warning', `${invalidRewardWinners.rows[0].count} reward(s) have invalid winners`);
    if (invalidUserCadetLinks.rows[0]?.count > 0) add('Referential Integrity', 'User Accounts → Cadets', 'fail', `${invalidUserCadetLinks.rows[0].count} user(s) linked to non-existent cadets`);
    if (duplicateUserEmails.rows.length > 0) add('Accounts', 'Duplicate User Emails', 'fail', `${duplicateUserEmails.rows.length} duplicate email(s) found`);

    // Check deploy status for failures
    try {
      const deployStatusPath = path.join(projectRoot, 'data', 'deploy-status.json');
      if (fs.existsSync(deployStatusPath)) {
        const deployData = JSON.parse(fs.readFileSync(deployStatusPath, 'utf-8'));
        if (deployData.status === 'failed') {
          add('Deployment', 'Last Deploy Failed', 'fail', deployData.message || 'Auto-deploy failed', deployData.error || undefined);
        }
      }
    } catch (e) {
      // Ignore deploy status read errors
    }

    // Count failures and warnings
    const failCount = checks.filter(c => c.status === 'fail').length;
    const warningCount = checks.filter(c => c.status === 'warning').length;
    const totalCount = failCount + warningCount;

    res.json({ count: totalCount, failures: failCount, warnings: warningCount });
  } catch (error) {
    console.error('Error in GET /api/integrity-check/count:', error);
    res.json({ count: 0, failures: 0, warnings: 0 });
  }
});

// GET /api/rewards/potential-list - SNCO only: return all potential reward ideas
app.get('/api/rewards/potential-list', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.role !== 'snco') return res.status(403).json({ error: 'Forbidden' });
    await ensureRewardsSchema();
    const result = await query('SELECT id, text, created_at FROM potential_rewards ORDER BY created_at ASC');
    res.json(result.rows);
  } catch (error) {
    console.error('Error in GET /api/rewards/potential-list:', error);
    res.status(500).json({ error: 'Failed to fetch potential rewards' });
  }
});

// POST /api/rewards/potential-list - SNCO only: add a new idea
app.post('/api/rewards/potential-list', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.role !== 'snco') return res.status(403).json({ error: 'Forbidden' });
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'text is required' });
    await ensureRewardsSchema();
    const result = await query(
      'INSERT INTO potential_rewards (text, created_by) VALUES ($1, $2) RETURNING id, text, created_at',
      [text, req.user.email]
    );
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error in POST /api/rewards/potential-list:', error);
    res.status(500).json({ error: 'Failed to add potential reward' });
  }
});

// DELETE /api/rewards/potential-list/:id - SNCO only: remove an idea
app.delete('/api/rewards/potential-list/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (req.user?.role !== 'snco') return res.status(403).json({ error: 'Forbidden' });
    await ensureRewardsSchema();
    await query('DELETE FROM potential_rewards WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Error in DELETE /api/rewards/potential-list/:id:', error);
    res.status(500).json({ error: 'Failed to delete potential reward' });
  }
});

// GET /api/rewards/active-count - Get count of active (unclaimed) rewards
app.get('/api/rewards/active-count', requireAuth, requireAnyTab('rewards'), async (req: Request, res: Response) => {
  try {
    await ensureRewardsSchema();
    await ensureRewardsSchema();
    const now = new Date().toISOString();
    const result = await query(
      `SELECT COUNT(*)::int AS count FROM rewards WHERE (status IS NULL OR status = 'active') AND ends_at > $1`,
      [now]
    ).catch(() => ({ rows: [{ count: 0 }] }));
    res.json({ count: Number(result.rows[0]?.count || 0) });
  } catch (error) {
    console.error('Error in GET /api/rewards/active-count:', error);
    res.json({ count: 0 });
  }
});

// GET /api/points/recent-count - Get count of recently added points (last 24 hours)
app.get('/api/points/recent-count', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || !hasActionPermission(user, 'givePoints')) {
      return res.json({ count: 0 });
    }
    
    // Get non-attendance points added in the last 24 hours that weren't added by the current user
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const currentUserName = String(user.name || '').trim();
    const currentUserEmail = String(user.email || '').trim();
    const result = await query(
      `SELECT COUNT(*)::int AS count
       FROM points
       WHERE created_at > $1
         AND (type IS NULL OR LOWER(type) <> 'attendance')
         AND COALESCE(LOWER(TRIM(given_by)), '') NOT IN (LOWER($2), LOWER($3))`,
      [oneDayAgo, currentUserName, currentUserEmail]
    ).catch(() => ({ rows: [{ count: 0 }] }));
    res.json({ count: Number(result.rows[0]?.count || 0) });
  } catch (error) {
    console.error('Error in GET /api/points/recent-count:', error);
    res.json({ count: 0 });
  }
});

// Test route
app.get('/api/test', (req, res) => {
  res.json({ message: 'Server is working!' });
});

// ========== HEALTH CHECK ENDPOINT ==========
// Checks: server is up, database is reachable, disk has space
app.get('/api/health', async (req, res) => {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};

  try {
    const dbResult = await query('SELECT 1 AS alive');
    checks.db = { ok: dbResult.rows.length > 0, detail: 'PostgreSQL reachable' };
  } catch (err: any) {
    checks.db = { ok: false, detail: 'Database unreachable' };
  }

  try {
    const testFile = path.join(DATA_DIR, '.health-check-' + crypto.randomUUID());
    fs.writeFileSync(testFile, 'ok');
    fs.unlinkSync(testFile);
    checks.disk = { ok: true, detail: 'Data directory writable' };
  } catch (err: any) {
    checks.disk = { ok: false, detail: 'Data directory is not writable' };
  }

  checks.uptime = { ok: true, detail: `${Math.floor(process.uptime())}s` };

  const memUsage = process.memoryUsage();
  const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
  const heapTotalMB = Math.round(memUsage.heapTotal / 1024 / 1024);
  checks.memory = { ok: heapUsedMB < 512, detail: `${heapUsedMB}MB / ${heapTotalMB}MB heap` };

  const allOk = Object.values(checks).every((check) => check.ok);
  res.status(allOk ? 200 : 503).json({ status: allOk ? 'healthy' : 'unhealthy', checks });
});

// ========== REVISION HISTORY ==========
// Auto-create revision_history table on startup
let revisionSchemaReady: Promise<void> | null = null;
async function ensureRevisionHistorySchema() {
  if (!revisionSchemaReady) {
    revisionSchemaReady = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS revision_history (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          record_type VARCHAR NOT NULL,
          record_id UUID NOT NULL,
          action VARCHAR NOT NULL,
          changed_by VARCHAR NOT NULL,
          changed_by_role VARCHAR,
          changed_at TIMESTAMP DEFAULT NOW(),
          changed_fields JSONB,
          change_summary TEXT,
          before_data JSONB,
          after_data JSONB
        )
      `);
      await query('ALTER TABLE revision_history ADD COLUMN IF NOT EXISTS changed_by_role VARCHAR');
      await query('ALTER TABLE revision_history ADD COLUMN IF NOT EXISTS changed_fields JSONB');
      await query('ALTER TABLE revision_history ADD COLUMN IF NOT EXISTS change_summary TEXT');
      await query('CREATE INDEX IF NOT EXISTS idx_revision_history_record ON revision_history (record_type, record_id)');
      await query('CREATE INDEX IF NOT EXISTS idx_revision_history_changed_at ON revision_history (changed_at DESC)');

      const existingRows = await query(
        `SELECT id, action, before_data, after_data, changed_by_role, changed_fields, change_summary
         FROM revision_history
         WHERE changed_by_role IS NULL OR changed_fields IS NULL OR change_summary IS NULL`
      );

      for (const row of existingRows.rows) {
        const details = buildRevisionDetails(row.action, row.before_data, row.after_data);
        await query(
          `UPDATE revision_history
           SET changed_by_role = COALESCE(changed_by_role, $2),
               changed_fields = COALESCE(changed_fields, $3::jsonb),
               change_summary = COALESCE(change_summary, $4)
           WHERE id = $1`,
          [
            row.id,
            'unknown',
            JSON.stringify(details.changedFields),
            details.summary,
          ]
        );
      }
    })().catch(err => { revisionSchemaReady = null; throw err; });
  }
  return revisionSchemaReady;
}

function normalizeRevisionValue(value: any): string {
  if (value === null) return 'null';
  if (value === undefined) return 'empty';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function buildRevisionDetails(
  action: 'create' | 'update' | 'delete',
  beforeData: Record<string, any> | null,
  afterData: Record<string, any> | null,
): { changedFields: string[]; summary: string } {
  const beforeObject = beforeData && typeof beforeData === 'object' ? beforeData : {};
  const afterObject = afterData && typeof afterData === 'object' ? afterData : {};
  const keys = Array.from(new Set([...Object.keys(beforeObject), ...Object.keys(afterObject)])).sort();
  const changedFields = keys.filter((key) => {
    const beforeValue = beforeObject[key];
    const afterValue = afterObject[key];
    return JSON.stringify(beforeValue) !== JSON.stringify(afterValue);
  });

  if (action === 'create') {
    const listed = changedFields.slice(0, 5).join(', ');
    const extra = changedFields.length > 5 ? ` +${changedFields.length - 5} more` : '';
    return {
      changedFields,
      summary: changedFields.length > 0 ? `Created record with fields: ${listed}${extra}` : 'Created record',
    };
  }

  if (action === 'delete') {
    const listed = changedFields.slice(0, 5).join(', ');
    const extra = changedFields.length > 5 ? ` +${changedFields.length - 5} more` : '';
    return {
      changedFields,
      summary: changedFields.length > 0 ? `Deleted record. Previous fields: ${listed}${extra}` : 'Deleted record',
    };
  }

  const fieldSummaries = changedFields.slice(0, 3).map((key) => {
    const beforeValue = normalizeRevisionValue(beforeObject[key]);
    const afterValue = normalizeRevisionValue(afterObject[key]);
    return `${key}: ${beforeValue} -> ${afterValue}`;
  });
  const extra = changedFields.length > 3 ? ` +${changedFields.length - 3} more field(s)` : '';

  return {
    changedFields,
    summary: fieldSummaries.length > 0 ? `${fieldSummaries.join('; ')}${extra}` : 'Updated record with no detected field differences',
  };
}

async function recordRevision(
  recordType: string,
  recordId: string,
  action: 'create' | 'update' | 'delete',
  changedBy: string,
  changedByRole: string,
  beforeData: any | null,
  afterData: any | null,
): Promise<void> {
  try {
    await ensureRevisionHistorySchema();
    const details = buildRevisionDetails(action, beforeData, afterData);
    await query(
      `INSERT INTO revision_history (id, record_type, record_id, action, changed_by, changed_by_role, changed_fields, change_summary, before_data, after_data)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      [
        crypto.randomUUID(),
        recordType,
        recordId,
        action,
        changedBy,
        changedByRole,
        JSON.stringify(details.changedFields),
        details.summary,
        beforeData ? JSON.stringify(beforeData) : null,
        afterData ? JSON.stringify(afterData) : null,
      ]
    );
  } catch (err) {
    console.error('[RevisionHistory] Failed to record revision:', err);
  }
}

// GET /api/revision-history/:type/:id — get revision history for a record (admin only)
app.get('/api/revision-history/:type/:id', requireAuth, requireRole(['snco', 'admin']), async (req, res) => {
  try {
    await ensureRevisionHistorySchema();
    const result = await query(
      `SELECT * FROM revision_history WHERE record_type = $1 AND record_id = $2 ORDER BY changed_at DESC LIMIT 50`,
      [req.params.type, req.params.id]
    );
    res.json(result.rows.map(r => ({
      id: r.id,
      recordType: r.record_type,
      recordId: r.record_id,
      action: r.action,
      changedBy: r.changed_by,
      changedByRole: r.changed_by_role,
      changedAt: r.changed_at,
      changedFields: r.changed_fields,
      changeSummary: r.change_summary,
      beforeData: r.before_data,
      afterData: r.after_data,
    })));
  } catch (error) {
    console.error('Error in GET /api/revision-history:', error);
    res.status(500).json({ error: 'Failed to fetch revision history' });
  }
});
// CRUD Endpoints — all data reads now require authentication
app.get('/api/data/:type', requireAuth, async (req: AuthRequest, res) => {
  try {
    const normalized = normalizeType(req.params.type);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported data type' });
    }

    // Ensure rewards schema columns exist before reading
    if (normalized === 'rewards') {
      await ensureRewardsSchema();
    }

    if (normalized === 'points' && !hasTabPermission(req.user, 'points') && !hasTabPermission(req.user, 'reports')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (normalized === 'cadets' && !canReadRoster(req.user)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (normalized === 'attendanceBulks' && !canReadAllAttendance(req.user)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { table, orderBy } = typeConfig[normalized];

    // Cadets can only see their own attendance records
    if (normalized === 'attendance' && !canReadAllAttendance(req.user)) {
      const sql = `SELECT * FROM ${table} WHERE LOWER(cadet_name) = LOWER($1)${orderBy ? ` ORDER BY ${orderBy}` : ''}`;
      const result = await query(sql, [req.user?.cadetName || req.user?.name]);
      return res.json(mapRowsToClient(normalized, result.rows));
    }

    const sql = orderBy ? `SELECT * FROM ${table} ORDER BY ${orderBy}` : `SELECT * FROM ${table}`;
    const result = await query(sql);
    res.json(mapRowsToClient(normalized, result.rows));
  } catch (error) {
    console.error('Error in GET /api/data/:type:', error);
    res.status(500).json({ error: 'Failed to fetch data' });
  }
});
app.get('/api/data/:type/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const normalized = normalizeType(req.params.type);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported data type' });
    }

    if (normalized === 'points' && !hasTabPermission(req.user, 'points') && !hasTabPermission(req.user, 'reports')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (normalized === 'cadets' && !canReadRoster(req.user)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (normalized === 'attendanceBulks' && !canReadAllAttendance(req.user)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { table } = typeConfig[normalized];
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record ID' });
    const ownAttendance = normalized === 'attendance' && !canReadAllAttendance(req.user);
    const result = await query(
      `SELECT * FROM ${table} WHERE id = $1${ownAttendance ? ' AND LOWER(cadet_name) = LOWER($2)' : ''}`,
      ownAttendance ? [req.params.id, req.user?.cadetName || req.user?.name] : [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    res.json(mapToClient(normalized, result.rows[0]));
  } catch (error) {
    console.error('Error in GET /api/data/:type/:id:', error);
    res.status(500).json({ error: 'Failed to fetch item' });
  }
});
app.post('/api/data/:type', requireAuth, (req, res, next) => normalizeType(req.params.type) === 'points' ? pointsLimiter(req, res, next) : next(), async (req: AuthRequest, res) => {
  try {
    const normalized = normalizeType(req.params.type);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported data type' });
    }

    if (normalized === 'attendance' || normalized === 'attendanceBulks') {
      return res.status(405).json({ error: 'Create attendance using the register endpoint' });
    }
    if (normalized === 'points') return awardPoints(req, res);
    if (!hasActionPermission(req.user, 'manageCadets')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (normalized === 'rewards') await ensureRewardsSchema();

    const { table } = typeConfig[normalized];
    const data = mapToDb(normalized, req.body || {});
    data.id = data.id || crypto.randomUUID();

    const columns = Object.keys(data);
    if (columns.length === 0) {
      return res.status(400).json({ error: 'No valid fields provided' });
    }

    const values = columns.map((_, idx) => `$${idx + 1}`);
    const result = await query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')}) RETURNING *`,
      columns.map(col => data[col])
    );

    res.status(201).json(mapToClient(normalized, result.rows[0]));
  } catch (error) {
    console.error('Error in POST /api/data/:type:', error);
    res.status(500).json({ error: 'Failed to create data' });
  }
});
app.put('/api/data/:type/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const normalized = normalizeType(req.params.type);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported data type' });
    }

    if (normalized === 'attendance' || normalized === 'attendanceBulks') {
      return res.status(405).json({ error: 'Edit attendance using the register endpoint' });
    }
    if (normalized === 'points') {
      if (!hasActionPermission(req.user, 'editPoints')) {
        return res.status(403).json({ error: 'You do not have permission to edit points' });
      }
    } else if (!hasActionPermission(req.user, 'manageCadets')) {
      return res.status(403).json({ error: 'You do not have permission to edit this record type' });
    }

    // Ensure rewards schema columns exist before updating
    if (normalized === 'rewards') {
      await ensureRewardsSchema();
    }

    const { table, hasUpdatedAt } = typeConfig[normalized];
    const data = mapToDb(normalized, req.body || {});

    if (hasUpdatedAt && data.updated_at === undefined) {
      data.updated_at = new Date().toISOString();
    }

    const columns = Object.keys(data);
    if (columns.length === 0) {
      return res.status(400).json({ error: 'No valid fields provided' });
    }

    // Capture before state for revision history
    const beforeResult = await query(`SELECT * FROM ${table} WHERE id = $1`, [req.params.id]);
    const beforeData = beforeResult.rows[0];
    if (!beforeData) return res.status(404).json({ error: 'Item not found' });

    if (normalized === 'points') {
      if (data.type !== undefined && !['general', 'good', 'bad', beforeData.type].includes(data.type)) {
        return res.status(400).json({ error: 'Invalid point category' });
      }
      if (['attendance', 'ticket'].includes(beforeData.type) && data.type !== undefined && data.type !== beforeData.type) {
        return res.status(400).json({ error: 'Automatic point records must keep their original category' });
      }
      if (data.points !== undefined) {
        if (typeof data.points !== 'number' || !Number.isFinite(data.points) || !Number.isInteger(data.points * 2)) {
          return res.status(400).json({ error: 'Enter a valid value in increments of 0.5' });
        }
        await ensureDecimalPoints();
      }
    }

    const updates = columns.map((col, idx) => `${col} = $${idx + 1}`);
    const params = columns.map(col => data[col]);
    params.push(req.params.id);

    const result = await query(
      `UPDATE ${table} SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    // Record revision history for tracked types
    if (['points', 'attendance', 'cadets', 'rewards'].includes(normalized)) {
      await recordRevision(normalized, req.params.id, 'update', req.user?.name || 'unknown', req.user?.role || 'unknown', beforeData, result.rows[0]);
    }

    res.json(mapToClient(normalized, result.rows[0]));
  } catch (error) {
    console.error('Error in PUT /api/data/:type/:id:', error);
    res.status(500).json({ error: 'Failed to update data' });
  }
});
app.delete('/api/data/:type/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const normalized = normalizeType(req.params.type);
    if (!normalized) {
      return res.status(400).json({ error: 'Unsupported data type' });
    }

    if (normalized === 'attendance' || normalized === 'attendanceBulks') {
      return res.status(405).json({ error: 'Manage attendance using the register endpoints' });
    }

    if (normalized === 'points') {
      if (!hasActionPermission(req.user, 'deletePoints')) {
        return res.status(403).json({ error: 'You do not have permission to delete points' });
      }
    } else if (!hasActionPermission(req.user, 'manageCadets')) {
      return res.status(403).json({ error: 'You do not have permission to delete this record type' });
    }

    const { table } = typeConfig[normalized];

    // Capture before state for revision history
    const beforeResult = await query(`SELECT * FROM ${table} WHERE id = $1`, [req.params.id]);
    const beforeData = beforeResult.rows.length > 0 ? beforeResult.rows[0] : null;

    const result = await query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [req.params.id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }

    // Record revision history for tracked types
    if (['points', 'attendance', 'cadets', 'rewards'].includes(normalized)) {
      await recordRevision(normalized, req.params.id, 'delete', req.user?.name || 'unknown', req.user?.role || 'unknown', beforeData, null);
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Error in DELETE /api/data/:type/:id:', error);
    res.status(500).json({ error: 'Failed to delete data' });
  }
});

// ========== DEDICATED POINTS ENDPOINT (allows pointgiver/staff/snco) ==========
let pointsSchemaPromise: Promise<void> | undefined;
function ensureDecimalPoints() {
  pointsSchemaPromise ??= inTransaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(4051, 2)');
    const column = await db.query(
      "SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'points' AND column_name = 'points'"
    );
    if (['smallint', 'integer', 'bigint'].includes(column.rows[0]?.data_type)) {
      await db.query('ALTER TABLE points ALTER COLUMN points TYPE NUMERIC USING points::numeric');
    }
  }).catch(error => {
    pointsSchemaPromise = undefined;
    throw error;
  });
  return pointsSchemaPromise;
}

async function awardPoints(req: AuthRequest, res: Response) {
  const user = req.user!;
  if (!hasActionPermission(user, 'givePoints')) return res.status(403).json({ error: 'Forbidden' });

  try {
    const { cadetName, points: pointsValue, reason, type = 'general', date } = req.body || {};
    const numericPoints = typeof pointsValue === 'number' || typeof pointsValue === 'string' && pointsValue.trim()
      ? Number(pointsValue) : NaN;
    const awardedAt = date === undefined ? new Date() : new Date(date);
    if (typeof cadetName !== 'string' || !cadetName.trim() || typeof reason !== 'string' || !reason.trim() ||
        !['general', 'good', 'bad'].includes(type) || !Number.isFinite(awardedAt.getTime()) ||
        !Number.isFinite(numericPoints) || !Number.isInteger(numericPoints * 2) || numericPoints === 0) {
      return res.status(400).json({ error: 'Enter a cadet, reason, date and points in increments of 0.5' });
    }
    const limit = checkPointsLimit(user, numericPoints);
    if (!limit.allowed) return res.status(429).json({ error: limit.message });
    const matching = await query('SELECT name, flight, is_nco FROM cadets WHERE LOWER(name) = LOWER($1) LIMIT 2', [cadetName.trim()]);
    if (matching.rows.length !== 1) return res.status(400).json({ error: 'Select a unique cadet from the roster' });
    const cadet = matching.rows[0];
    if (cadet.is_nco || cadet.flight.toLowerCase() === 'hq') {
      return res.status(403).json({ error: 'NCO and HQ cadets cannot receive points' });
    }
    if (user.role === 'pointgiver' && (!user.flight || user.flight !== cadet.flight)) {
      return res.status(403).json({ error: 'You can only give points within your linked flight' });
    }

    await ensureDecimalPoints();
    const id = crypto.randomUUID();
    const result = await query(
      `INSERT INTO points (id, cadet_name, date, flight, reason, points, type, given_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        id,
        cadet.name,
        awardedAt,
        cadet.flight,
        reason.trim(),
        numericPoints,
        type,
        user.name,
      ]
    );

    const row = result.rows[0];

    await recordRevision('points', id, 'create', req.user?.name || 'unknown', req.user?.role || 'unknown', null, row);

    res.status(201).json({
      id: row.id,
      cadetName: row.cadet_name,
      date: row.date,
      flight: row.flight,
      reason: row.reason,
      points: Number(row.points),
      type: row.type,
      givenBy: row.given_by,
    });
  } catch (error) {
    console.error('Error in POST /api/points:', error);
    res.status(500).json({ error: 'Failed to create point' });
  }
}

app.post('/api/points', requireAuth, pointsLimiter, awardPoints);

// Presentation stats — extra data for competitive slides
app.get('/api/presentation-stats', requireAuth, requireAnyTab('presentation'), async (req, res) => {
  try {
    // 1) Rising Stars — top gainers this week (last 7 days)
    const risingResult = await query(
      `SELECT cadet_name AS name,
              COALESCE(
                (SELECT c.flight FROM cadets c WHERE LOWER(TRIM(c.name)) = LOWER(TRIM(points.cadet_name)) LIMIT 1),
                MAX(flight)
              ) AS flight,
              COALESCE(SUM(points), 0) AS week_points
       FROM points
       WHERE date >= NOW() - INTERVAL '7 days'
         AND (type IS NULL OR type <> 'attendance')
       GROUP BY cadet_name
       ORDER BY week_points DESC
       LIMIT 10`
    );

    // 1b) Rising Cadets — top earners this calendar month
    const risingMonthResult = await query(
      `SELECT cadet_name AS name,
              COALESCE(
                (SELECT c.flight FROM cadets c WHERE LOWER(TRIM(c.name)) = LOWER(TRIM(points.cadet_name)) LIMIT 1),
                MAX(flight)
              ) AS flight,
              COALESCE(SUM(points), 0) AS month_points
       FROM points
       WHERE date >= DATE_TRUNC('month', NOW())
         AND (type IS NULL OR type <> 'attendance')
       GROUP BY cadet_name
       ORDER BY month_points DESC
       LIMIT 10`
    );

    // 2) Weekly comparison — flight totals this week vs last week
    const thisWeekFlights = await query(
      `SELECT flight, COALESCE(SUM(points), 0) AS points
       FROM points
       WHERE date >= NOW() - INTERVAL '7 days'
         AND (type IS NULL OR type <> 'attendance')
       GROUP BY flight`
    );
    const lastWeekFlights = await query(
      `SELECT flight, COALESCE(SUM(points), 0) AS points
       FROM points
       WHERE date >= NOW() - INTERVAL '14 days'
         AND date < NOW() - INTERVAL '7 days'
         AND (type IS NULL OR type <> 'attendance')
       GROUP BY flight`
    );

    // 3) Attendance streaks — consecutive 'present' records per cadet
    const streakResult = await query(
      `SELECT cadet_name, date, status
       FROM attendance
       ORDER BY cadet_name, date DESC`
    );

    // Build streaks from consecutive 'present' records
    const streaks: { name: string; streak: number }[] = [];
    let currentName = '';
    let currentStreak = 0;
    let streakBroken = false;
    for (const row of streakResult.rows) {
      if (row.cadet_name !== currentName) {
        if (currentName && currentStreak > 0) {
          streaks.push({ name: currentName, streak: currentStreak });
        }
        currentName = row.cadet_name;
        currentStreak = 0;
        streakBroken = false;
      }
      if (!streakBroken) {
        if (row.status === 'present') {
          currentStreak++;
        } else {
          streakBroken = true;
        }
      }
    }
    if (currentName && currentStreak > 0) {
      streaks.push({ name: currentName, streak: currentStreak });
    }
    streaks.sort((a, b) => b.streak - a.streak);

    // 4) Flight of the month — which flight had the most points each calendar month
    const monthlyResult = await query(
      `SELECT TO_CHAR(date, 'YYYY-MM') AS month,
              flight,
              COALESCE(SUM(points), 0) AS points
       FROM points
       WHERE date IS NOT NULL
         AND (type IS NULL OR type <> 'attendance')
       GROUP BY month, flight
       ORDER BY month DESC, points DESC`
    );
    // Pick winner per month
    const monthWinners: { month: string; flight: string; points: number }[] = [];
    const seenMonths = new Set<string>();
    for (const row of monthlyResult.rows) {
      if (!seenMonths.has(row.month)) {
        seenMonths.add(row.month);
        monthWinners.push({
          month: row.month,
          flight: row.flight,
          points: Number(row.points),
        });
      }
    }

    res.json({
      risingStars: risingResult.rows.map(r => ({
        name: r.name,
        flight: r.flight || '',
        weekPoints: Number(r.week_points),
      })),
      risingCadets: risingMonthResult.rows.map(r => ({
        name: r.name,
        flight: r.flight || '',
        monthPoints: Number(r.month_points),
      })),
      thisWeekFlights: thisWeekFlights.rows.map(r => ({
        flight: r.flight,
        points: Number(r.points),
      })),
      lastWeekFlights: lastWeekFlights.rows.map(r => ({
        flight: r.flight,
        points: Number(r.points),
      })),
      attendanceStreaks: streaks.slice(0, 10),
      flightOfTheMonth: monthWinners.slice(0, 6),
    });
  } catch (error) {
    console.error('Error in GET /api/presentation-stats:', error);
    res.status(500).json({ error: 'Failed to fetch presentation stats' });
  }
});

// Leaderboards
// Group both competitions in one pass. Flight totals use the flight recorded
// on each award even if the cadet has since changed flights.
async function readLeaderboard(start: string, end: string) {
  const filters = [];
  const values: string[] = [];
  if (start) filters.push(`date >= $${values.push(start)}::date`);
  if (end) filters.push(`date < ($${values.push(end)}::date + 1)`);
  const where = filters.length ? filters.join(' AND ') : 'TRUE';
  const totals = await query(
    `WITH scores AS (
       SELECT GROUPING(cadet_name) AS by_flight, cadet_name AS name, MAX(flight) AS recorded_flight,
              COALESCE(SUM(points) FILTER (WHERE type IS DISTINCT FROM 'attendance'), 0) AS awards,
              COALESCE(SUM(points) FILTER (WHERE type = 'attendance'), 0) AS attendance,
              COALESCE(SUM(points), 0) AS total
       FROM points WHERE ${where}
       GROUP BY GROUPING SETS ((cadet_name), (flight))
     )
     SELECT scores.*, COALESCE(c.flight, recorded_flight) AS flight
     FROM scores LEFT JOIN (
       SELECT DISTINCT ON (LOWER(TRIM(name))) LOWER(TRIM(name)) AS key, flight
       FROM cadets ORDER BY LOWER(TRIM(name)), id
     ) c ON c.key = LOWER(TRIM(scores.name))
     ORDER BY total DESC, scores.name, recorded_flight`, values
  );
  const recentResult = await query(
    `SELECT * FROM points WHERE ${where} AND type IS DISTINCT FROM 'attendance'
     ORDER BY date DESC NULLS LAST, id LIMIT 20`, values
  );
  const recentPoints = mapRowsToClient('points', recentResult.rows);
  const detailedLeaderboard = totals.rows.filter(r => !r.by_flight).map(r => ({
    name: r.name, flight: r.flight || '', flightPoints: Number(r.awards),
    attendancePoints: Number(r.attendance), totalPoints: Number(r.total),
  }));
  const cadetLeaderboard = detailedLeaderboard.map(r => ({ name: r.name, points: r.totalPoints }));
  const flightLeaderboard = totals.rows.filter(r => r.by_flight).map(r => ({
    flight: r.flight, points: Number(r.total), flightPoints: Number(r.awards), attendancePoints: Number(r.attendance),
  }));

  const maxCadetPts = cadetLeaderboard.length ? cadetLeaderboard[0].points : null;
  const maxFlightPts = flightLeaderboard.length ? flightLeaderboard[0].points : null;
  const winnersCadets = maxCadetPts !== null ? cadetLeaderboard.filter(e => e.points === maxCadetPts) : [];
  const winnersFlights = maxFlightPts !== null ? flightLeaderboard.filter(e => e.points === maxFlightPts) : [];

  return {
    cadetLeaderboard,
    flightLeaderboard,
    recentPoints,
    detailedLeaderboard,
    winningCadet: cadetLeaderboard[0] || null,
    winningFlight: flightLeaderboard[0] || null,
    winnersCadets,
    winnersFlights,
  };
}

// Share only work currently in progress. A refresh after a write reads fresh data.
const pendingLeaderboards = new Map<string, ReturnType<typeof readLeaderboard>>();
function validBoardDate(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

app.get('/api/leaderboards', requireAuth, requireAnyTab('leaderboards', 'presentation'), async (req, res) => {
  const { start = '', end = '' } = req.query;
  if (!validBoardDate(start) || !validBoardDate(end) || (end && start > end)) {
    return res.status(400).json({ error: 'Choose valid dates in chronological order.' });
  }
  try {
    const key = start + '/' + end;
    let result = pendingLeaderboards.get(key);
    if (!result) {
      result = readLeaderboard(start, end).finally(() => pendingLeaderboards.delete(key));
      pendingLeaderboards.set(key, result);
    }
    res.json(await result);
  } catch (error) {
    console.error('Error in GET /api/leaderboards:', error);
    res.status(500).json({ error: 'Failed to fetch leaderboards' });
  }
});

// ========== ATTENDANCE BULK ENDPOINTS ==========

// GET /api/attendance/bulks — list recent bulk sessions
app.get('/api/attendance/bulks', requireAuth, async (req: AuthRequest, res) => {
  if (!canReadAllAttendance(req.user)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const result = await query('SELECT * FROM attendance_bulks ORDER BY created_at DESC LIMIT 30');
    res.json(result.rows.map(row => ({
      id: row.id,
      date: row.date,
      flightFilter: row.flight_filter,
      totalRecords: Number(row.total_records),
      totalPresent: Number(row.total_present),
      submittedBy: row.submitted_by,
      createdAt: row.created_at,
    })));
  } catch (error) {
    console.error('Error in GET /api/attendance/bulks:', error);
    res.status(500).json({ error: 'Failed to fetch bulk attendance sessions' });
  }
});

// GET /api/attendance/bulk/:id/records — list records for a bulk session
app.get('/api/attendance/bulk/:id/records', requireAuth, async (req: AuthRequest, res) => {
  if (!canReadAllAttendance(req.user)) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { id } = req.params;
    const result = await query(
      `SELECT * FROM attendance
       WHERE bulk_id = $1
       ORDER BY flight ASC, cadet_name ASC, created_at ASC`,
      [id]
    );

    res.json(result.rows.map(row => ({
      id: row.id,
      cadetName: row.cadet_name,
      date: row.date,
      flight: row.flight,
      status: row.status,
      submittedBy: row.submitted_by,
      bulkId: row.bulk_id,
      createdAt: row.created_at,
    })));
  } catch (error) {
    console.error('Error in GET /api/attendance/bulk/:id/records:', error);
    res.status(500).json({ error: 'Failed to fetch bulk attendance records' });
  }
});

// PUT /api/attendance/:id/status — update a saved attendance status and sync attendance points
type AttendanceDb = Parameters<Parameters<typeof inTransaction>[0]>[0];

function attendanceTransaction<T>(work: (db: AttendanceDb) => Promise<T>) {
  return inTransaction(async db => {
    // Serialise register changes so two requests cannot award points for the same cadet and day.
    await db.query('SELECT pg_advisory_xact_lock(4051, 1)');
    return work(db);
  });
}

// Use the same eligibility and duplicate checks for a whole register and a single edit.
// Call only under attendanceTransaction's lock.
async function awardAttendance(db: AttendanceDb, names: string[], date: Date, awardBy: string) {
  if (!names.length) return 0;
  const award = await db.query(
    `WITH present AS (
       SELECT DISTINCT ON (LOWER(a.cadet_name)) a.cadet_name, a.flight
       FROM attendance a
       WHERE a.status = 'present' AND a.date::date = $2::date
         AND LOWER(a.cadet_name) IN (SELECT LOWER(n) FROM unnest($1::text[]) AS n)
       ORDER BY LOWER(a.cadet_name), a.created_at DESC, a.id
     )
     INSERT INTO points (cadet_name, date, flight, reason, points, type, given_by)
     SELECT p.cadet_name, $2::timestamp, p.flight, 'Attendance', $3, 'attendance', $4
     FROM present p
     WHERE EXISTS (
       SELECT 1 FROM cadets c WHERE LOWER(c.name) = LOWER(p.cadet_name)
         AND NOT COALESCE(c.is_nco, false) AND LOWER(c.flight) <> 'hq'
     ) AND NOT EXISTS (
       SELECT 1 FROM points pts WHERE LOWER(pts.cadet_name) = LOWER(p.cadet_name)
         AND pts.date::date = $2::date AND pts.type = 'attendance'
     )`,
    [names, date, ATTENDANCE_POINTS, awardBy]
  );
  return award.rowCount || 0;
}

async function syncAttendancePoints(db: AttendanceDb, name: string, date: Date, awardBy: string) {
  await db.query(
    `DELETE FROM points WHERE LOWER(cadet_name) = LOWER($1) AND date::date = $2::date AND type = 'attendance'
       AND NOT EXISTS (
         SELECT 1 FROM attendance WHERE LOWER(cadet_name) = LOWER($1) AND date::date = $2::date AND status = 'present'
       )`,
    [name, date]
  );
  await awardAttendance(db, [name], date, awardBy);
}

app.put('/api/attendance/:id/status', requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!hasActionPermission(user, 'editAttendance')) return res.status(403).json({ error: 'Forbidden' });
  const { id } = req.params;
  const { status } = req.body || {};
  if (!isUuid(id) || !['present', 'absent', 'authorised_absence'].includes(status)) {
    return res.status(400).json({ error: 'Invalid attendance ID or status' });
  }

  const saved = await attendanceTransaction(async db => {
    const existing = (await db.query('SELECT * FROM attendance WHERE id = $1', [id])).rows[0];
    if (!existing) return null;
    const updated = (await db.query('UPDATE attendance SET status = $1 WHERE id = $2 RETURNING *', [status, id])).rows[0];
    await syncAttendancePoints(db, updated.cadet_name, updated.date, user.name);
    let bulkTotalPresent = null;
    if (updated.bulk_id) {
      const totals = await db.query(
        `UPDATE attendance_bulks SET total_present = (
           SELECT COUNT(*) FROM attendance WHERE bulk_id = $1 AND status = 'present'
         ) WHERE id = $1 RETURNING total_present`, [updated.bulk_id]
      );
      bulkTotalPresent = totals.rows[0]?.total_present ?? null;
    }
    return { existing, updated, bulkTotalPresent };
  });
  if (!saved) return res.status(404).json({ error: 'Attendance record not found' });
  await recordRevision('attendance', id, 'update', user.name, user.role, saved.existing, saved.updated);
  res.json({ record: mapToClient('attendance', saved.updated), bulkTotalPresent: saved.bulkTotalPresent });
});

app.post('/api/attendance/bulk', requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!hasActionPermission(user, 'markAttendance')) return res.status(403).json({ error: 'Forbidden' });

  const { entries, date, flightFilter = 'all', requestId = crypto.randomUUID() } = req.body || {};
  const parsedDate = typeof date === 'string' ? new Date(date) : null;
  if (!isUuid(requestId) || !parsedDate || !Number.isFinite(parsedDate.getTime()) ||
      typeof flightFilter !== 'string' || !Array.isArray(entries) || !entries.length || entries.length > 500) {
    return res.status(400).json({ error: 'Invalid attendance session' });
  }
  const names = entries.map(entry => typeof entry?.cadetName === 'string' ? entry.cadetName.trim().toLowerCase() : '');
  if (names.some(name => !name) || new Set(names).size !== entries.length ||
      entries.some(entry => !['present', 'absent', 'authorised_absence'].includes(entry.status))) {
    return res.status(400).json({ error: 'The register must have one valid entry per cadet' });
  }

  const outcome = await attendanceTransaction(async db => {
    const replay = (await db.query('SELECT * FROM attendance_bulks WHERE id = $1', [requestId])).rows[0];
    if (replay) {
      if (replay.submitted_by !== user.name || replay.total_records !== entries.length) {
        return { status: 409, data: { error: 'This register ID is already in use' } };
      }
      return { status: 200, data: { id: requestId, totalPresent: replay.total_present, totalRecords: replay.total_records } };
    }

    const limit = checkAttendanceLimit(user);
    if (!limit.allowed) return { status: 429, data: { error: limit.message } };

    const roster = await db.query('SELECT name, flight FROM cadets WHERE LOWER(TRIM(name)) = ANY($1::text[])', [names]);
    const byName = new Map(roster.rows.map(row => [row.name.trim().toLowerCase(), row]));
    if (roster.rows.length !== entries.length || names.some(name => {
      const cadet = byName.get(name);
      return !cadet || cadet.flight.toLowerCase() === 'hq' || (flightFilter !== 'all' && cadet.flight !== flightFilter);
    })) {
      return { status: 400, data: { error: 'The roster has changed or contains an ambiguous name. Refresh and check the register.' } };
    }

    const totalPresent = entries.filter(entry => entry.status === 'present').length;
    await db.query(
      `INSERT INTO attendance_bulks (id, date, flight_filter, total_records, total_present, submitted_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [requestId, parsedDate, flightFilter, entries.length, totalPresent, user.name]
    );
    const records = names.map((name, index) => {
      const cadet = byName.get(name)!;
      return { cadet_name: cadet.name, flight: cadet.flight, status: entries[index].status };
    });
    await db.query(
      `INSERT INTO attendance (cadet_name, date, flight, status, submitted_by, bulk_id)
       SELECT cadet_name, $2, flight, status, $3, $4
       FROM jsonb_populate_recordset(NULL::attendance, $1::jsonb)`,
      [JSON.stringify(records), parsedDate, user.name, requestId]
    );
    const presentNames = records.filter(r => r.status === 'present').map(r => r.cadet_name);
    const pointsAwarded = await awardAttendance(db, presentNames, parsedDate, user.name);
    return { status: 201, data: { id: requestId, totalPresent, totalRecords: entries.length, pointsAwarded } };
  });
  if (outcome.status === 201) incrementAttendanceCount(user.id);
  if (outcome.status === 429) {
    await notifyAdminOfLimitReached(user, 'attendance', `${user.name} reached the daily register limit`);
  }
  res.status(outcome.status).json(outcome.data);
});

app.delete('/api/attendance/bulk/:id', requireAuth, async (req: AuthRequest, res) => {
  const user = req.user!;
  if (!hasActionPermission(user, 'deleteAttendanceSessions')) return res.status(403).json({ error: 'Forbidden' });
  const { id } = req.params;
  if (!isUuid(id)) return res.status(400).json({ error: 'Invalid session ID' });
  const deleted = await attendanceTransaction(async db => {
    const records = await db.query('DELETE FROM attendance WHERE bulk_id = $1 RETURNING cadet_name, date, status', [id]);
    const result = await db.query('DELETE FROM attendance_bulks WHERE id = $1', [id]);
    for (const record of records.rows) {
      if (record.status === 'present') await syncAttendancePoints(db, record.cadet_name, record.date, user.name);
    }
    return result.rowCount;
  });
  if (!deleted) return res.status(404).json({ error: 'Attendance session not found' });
  res.json({ message: 'Bulk attendance session deleted' });
});

// Attendance reports
app.get('/api/attendance/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!canReadAllAttendance(req.user)) return res.status(403).json({ error: 'Forbidden' });

    const summaryResult = await query(
      `SELECT cadet_name,
              flight,
              COUNT(*) AS total_records,
              SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS total_present,
              SUM(CASE WHEN status = 'authorised_absence' THEN 1 ELSE 0 END) AS total_authorised_absence,
              SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS total_absent
       FROM attendance
       GROUP BY cadet_name, flight`
    );

    const summary = summaryResult.rows.map(row => {
      const totalRecords = Number(row.total_records);
      const totalPresent = Number(row.total_present);
      const totalAuthorisedAbsence = Number(row.total_authorised_absence);
      const totalAbsent = Number(row.total_absent);
      return {
        cadetName: row.cadet_name,
        flight: row.flight,
        totalRecords,
        totalPresent,
        totalAuthorisedAbsence,
        totalAbsent,
        attendanceRate: totalRecords > 0 ? Math.round((totalPresent / totalRecords) * 100) : 0,
      };
    });

    const stats = {
      totalPresent: summary.reduce((s, r) => s + r.totalPresent, 0),
      totalAuthorisedAbsence: summary.reduce((s, r) => s + r.totalAuthorisedAbsence, 0),
      totalAbsent: summary.reduce((s, r) => s + r.totalAbsent, 0),
      averageAttendanceRate: summary.length > 0 ? Math.round(summary.reduce((s, r) => s + r.attendanceRate, 0) / summary.length) : 0,
    };

    res.json({ summary, stats });
  } catch (error) {
    console.error('Error in GET /api/attendance/reports:', error);
    res.status(500).json({ error: 'Failed to fetch attendance reports' });
  }
});

// ========== COMPREHENSIVE INTEGRITY CHECKS ==========
app.get('/api/integrity-check', requireAuth, requireAnyTab('integrity'), async (req, res) => {
  try {
    await Promise.all([ensureRewardsSchema(), ensureTicketsSchema()]);
    const checks: Array<{ name: string; category: string; status: string; message: string; details?: string }> = [];

    // Helper to add a check result
    const add = (category: string, name: string, status: 'pass' | 'warning' | 'fail', message: string, details?: string) => {
      checks.push({ category, name, status, message, ...(details ? { details } : {}) });
    };

    // ═══════════════════════════════════════════════════
    // CATEGORY 1: REFERENTIAL INTEGRITY
    // ═══════════════════════════════════════════════════

    const [
      invalidPointsCadets,
      invalidAttendanceCadets,
      invalidAttendanceBulkIds,
      invalidRewardWinners,
      invalidUserCadetLinks,
      invalidVoteSuggestionLinks,
    ] = await Promise.all([
      query(`SELECT p.id, p.cadet_name FROM points p LEFT JOIN cadets c ON LOWER(c.name) = LOWER(p.cadet_name) WHERE c.id IS NULL`),
      query(`SELECT a.id, a.cadet_name FROM attendance a LEFT JOIN cadets c ON LOWER(c.name) = LOWER(a.cadet_name) WHERE c.id IS NULL`),
      query(`SELECT a.id, a.bulk_id FROM attendance a WHERE a.bulk_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM attendance_bulks b WHERE b.id = a.bulk_id)`),
      query(`SELECT r.id, r.title, r.winner_name FROM rewards r WHERE r.winner_name IS NOT NULL AND r.winner_name != '' AND NOT EXISTS (SELECT 1 FROM cadets c WHERE LOWER(c.name) = LOWER(r.winner_name))`).catch(() => ({ rows: [] })),
      query(`SELECT u.id, u.name, u.cadet_id FROM app_users u WHERE u.cadet_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cadets c WHERE c.id = u.cadet_id)`).catch(() => ({ rows: [] })),
      query(`SELECT rv.id, rv.suggestion_id FROM reward_votes rv WHERE NOT EXISTS (SELECT 1 FROM reward_suggestions rs WHERE rs.id = rv.suggestion_id)`).catch(() => ({ rows: [] })),
    ]);

    add('Referential Integrity', 'Points → Cadets',
      invalidPointsCadets.rows.length === 0 ? 'pass' : 'fail',
      invalidPointsCadets.rows.length === 0 ? 'All point records reference valid cadets' : `${invalidPointsCadets.rows.length} point(s) reference non-existent cadets`,
      invalidPointsCadets.rows.length > 0 ? invalidPointsCadets.rows.slice(0, 10).map((r: any) => r.cadet_name).join(', ') : undefined
    );

    add('Referential Integrity', 'Attendance → Cadets',
      invalidAttendanceCadets.rows.length === 0 ? 'pass' : 'fail',
      invalidAttendanceCadets.rows.length === 0 ? 'All attendance records reference valid cadets' : `${invalidAttendanceCadets.rows.length} attendance record(s) reference non-existent cadets`,
      invalidAttendanceCadets.rows.length > 0 ? invalidAttendanceCadets.rows.slice(0, 10).map((r: any) => r.cadet_name).join(', ') : undefined
    );

    add('Referential Integrity', 'Attendance → Bulk Records',
      invalidAttendanceBulkIds.rows.length === 0 ? 'pass' : 'warning',
      invalidAttendanceBulkIds.rows.length === 0 ? 'All attendance bulk_id references are valid' : `${invalidAttendanceBulkIds.rows.length} attendance record(s) reference missing bulk records`
    );

    add('Referential Integrity', 'Reward Winners → Cadets',
      invalidRewardWinners.rows.length === 0 ? 'pass' : 'warning',
      invalidRewardWinners.rows.length === 0 ? 'All reward winners are valid cadets' : `${invalidRewardWinners.rows.length} reward(s) have winners not in cadets table`,
      invalidRewardWinners.rows.length > 0 ? invalidRewardWinners.rows.slice(0, 5).map((r: any) => `"${r.title}" → ${r.winner_name}`).join(', ') : undefined
    );

    add('Referential Integrity', 'User Accounts → Cadets',
      invalidUserCadetLinks.rows.length === 0 ? 'pass' : 'fail',
      invalidUserCadetLinks.rows.length === 0 ? 'All user account cadet links are valid' : `${invalidUserCadetLinks.rows.length} user(s) linked to non-existent cadets`,
      invalidUserCadetLinks.rows.length > 0 ? invalidUserCadetLinks.rows.slice(0, 5).map((r: any) => r.name).join(', ') : undefined
    );

    add('Referential Integrity', 'Votes → Suggestions',
      invalidVoteSuggestionLinks.rows.length === 0 ? 'pass' : 'warning',
      invalidVoteSuggestionLinks.rows.length === 0 ? 'All votes reference valid suggestions' : `${invalidVoteSuggestionLinks.rows.length} orphaned vote(s) found`
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 2: DUPLICATES & UNIQUENESS
    // ═══════════════════════════════════════════════════

    const [
      duplicateCadets,
      duplicateUserEmails,
      duplicatePointRecords,
      duplicateAttendanceSameDay,
    ] = await Promise.all([
      query(`SELECT LOWER(name) AS name, COUNT(*) AS count FROM cadets GROUP BY LOWER(name) HAVING COUNT(*) > 1`),
      query(`SELECT LOWER(email) AS email, COUNT(*) AS count FROM app_users GROUP BY LOWER(email) HAVING COUNT(*) > 1`).catch(() => ({ rows: [] })),
      query(`SELECT cadet_name, date, flight, reason, points, COUNT(*) AS count FROM points GROUP BY cadet_name, date, flight, reason, points HAVING COUNT(*) > 1`),
      query(`SELECT cadet_name, date, COUNT(*) AS count FROM attendance GROUP BY cadet_name, date HAVING COUNT(*) > 1`),
    ]);

    add('Duplicates', 'Unique Cadet Names',
      duplicateCadets.rows.length === 0 ? 'pass' : 'warning',
      duplicateCadets.rows.length === 0 ? 'All cadet names are unique' : `${duplicateCadets.rows.length} duplicate cadet name(s) found`,
      duplicateCadets.rows.length > 0 ? duplicateCadets.rows.map((r: any) => `${r.name} (×${r.count})`).join(', ') : undefined
    );

    add('Duplicates', 'Unique User Emails',
      duplicateUserEmails.rows.length === 0 ? 'pass' : 'fail',
      duplicateUserEmails.rows.length === 0 ? 'All user emails are unique' : `${duplicateUserEmails.rows.length} duplicate email(s) found`,
      duplicateUserEmails.rows.length > 0 ? duplicateUserEmails.rows.map((r: any) => r.email).join(', ') : undefined
    );

    add('Duplicates', 'Possible Duplicate Points (Info)',
      'pass',
      duplicatePointRecords.rows.length === 0 ? 'No exact duplicate point records found' : `${duplicatePointRecords.rows.length} set(s) of identical point records detected (allowed in some workflows)`,
      duplicatePointRecords.rows.length > 0 ? duplicatePointRecords.rows.slice(0, 5).map((r: any) => `${r.cadet_name} on ${r.date ? new Date(r.date).toLocaleDateString('en-GB') : 'unknown'} (×${r.count})`).join(', ') : undefined
    );

    add('Duplicates', 'Multiple Attendance Records Per Day (Info)',
      'pass',
      duplicateAttendanceSameDay.rows.length === 0 ? 'No multiple attendance records for same cadet/date' : `${duplicateAttendanceSameDay.rows.length} cadet(s) with multiple attendance records on same date (allowed)`,
      duplicateAttendanceSameDay.rows.length > 0 ? duplicateAttendanceSameDay.rows.slice(0, 5).map((r: any) => `${r.cadet_name} (×${r.count})`).join(', ') : undefined
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 3: DATA QUALITY
    // ═══════════════════════════════════════════════════

    const [
      cadetsNoFlight,
      cadetsEmptyName,
      pointsNoDate,
      pointsZeroValue,
      pointsNoReason,
      pointsNoGivenBy,
      attendanceInvalidStatus,
      rewardsNoTitle,
      rewardsExpiredStillActive,
      negativePoints,
      futurePoints,
      futureAttendance,
      pointsFlightMismatch,
    ] = await Promise.all([
      query(`SELECT COUNT(*)::int AS count FROM cadets WHERE flight IS NULL OR TRIM(flight) = ''`),
      query(`SELECT COUNT(*)::int AS count FROM cadets WHERE name IS NULL OR TRIM(name) = ''`),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE date IS NULL`),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE points = 0`),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE reason IS NULL OR TRIM(reason) = ''`),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE given_by IS NULL OR TRIM(given_by) = ''`),
      query(`SELECT COUNT(*)::int AS count FROM attendance WHERE status IS NULL`),
      query(`SELECT COUNT(*)::int AS count FROM rewards WHERE title IS NULL OR TRIM(title) = ''`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM rewards WHERE ends_at < NOW() AND (status IS NULL OR status = 'active')`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE points < 0`),
      query(`SELECT COUNT(*)::int AS count FROM points WHERE date > NOW() + INTERVAL '1 day'`),
      query(`SELECT COUNT(*)::int AS count FROM attendance WHERE date > NOW() + INTERVAL '1 day'`),
      query(`SELECT p.id, p.cadet_name, p.flight AS point_flight, c.flight AS cadet_flight FROM points p INNER JOIN cadets c ON LOWER(c.name) = LOWER(p.cadet_name) WHERE p.flight IS NOT NULL AND c.flight IS NOT NULL AND LOWER(p.flight) != LOWER(c.flight)`),
    ]);

    const noFlightCount = Number(cadetsNoFlight.rows[0]?.count || 0);
    add('Data Quality', 'All Cadets Have Flight',
      noFlightCount === 0 ? 'pass' : 'fail',
      noFlightCount === 0 ? 'All cadets assigned to a flight' : `${noFlightCount} cadet(s) missing flight assignment`
    );

    const emptyNameCount = Number(cadetsEmptyName.rows[0]?.count || 0);
    add('Data Quality', 'No Empty Cadet Names',
      emptyNameCount === 0 ? 'pass' : 'fail',
      emptyNameCount === 0 ? 'All cadets have names' : `${emptyNameCount} cadet(s) with empty names`
    );

    const noDateCount = Number(pointsNoDate.rows[0]?.count || 0);
    add('Data Quality', 'All Points Have Dates',
      noDateCount === 0 ? 'pass' : 'warning',
      noDateCount === 0 ? 'All point records have dates' : `${noDateCount} point(s) missing date`
    );

    const zeroCount = Number(pointsZeroValue.rows[0]?.count || 0);
    add('Data Quality', 'No Zero-Value Points',
      zeroCount === 0 ? 'pass' : 'warning',
      zeroCount === 0 ? 'No zero-value point records' : `${zeroCount} point(s) with zero value`
    );

    const noReasonCount = Number(pointsNoReason.rows[0]?.count || 0);
    add('Data Quality', 'All Points Have Reasons',
      noReasonCount === 0 ? 'pass' : 'warning',
      noReasonCount === 0 ? 'All point records have reasons' : `${noReasonCount} point(s) without a reason`
    );

    const noGivenByCount = Number(pointsNoGivenBy.rows[0]?.count || 0);
    add('Data Quality', 'All Points Have Given By',
      noGivenByCount === 0 ? 'pass' : 'warning',
      noGivenByCount === 0 ? 'All points recorded who gave them' : `${noGivenByCount} point(s) missing given_by`
    );

    const invalidStatusCount = Number(attendanceInvalidStatus.rows[0]?.count || 0);
    add('Data Quality', 'Valid Attendance Status',
      invalidStatusCount === 0 ? 'pass' : 'fail',
      invalidStatusCount === 0 ? 'All attendance records have valid status' : `${invalidStatusCount} attendance record(s) with null status`
    );

    const noTitleCount = Number(rewardsNoTitle.rows[0]?.count || 0);
    add('Data Quality', 'All Rewards Have Titles',
      noTitleCount === 0 ? 'pass' : 'fail',
      noTitleCount === 0 ? 'All rewards have titles' : `${noTitleCount} reward(s) missing title`
    );

    const expiredActiveCount = Number(rewardsExpiredStillActive.rows[0]?.count || 0);
    add('Data Quality', 'Expired Rewards Not Active',
      expiredActiveCount === 0 ? 'pass' : 'warning',
      expiredActiveCount === 0 ? 'No expired rewards still marked active' : `${expiredActiveCount} reward(s) past end date but still marked active`
    );

    const negCount = Number(negativePoints.rows[0]?.count || 0);
    add('Data Quality', 'No Negative Points',
      negCount === 0 ? 'pass' : 'warning',
      negCount === 0 ? 'No negative point values' : `${negCount} point record(s) with negative values`
    );

    const futurePointsCount = Number(futurePoints.rows[0]?.count || 0);
    add('Data Quality', 'No Future-Dated Points',
      futurePointsCount === 0 ? 'pass' : 'warning',
      futurePointsCount === 0 ? 'No points dated in the future' : `${futurePointsCount} point(s) dated in the future`
    );

    const futureAttCount = Number(futureAttendance.rows[0]?.count || 0);
    add('Data Quality', 'No Future-Dated Attendance',
      futureAttCount === 0 ? 'pass' : 'warning',
      futureAttCount === 0 ? 'No attendance records dated in the future' : `${futureAttCount} attendance record(s) dated in the future`
    );

    add('Data Quality', 'Points Flight Matches Cadet Flight',
      pointsFlightMismatch.rows.length === 0 ? 'pass' : 'warning',
      pointsFlightMismatch.rows.length === 0 ? 'All points have correct flight for cadet' : `${pointsFlightMismatch.rows.length} point(s) where flight doesn't match cadet's current flight`,
      pointsFlightMismatch.rows.length > 0 ? pointsFlightMismatch.rows.slice(0, 5).map((r: any) => `${r.cadet_name}: point says ${r.point_flight}, cadet is ${r.cadet_flight}`).join('; ') : undefined
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 4: ACCOUNT & AUTH INTEGRITY
    // ═══════════════════════════════════════════════════

    const [
      usersWithoutCadet,
      usersInvalidRole,
      usersNoPassword,
      usersInvalidEmail,
      multipleAccountsSameCadet,
      ncoWithNonCadetAccount,
    ] = await Promise.all([
      query(`SELECT u.id, u.name, u.role FROM app_users u WHERE u.cadet_id IS NULL AND u.role NOT IN ('snco', 'admin', 'staff', 'presentation')`).catch(() => ({ rows: [] })),
      query(`SELECT id, name, role FROM app_users WHERE role NOT IN ('snco', 'admin', 'staff', 'pointgiver', 'cadet', 'presentation')`).catch(() => ({ rows: [] })),
      query(`SELECT id, name FROM app_users WHERE password_hash IS NULL OR TRIM(password_hash) = ''`).catch(() => ({ rows: [] })),
      query(`SELECT id, name, email FROM app_users WHERE email IS NULL OR TRIM(email) = '' OR email NOT LIKE '%@%'`).catch(() => ({ rows: [] })),
      query(`SELECT cadet_id, COUNT(*)::int AS count FROM app_users WHERE cadet_id IS NOT NULL GROUP BY cadet_id HAVING COUNT(*) > 1`).catch(() => ({ rows: [] })),
      query(`SELECT u.id, u.name, u.role, c.is_nco FROM app_users u INNER JOIN cadets c ON u.cadet_id = c.id WHERE c.is_nco = true AND u.role = 'cadet'`).catch(() => ({ rows: [] })),
    ]);

    add('Accounts', 'Cadet/Pointgiver Accounts Linked',
      usersWithoutCadet.rows.length === 0 ? 'pass' : 'warning',
      usersWithoutCadet.rows.length === 0 ? 'All cadet/pointgiver accounts are linked to a cadet record' : `${usersWithoutCadet.rows.length} non-admin account(s) without cadet link`,
      usersWithoutCadet.rows.length > 0 ? usersWithoutCadet.rows.slice(0, 5).map((r: any) => `${r.name} (${r.role})`).join(', ') : undefined
    );

    add('Accounts', 'Valid User Roles',
      usersInvalidRole.rows.length === 0 ? 'pass' : 'fail',
      usersInvalidRole.rows.length === 0 ? 'All users have valid roles' : `${usersInvalidRole.rows.length} user(s) with invalid roles`,
      usersInvalidRole.rows.length > 0 ? usersInvalidRole.rows.slice(0, 5).map((r: any) => `${r.name}: "${r.role}"`).join(', ') : undefined
    );

    add('Accounts', 'All Users Have Passwords',
      usersNoPassword.rows.length === 0 ? 'pass' : 'fail',
      usersNoPassword.rows.length === 0 ? 'All users have password hashes' : `${usersNoPassword.rows.length} user(s) without password hash`
    );

    add('Accounts', 'Valid Email Format',
      usersInvalidEmail.rows.length === 0 ? 'pass' : 'fail',
      usersInvalidEmail.rows.length === 0 ? 'All user emails have valid format' : `${usersInvalidEmail.rows.length} user(s) with invalid email`,
      usersInvalidEmail.rows.length > 0 ? usersInvalidEmail.rows.slice(0, 5).map((r: any) => r.name).join(', ') : undefined
    );

    add('Accounts', 'No Duplicate Cadet Links',
      multipleAccountsSameCadet.rows.length === 0 ? 'pass' : 'fail',
      multipleAccountsSameCadet.rows.length === 0 ? 'Each cadet has at most one account' : `${multipleAccountsSameCadet.rows.length} cadet(s) linked to multiple accounts`
    );

    add('Accounts', 'NCO Role Consistency',
      ncoWithNonCadetAccount.rows.length === 0 ? 'pass' : 'warning',
      ncoWithNonCadetAccount.rows.length === 0 ? 'No NCOs with "cadet" role accounts' : `${ncoWithNonCadetAccount.rows.length} NCO(s) have "cadet" role — should they be pointgiver?`,
      ncoWithNonCadetAccount.rows.length > 0 ? ncoWithNonCadetAccount.rows.slice(0, 5).map((r: any) => r.name).join(', ') : undefined
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 5: POINTS BUSINESS RULES
    // ═══════════════════════════════════════════════════

    const [
      ncoWithPoints,
      hqWithPoints,
      orphanedAttendancePoints,
    ] = await Promise.all([
      query(`SELECT p.id, p.cadet_name, p.points FROM points p INNER JOIN cadets c ON LOWER(c.name) = LOWER(p.cadet_name) WHERE c.is_nco = true`).catch(() => ({ rows: [] })),
      query(`SELECT p.id, p.cadet_name, p.points FROM points p INNER JOIN cadets c ON LOWER(c.name) = LOWER(p.cadet_name) WHERE LOWER(c.flight) = 'hq'`).catch(() => ({ rows: [] })),
      query(`SELECT p.id, p.cadet_name, p.date FROM points p LEFT JOIN attendance a ON LOWER(a.cadet_name) = LOWER(p.cadet_name) AND a.date::date = p.date::date AND a.status = 'present' WHERE p.type = 'attendance' AND a.id IS NULL`),
    ]);

    add('Business Rules', 'NCOs Have No Points',
      ncoWithPoints.rows.length === 0 ? 'pass' : 'warning',
      ncoWithPoints.rows.length === 0 ? 'No NCOs have points (correct — NCOs cannot receive points)' : `${ncoWithPoints.rows.length} point record(s) exist for NCOs (may be pre-NCO status)`,
      ncoWithPoints.rows.length > 0 ? ncoWithPoints.rows.slice(0, 5).map((r: any) => r.cadet_name).join(', ') : undefined
    );

    add('Business Rules', 'HQ/Staff Have No Points',
      hqWithPoints.rows.length === 0 ? 'pass' : 'warning',
      hqWithPoints.rows.length === 0 ? 'No HQ/Staff cadets have points (correct)' : `${hqWithPoints.rows.length} point record(s) exist for HQ/Staff members`,
      hqWithPoints.rows.length > 0 ? hqWithPoints.rows.slice(0, 5).map((r: any) => r.cadet_name).join(', ') : undefined
    );

    add('Business Rules', 'Attendance Points Have Records',
      orphanedAttendancePoints.rows.length === 0 ? 'pass' : 'warning',
      orphanedAttendancePoints.rows.length === 0 ? 'All attendance-type points have matching attendance records' : `${orphanedAttendancePoints.rows.length} attendance point(s) with no matching attendance record`
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 6: REWARDS INTEGRITY
    // ═══════════════════════════════════════════════════

    const [
      claimedNoWinner,
      winnerNotClaimed,
      rewardsDuplicateTitle,
    ] = await Promise.all([
      query(`SELECT id, title FROM rewards WHERE status = 'claimed' AND (winner_name IS NULL OR TRIM(winner_name) = '')`).catch(() => ({ rows: [] })),
      query(`SELECT id, title, winner_name FROM rewards WHERE winner_name IS NOT NULL AND TRIM(winner_name) != '' AND (status IS NULL OR status != 'claimed')`).catch(() => ({ rows: [] })),
      query(`SELECT LOWER(title) AS title, COUNT(*)::int AS count FROM rewards WHERE status = 'active' OR status IS NULL GROUP BY LOWER(title) HAVING COUNT(*) > 1`).catch(() => ({ rows: [] })),
    ]);

    add('Rewards', 'Claimed Rewards Have Winners',
      claimedNoWinner.rows.length === 0 ? 'pass' : 'fail',
      claimedNoWinner.rows.length === 0 ? 'All claimed rewards have a winner set' : `${claimedNoWinner.rows.length} claimed reward(s) without a winner`,
      claimedNoWinner.rows.length > 0 ? claimedNoWinner.rows.slice(0, 5).map((r: any) => r.title).join(', ') : undefined
    );

    add('Rewards', 'Winners Marked as Claimed',
      winnerNotClaimed.rows.length === 0 ? 'pass' : 'warning',
      winnerNotClaimed.rows.length === 0 ? 'All rewards with winners are marked claimed' : `${winnerNotClaimed.rows.length} reward(s) have winners but aren't marked claimed`,
      winnerNotClaimed.rows.length > 0 ? winnerNotClaimed.rows.slice(0, 5).map((r: any) => `"${r.title}" → ${r.winner_name}`).join(', ') : undefined
    );

    add('Rewards', 'No Duplicate Active Rewards',
      rewardsDuplicateTitle.rows.length === 0 ? 'pass' : 'warning',
      rewardsDuplicateTitle.rows.length === 0 ? 'No duplicate active reward titles' : `${rewardsDuplicateTitle.rows.length} duplicate active reward title(s)`
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 7: ATTENDANCE INTEGRITY
    // ═══════════════════════════════════════════════════

    const [
      attendanceFlightMismatch,
      bulkTotalMismatch,
      attendanceNoDate,
    ] = await Promise.all([
      query(`SELECT a.id, a.cadet_name, a.flight AS att_flight, c.flight AS cadet_flight FROM attendance a INNER JOIN cadets c ON LOWER(c.name) = LOWER(a.cadet_name) WHERE a.flight IS NOT NULL AND c.flight IS NOT NULL AND LOWER(a.flight) != LOWER(c.flight)`),
      query(`SELECT b.id, b.total_records AS expected, (SELECT COUNT(*)::int FROM attendance a WHERE a.bulk_id = b.id) AS actual FROM attendance_bulks b WHERE b.total_records IS NOT NULL AND b.total_records != (SELECT COUNT(*)::int FROM attendance a WHERE a.bulk_id = b.id)`),
      query(`SELECT COUNT(*)::int AS count FROM attendance WHERE date IS NULL`),
    ]);

    add('Attendance', 'Flight Matches Cadet',
      attendanceFlightMismatch.rows.length === 0 ? 'pass' : 'warning',
      attendanceFlightMismatch.rows.length === 0 ? 'All attendance flights match cadet\'s current flight' : `${attendanceFlightMismatch.rows.length} attendance record(s) with mismatched flight`,
      attendanceFlightMismatch.rows.length > 0 ? attendanceFlightMismatch.rows.slice(0, 5).map((r: any) => `${r.cadet_name}: att=${r.att_flight}, cadet=${r.cadet_flight}`).join('; ') : undefined
    );

    add('Attendance', 'Bulk Record Counts Match',
      bulkTotalMismatch.rows.length === 0 ? 'pass' : 'warning',
      bulkTotalMismatch.rows.length === 0 ? 'All bulk attendance record counts match actual records' : `${bulkTotalMismatch.rows.length} bulk event(s) with mismatched record counts`,
      bulkTotalMismatch.rows.length > 0 ? bulkTotalMismatch.rows.slice(0, 5).map((r: any) => `Bulk ${r.id.slice(0,8)}: expected ${r.expected}, found ${r.actual}`).join('; ') : undefined
    );

    const noDateAttCount = Number(attendanceNoDate.rows[0]?.count || 0);
    add('Attendance', 'All Attendance Has Dates',
      noDateAttCount === 0 ? 'pass' : 'fail',
      noDateAttCount === 0 ? 'All attendance records have dates' : `${noDateAttCount} attendance record(s) missing date`
    );

    // ═══════════════════════════════════════════════════
    // CATEGORY 8: DATABASE STATISTICS
    // ═══════════════════════════════════════════════════

    const [
      totalCadets,
      totalPoints,
      totalAttendance,
      totalBulks,
      totalRewards,
      totalUsers,
      totalTickets,
      totalSuggestions,
      pointsSum,
      flightDistribution,
      roleDistribution,
    ] = await Promise.all([
      query(`SELECT COUNT(*)::int AS count FROM cadets`),
      query(`SELECT COUNT(*)::int AS count FROM points`),
      query(`SELECT COUNT(*)::int AS count FROM attendance`),
      query(`SELECT COUNT(*)::int AS count FROM attendance_bulks`),
      query(`SELECT COUNT(*)::int AS count FROM rewards`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM app_users`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM tickets`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COUNT(*)::int AS count FROM reward_suggestions`).catch(() => ({ rows: [{ count: 0 }] })),
      query(`SELECT COALESCE(SUM(points), 0)::int AS total FROM points`),
      query(`SELECT flight, COUNT(*)::int AS count FROM cadets GROUP BY flight ORDER BY flight`),
      query(`SELECT role, COUNT(*)::int AS count FROM app_users GROUP BY role ORDER BY role`).catch(() => ({ rows: [] })),
    ]);

    const cadetCount = Number(totalCadets.rows[0]?.count || 0);
    const pointCount = Number(totalPoints.rows[0]?.count || 0);
    const attCount = Number(totalAttendance.rows[0]?.count || 0);
    const bulkCount = Number(totalBulks.rows[0]?.count || 0);
    const rewardCount = Number(totalRewards.rows[0]?.count || 0);
    const userCount = Number(totalUsers.rows[0]?.count || 0);
    const ticketCount = Number(totalTickets.rows[0]?.count || 0);
    const suggestionCount = Number(totalSuggestions.rows[0]?.count || 0);
    const pointTotal = Number(pointsSum.rows[0]?.total || 0);

    add('Statistics', 'Record Counts',
      'pass', 
      `Cadets: ${cadetCount} | Points: ${pointCount} (${pointTotal} total) | Attendance: ${attCount} | Bulks: ${bulkCount} | Rewards: ${rewardCount} | Users: ${userCount} | Tickets: ${ticketCount} | Suggestions: ${suggestionCount}`
    );

    add('Statistics', 'Flights Distribution',
      'pass',
      flightDistribution.rows.map((r: any) => `${r.flight || '(none)'}: ${r.count}`).join(' | ') || 'No cadets'
    );

    add('Statistics', 'Roles Distribution',
      'pass',
      roleDistribution.rows.map((r: any) => `${r.role}: ${r.count}`).join(' | ') || 'No users'
    );

    add('Statistics', 'Data Populated',
      cadetCount > 0 ? 'pass' : 'warning',
      cadetCount > 0 ? 'Database has cadet records' : 'No cadets in database — system has no data'
    );

    // ═══════════════════════════════════════════════════
    // DEPLOYMENT STATUS
    // ═══════════════════════════════════════════════════
    try {
      const deployStatusPath = path.join(projectRoot, 'data', 'deploy-status.json');
      if (fs.existsSync(deployStatusPath)) {
        const deployData = JSON.parse(fs.readFileSync(deployStatusPath, 'utf-8'));
        if (deployData.status === 'failed') {
          add('Deployment', 'Last Auto-Deploy',
            'fail',
            `Deploy failed at ${deployData.timestamp || 'unknown time'}: ${deployData.message || 'Unknown error'}`,
            deployData.error || undefined
          );
        } else if (deployData.status === 'success') {
          add('Deployment', 'Last Auto-Deploy',
            'pass',
            `Deploy succeeded at ${deployData.timestamp || 'unknown time'}${deployData.commit ? ` (${deployData.commit})` : ''}`
          );
        } else {
          add('Deployment', 'Last Auto-Deploy',
            'warning',
            `Deploy status unknown: ${deployData.message || 'No details'}`
          );
        }
      } else {
        add('Deployment', 'Last Auto-Deploy',
          'warning',
          'No deploy status file found. Auto-deploy may not have run yet.'
        );
      }
    } catch (e) {
      add('Deployment', 'Last Auto-Deploy',
        'warning',
        'Could not read deploy status file'
      );
    }

    // ═══════════════════════════════════════════════════
    // BUILD SUMMARY
    // ═══════════════════════════════════════════════════

    const summary = {
      totalChecks: checks.length,
      passed: checks.filter(c => c.status === 'pass').length,
      warnings: checks.filter(c => c.status === 'warning').length,
      failed: checks.filter(c => c.status === 'fail').length,
      categories: Array.from(new Set(checks.map(c => c.category))),
    };

    res.json({ checks, summary });
  } catch (error) {
    console.error('Error in GET /api/integrity-check:', error);
    res.status(500).json({ error: 'Failed to run integrity checks' });
  }
});
// File upload endpoint — requires authentication, validates MIME type and size
// ========== REWARD SUGGESTIONS & VOTING ENDPOINTS ==========

// Ensure rewards schema has winner_name, status, and suggestion tables
let rewardsSchemaInitPromise: Promise<void> | null = null;
async function ensureRewardsSchema() {
  if (!rewardsSchemaInitPromise) {
    rewardsSchemaInitPromise = (async () => {
      console.log('[ensureRewardsSchema] Initialising rewards schema...');
      await query('ALTER TABLE rewards ADD COLUMN IF NOT EXISTS winner_name VARCHAR');
      await query('ALTER TABLE rewards ADD COLUMN IF NOT EXISTS status VARCHAR DEFAULT \'active\'');
      await query(`CREATE TABLE IF NOT EXISTS reward_suggestions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title VARCHAR NOT NULL,
        description TEXT,
        suggested_by VARCHAR NOT NULL,
        suggested_by_name VARCHAR,
        suggested_at TIMESTAMP DEFAULT NOW(),
        status VARCHAR DEFAULT 'pending',
        reviewed_at TIMESTAMP,
        reviewed_by VARCHAR
      )`);
      await query(`CREATE TABLE IF NOT EXISTS reward_votes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        suggestion_id UUID NOT NULL REFERENCES reward_suggestions(id) ON DELETE CASCADE,
        user_id VARCHAR NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(suggestion_id, user_id)
      )`);
      // Drop the old vote_count column if it exists (we compute it via subquery now)
      await query('ALTER TABLE reward_suggestions DROP COLUMN IF EXISTS vote_count').catch(() => {});
      // Add status column if it doesn't exist
      await query('ALTER TABLE reward_suggestions ADD COLUMN IF NOT EXISTS status VARCHAR DEFAULT \'pending\'').catch(() => {});
      await query('ALTER TABLE reward_suggestions ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP').catch(() => {});
      await query('ALTER TABLE reward_suggestions ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR').catch(() => {});
      await query('CREATE INDEX IF NOT EXISTS idx_reward_votes_suggestion_id ON reward_votes (suggestion_id)');
      await query('CREATE INDEX IF NOT EXISTS idx_reward_votes_user_id ON reward_votes (user_id)');
      await query('CREATE INDEX IF NOT EXISTS idx_reward_suggestions_status ON reward_suggestions (status)');
      await query(`CREATE TABLE IF NOT EXISTS potential_rewards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        text VARCHAR NOT NULL,
        created_by VARCHAR NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )`);
      console.log('[ensureRewardsSchema] Schema ready.');
    })().catch((error) => {
      console.error('[ensureRewardsSchema] Failed:', error?.message || error);
      rewardsSchemaInitPromise = null;
      throw error;
    });
  }
  return rewardsSchemaInitPromise;
}

// GET /api/reward-suggestions - List all suggestions ordered by votes
// SNOs see pending (for moderation) + approved suggestions; others only see approved
app.get('/api/reward-suggestions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureRewardsSchema();
    const isSNO = req.user?.role === 'snco';
    
    // SNOs see all statuses, others only see approved
    const statusFilter = isSNO 
      ? `(rs.status = 'pending' OR rs.status = 'approved')`
      : `rs.status = 'approved'`;
    
    const result = await query(
      `SELECT rs.id, rs.title, rs.description, rs.suggested_by, rs.suggested_by_name, rs.suggested_at,
        rs.status, rs.reviewed_at, rs.reviewed_by,
        (SELECT COUNT(*)::int FROM reward_votes rv WHERE rv.suggestion_id = rs.id) AS computed_vote_count
       FROM reward_suggestions rs
       WHERE ${statusFilter}
       ORDER BY CASE WHEN rs.status = 'pending' THEN 0 ELSE 1 END,
                computed_vote_count DESC, rs.suggested_at DESC`
    );
    
    // Also get the current user's votes
    const userId = req.user?.id || '';
    const votesResult = await query(
      'SELECT suggestion_id FROM reward_votes WHERE user_id = $1',
      [userId]
    );
    const userVotes = new Set(votesResult.rows.map((r: any) => r.suggestion_id));
    const suggestions = result.rows.map((row: any) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      suggestedBy: row.suggested_by,
      suggestedByName: row.suggested_by_name,
      suggestedAt: row.suggested_at,
      status: row.status,
      reviewedAt: row.reviewed_at,
      reviewedBy: row.reviewed_by,
      voteCount: Number(row.computed_vote_count || 0),
      hasVoted: userVotes.has(row.id),
    }));
    res.json(suggestions);
  } catch (error: any) {
    console.error('Error in GET /api/reward-suggestions:', error?.message || error);
    res.status(500).json({ error: 'Failed to fetch suggestions' });
  }
});

// POST /api/reward-suggestions - Create a suggestion (any authenticated role)
app.post('/api/reward-suggestions', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureRewardsSchema();
    const { title, description } = req.body || {};
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Title is required' });
    }
    const id = crypto.randomUUID();
    const result = await query(
      `INSERT INTO reward_suggestions (id, title, description, suggested_by, suggested_by_name, status)
       VALUES ($1, $2, $3, $4, $5, 'pending') RETURNING *`,
      [id, String(title).trim(), String(description || '').trim() || null, req.user?.id || 'unknown', req.user?.name || 'Unknown']
    );
    const row = result.rows[0];
    res.status(201).json({
      id: row.id,
      title: row.title,
      description: row.description,
      suggestedBy: row.suggested_by,
      suggestedByName: row.suggested_by_name,
      suggestedAt: row.suggested_at,
      status: row.status,
      reviewedAt: row.reviewed_at,
      reviewedBy: row.reviewed_by,
      voteCount: 0,
      hasVoted: false,
    });
  } catch (error) {
    console.error('Error in POST /api/reward-suggestions:', error);
    res.status(500).json({ error: 'Failed to create suggestion' });
  }
});

// POST /api/reward-suggestions/:id/vote - Toggle vote on a suggestion
app.post('/api/reward-suggestions/:id/vote', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureRewardsSchema();
    const userId = req.user?.id || '';
    const suggestionId = req.params.id;
    // Check suggestion exists
    const check = await query('SELECT id FROM reward_suggestions WHERE id = $1', [suggestionId]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Suggestion not found' });
    }
    // Check if already voted
    const existing = await query(
      'SELECT id FROM reward_votes WHERE suggestion_id = $1 AND user_id = $2',
      [suggestionId, userId]
    );
    if (existing.rows.length > 0) {
      // Remove vote
      await query('DELETE FROM reward_votes WHERE suggestion_id = $1 AND user_id = $2', [suggestionId, userId]);
      const countResult = await query('SELECT COUNT(*)::int AS count FROM reward_votes WHERE suggestion_id = $1', [suggestionId]);
      res.json({ voted: false, voteCount: Number(countResult.rows[0].count) });
    } else {
      // Add vote
      await query(
        'INSERT INTO reward_votes (id, suggestion_id, user_id) VALUES ($1, $2, $3)',
        [crypto.randomUUID(), suggestionId, userId]
      );
      const countResult = await query('SELECT COUNT(*)::int AS count FROM reward_votes WHERE suggestion_id = $1', [suggestionId]);
      res.json({ voted: true, voteCount: Number(countResult.rows[0].count) });
    }
  } catch (error) {
    console.error('Error in POST /api/reward-suggestions/:id/vote:', error);
    res.status(500).json({ error: 'Failed to toggle vote' });
  }
});

// DELETE /api/reward-suggestions/:id - Delete a suggestion (snco or the person who suggested it)
app.delete('/api/reward-suggestions/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const suggestionId = req.params.id;
    const suggestion = await query('SELECT * FROM reward_suggestions WHERE id = $1', [suggestionId]);
    if (suggestion.rows.length === 0) {
      return res.status(404).json({ error: 'Suggestion not found' });
    }
    // Allow delete by the suggester or by snco
    if (suggestion.rows[0].suggested_by !== req.user?.id && req.user?.role !== 'snco') {
      return res.status(403).json({ error: 'Forbidden' });
    }
    await query('DELETE FROM reward_suggestions WHERE id = $1', [suggestionId]);
    res.json({ success: true });
  } catch (error) {
    console.error('Error in DELETE /api/reward-suggestions/:id:', error);
    res.status(500).json({ error: 'Failed to delete suggestion' });
  }
});

// PUT /api/reward-suggestions/:id/moderate - Accept or reject a suggestion (SNCO only)
app.put('/api/reward-suggestions/:id/moderate', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    // Only SNOs can moderate
    if (req.user?.role !== 'snco') {
      return res.status(403).json({ error: 'Only Flight Point Leads can moderate suggestions' });
    }
    
    await ensureRewardsSchema();
    const suggestionId = req.params.id;
    const { action } = req.body || {};
    
    if (!action || !['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Action must be "approve" or "reject"' });
    }
    
    // Check suggestion exists
    const suggestion = await query('SELECT * FROM reward_suggestions WHERE id = $1', [suggestionId]);
    if (suggestion.rows.length === 0) {
      return res.status(404).json({ error: 'Suggestion not found' });
    }
    
    if (action === 'reject') {
      // Delete the suggestion
      await query('DELETE FROM reward_suggestions WHERE id = $1', [suggestionId]);
      res.json({ success: true, action: 'rejected' });
    } else {
      // Approve the suggestion
      const result = await query(
        `UPDATE reward_suggestions 
         SET status = 'approved', reviewed_at = NOW(), reviewed_by = $1 
         WHERE id = $2 
         RETURNING *`,
        [req.user?.id || 'unknown', suggestionId]
      );
      
      const row = result.rows[0];
      res.json({
        success: true,
        action: 'approved',
        suggestion: {
          id: row.id,
          title: row.title,
          description: row.description,
          suggestedBy: row.suggested_by,
          suggestedByName: row.suggested_by_name,
          suggestedAt: row.suggested_at,
          status: row.status,
          reviewedAt: row.reviewed_at,
          reviewedBy: row.reviewed_by,
        }
      });
    }
  } catch (error) {
    console.error('Error in PUT /api/reward-suggestions/:id/moderate:', error);
    res.status(500).json({ error: 'Failed to moderate suggestion' });
  }
});

// Notifications stub endpoint (no notifications table yet — return empty)
app.get('/api/notifications', requireAuth, async (req: AuthRequest, res: Response) => {
  res.json([]);
});
app.post('/api/notifications/:id/read', requireAuth, async (req: AuthRequest, res: Response) => {
  res.json({ success: true });
});
app.post('/api/notifications/read-all', requireAuth, async (req: AuthRequest, res: Response) => {
  res.json({ success: true });
});

// Return totals only. Hidden tabs never expose their underlying figures.
app.get('/api/home', requireAuth, requireRole(['cadet']), async (req: AuthRequest, res) => {
  const user = req.user!;
  await ensureTicketsSchema();
  const summary = await query(
    `SELECT
      CASE WHEN $1 THEN (SELECT COALESCE(SUM(points), 0) FROM points WHERE LOWER(cadet_name) = LOWER($4)) END AS points,
      CASE WHEN $2 THEN (SELECT json_build_object('total', COUNT(*), 'present', COUNT(*) FILTER (WHERE status = 'present'))
                        FROM attendance WHERE LOWER(cadet_name) = LOWER($4)) END AS attendance,
      CASE WHEN $3 THEN (SELECT COUNT(*)::int FROM tickets WHERE status = 'open'
        AND (created_by_user_id = $5 OR (created_by_user_id IS NULL AND created_by = $6))) END AS tickets`,
    [!!user.cadetName && hasTabPermission(user, 'mypoints'), !!user.cadetName && hasTabPermission(user, 'myattendance'),
      hasTabPermission(user, 'tickets'), user.cadetName, user.id, user.name]
  );
  const row = summary.rows[0];
  res.json({ ...row, points: row.points === null ? null : Number(row.points) });
});

app.get('/api/my-attendance', requireAuth, requireAnyTab('myattendance'), async (req: AuthRequest, res) => {
  const result = await query(
    'SELECT * FROM attendance WHERE LOWER(cadet_name) = LOWER($1) ORDER BY date DESC NULLS LAST',
    [req.user?.cadetName || req.user?.name]
  );
  res.json(mapRowsToClient('attendance', result.rows));
});

app.get('/api/my-points', requireAuth, requireAnyTab('mypoints'), async (req: AuthRequest, res: Response) => {
  try {
    const cadetName = req.user?.cadetName || req.user?.name;
    if (typeof cadetName !== 'string' || !cadetName) {
      return res.status(400).json({ error: 'Missing name parameter' });
    }
    const result = await query(
      'SELECT * FROM points WHERE LOWER(cadet_name) = LOWER($1) ORDER BY date DESC NULLS LAST',
      [cadetName]
    );
    const points = result.rows.map((row: any) => ({
      id: row.id,
      cadetName: row.cadet_name,
      date: row.date,
      flight: row.flight,
      reason: row.reason,
      points: Number(row.points),
      type: row.type,
      givenBy: row.given_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
    const total = points.reduce((sum: number, p: any) => sum + (Number(p.points) || 0), 0);
    res.json({ points, total });
  } catch (error) {
    console.error('Error in GET /api/my-points:', error);
    res.status(500).json({ error: 'Failed to fetch points' });
  }
});

// ========== TICKETS ENDPOINTS ==========

let ticketsSchemaPromise: Promise<void> | undefined;
function ensureTicketsSchema() {
  ticketsSchemaPromise ??= (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS tickets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title VARCHAR NOT NULL,
        description TEXT,
        created_by VARCHAR NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    await query(`
      ALTER TABLE tickets
        ADD COLUMN IF NOT EXISTS assigned_to VARCHAR,
        ADD COLUMN IF NOT EXISTS status VARCHAR DEFAULT 'open',
        ADD COLUMN IF NOT EXISTS priority VARCHAR DEFAULT 'medium',
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS type VARCHAR DEFAULT 'Request',
        ADD COLUMN IF NOT EXISTS category VARCHAR DEFAULT 'Other',
        ADD COLUMN IF NOT EXISTS evidence_url TEXT,
        ADD COLUMN IF NOT EXISTS comments JSONB DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS created_by_user_id UUID
    `);
  })().catch(error => {
    ticketsSchemaPromise = undefined;
    throw error;
  });
  return ticketsSchemaPromise;
}

function canReviewTickets(user: UserJwtPayload) {
  return ['snco', 'admin', 'staff'].includes(user.role) && hasTabPermission(user, 'tickets');
}

function canReadTicket(user: UserJwtPayload, ticket: any) {
  return canReviewTickets(user) || (ticket.created_by_user_id
    ? ticket.created_by_user_id === user.id
    : ticket.created_by === user.name);
}

function safeEvidenceLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // Stored relative upload paths are handled by the authenticated evidence route.
  }
  return null;
}

function evidenceFilename(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/uploads/')) return null;
  const filename = value.slice('/uploads/'.length);
  const ext = path.extname(filename);
  return isUuid(path.basename(filename, ext)) && /^\.[a-z0-9]{1,10}$/i.test(ext) ? filename : null;
}

function mapTicket(row: any) {
  return {
    id: row.id,
    type: row.type || 'Request',
    category: row.category || row.title || 'Other',
    description: row.description,
    evidenceUrl: evidenceFilename(row.evidence_url) ? null : safeEvidenceLink(row.evidence_url),
    hasAttachment: !!evidenceFilename(row.evidence_url),
    createdBy: row.created_by,
    status: row.status || 'open',
    priority: row.priority || 'medium',
    comments: Array.isArray(row.comments) ? row.comments : (row.comments ? JSON.parse(row.comments) : []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// GET /api/tickets/debug — check table schema
app.get('/api/tickets/debug', requireAuth, requireRole(['snco', 'admin']), async (req, res) => {
  try {
    const cols = await query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'tickets' ORDER BY ordinal_position`);
    const count = await query('SELECT COUNT(*) FROM tickets');
    res.json({ columns: cols.rows, rowCount: count.rows[0].count });
  } catch (e: any) {
    res.json({ error: e.message });
  }
});

// GET /api/tickets — admins see all, cadets see their own
app.get('/api/tickets', requireAuth, requireAnyTab('tickets'), async (req: AuthRequest, res) => {
  await ensureTicketsSchema();
  const user = req.user!;
  const result = canReviewTickets(user)
    ? await query('SELECT * FROM tickets ORDER BY created_at DESC')
    : await query(
      'SELECT * FROM tickets WHERE created_by_user_id = $1 OR (created_by_user_id IS NULL AND created_by = $2) ORDER BY created_at DESC',
      [user.id, user.name]
    );
  res.json({ tickets: result.rows.map(mapTicket) });
});

app.get('/api/tickets/:id/evidence', requireAuth, requireAnyTab('tickets'), async (req: AuthRequest, res) => {
  if (!isUuid(req.params.id)) return res.sendStatus(404);
  await ensureTicketsSchema();
  const ticket = (await query('SELECT * FROM tickets WHERE id = $1', [req.params.id])).rows[0];
  if (!ticket || !canReadTicket(req.user!, ticket)) return res.sendStatus(404);
  const filename = evidenceFilename(ticket.evidence_url);
  if (!filename) return res.sendStatus(404);

  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(path.join(UPLOADS_DIR, filename), `ticket-evidence${path.extname(filename)}`, error => {
    if (error && !res.headersSent) res.status(404).json({ error: 'Evidence file unavailable' });
  });
});

app.post('/api/tickets', requireAuth, ticketLimiter, requireAnyTab('tickets'), parseTicketEvidence, async (req: AuthRequest, res) => {
  const user = req.user!;
  const { type = 'Request', category = 'Other', description, evidenceUrl } = req.body || {};
  if (typeof description !== 'string' || !description.trim() || description.length > 8000 ||
      typeof category !== 'string' || !category.trim() || category.length > 120 || !['Request', 'Issue'].includes(type)) {
    return res.status(400).json({ error: 'Enter a valid category and description' });
  }
  const link = evidenceUrl ? safeEvidenceLink(evidenceUrl) : null;
  if (!req.file && evidenceUrl && !link) return res.status(400).json({ error: 'Enter an HTTPS evidence link' });

  await ensureTicketsSchema();
  let filename: string | undefined;
  try {
    if (req.file) {
      filename = `${crypto.randomUUID()}${EVIDENCE_EXTENSIONS.get(req.file.mimetype)}`;
      await fs.promises.writeFile(path.join(UPLOADS_DIR, filename), req.file.buffer, { flag: 'wx' });
    }
    const result = await query(
      `INSERT INTO tickets (title, description, created_by, created_by_user_id, type, category, evidence_url)
       VALUES ($1, $2, $3, $4, $5, $1, $6) RETURNING *`,
      [category.trim(), description.trim(), user.name, user.id, type, filename ? `/uploads/${filename}` : link]
    );
    res.status(201).json({ ticket: mapTicket(result.rows[0]) });
  } catch (error) {
    if (filename) await fs.promises.unlink(path.join(UPLOADS_DIR, filename)).catch(() => {});
    throw error;
  }
});

app.put('/api/tickets/:id', requireAuth, ticketLimiter, requireAnyTab('tickets'), async (req: AuthRequest, res) => {
  const user = req.user!;
  const { id } = req.params;
  const { action, points, reason, comment } = req.body || {};
  if (!isUuid(id) || !['approve', 'reject', 'comment'].includes(action)) {
    return res.status(400).json({ error: 'Invalid ticket ID or action' });
  }
  if (action === 'comment' && (typeof comment !== 'string' || !comment.trim() || comment.length > 4000)) {
    return res.status(400).json({ error: 'Enter a comment of up to 4000 characters' });
  }
  if (action !== 'comment' && !canReviewTickets(user)) return res.status(403).json({ error: 'Forbidden' });

  await ensureTicketsSchema();
  const result = await inTransaction(async db => {
    const ticket = (await db.query('SELECT * FROM tickets WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!ticket || !canReadTicket(user, ticket)) return { status: 404, data: { error: 'Ticket not found' } };
    if (action !== 'comment' && (ticket.status || 'open') !== 'open') {
      return { status: 409, data: { error: 'This ticket has already been reviewed' } };
    }

    const reviewReason = typeof reason === 'string' ? reason.trim().slice(0, 1000) : '';
    const award = action === 'approve' && points != null ? Number(points) : 0;
    if (!Number.isFinite(award) || award < 0 || !Number.isInteger(award)) {
      return { status: 400, data: { error: 'Enter a valid whole number of points' } };
    }
    if (award > 0) {
      const cadets = await db.query(
        `SELECT c.name, c.flight, c.is_nco FROM cadets c
         WHERE (CASE WHEN $1::uuid IS NULL THEN LOWER(c.name) = LOWER($2)
           ELSE c.id = (SELECT cadet_id FROM app_users WHERE id = $1) END) LIMIT 2`,
        [ticket.created_by_user_id, ticket.created_by]
      );
      const cadet = cadets.rows[0];
      if (cadets.rows.length !== 1 || cadet.is_nco || cadet.flight.toLowerCase() === 'hq' || !checkPointsLimit(user, award).allowed) {
        return { status: 400, data: { error: 'The selected points or cadet are ineligible for this award' } };
      }
      await db.query(
        `INSERT INTO points (cadet_name, date, flight, reason, points, type, given_by)
         VALUES ($1, NOW(), $2, $3, $4, 'ticket', $5)`,
        [cadet.name, cadet.flight, reviewReason || `Ticket: ${ticket.category}`, award, user.name]
      );
    }
    const status = action === 'comment' ? ticket.status : action === 'approve' ? 'approved' : 'rejected';
    const message = action === 'comment' ? comment.trim()
      : `${action === 'approve' ? 'Approved' : 'Rejected'}${award ? ` (${award} points)` : ''}${reviewReason ? `. ${reviewReason}` : ''}`;
    const entry = { id: crypto.randomUUID(), author: user.name, text: message, createdAt: new Date().toISOString() };
    const updated = await db.query(
      `UPDATE tickets SET status = $1, updated_at = NOW(), comments = COALESCE(comments, '[]'::jsonb) || $2::jsonb
       WHERE id = $3 RETURNING *`,
      [status, JSON.stringify([entry]), id]
    );
    return { status: 200, data: { ticket: mapTicket(updated.rows[0]) } };
  });
  res.status(result.status).json(result.data);
});

app.delete('/api/tickets/:id', requireAuth, requireRole(['snco', 'admin']), async (req, res) => {
  try {
    await query('DELETE FROM tickets WHERE id = $1', [req.params.id]);
    res.json({ message: 'Ticket deleted' });
  } catch (error) {
    console.error('Error in DELETE /api/tickets/:id:', error);
    res.status(500).json({ error: 'Failed to delete ticket' });
  }
});

// ========== DEPLOY STATUS ENDPOINT ==========
const DEPLOY_STATUS_FILE = path.join(projectRoot, 'data', 'deploy-status.json');

app.get('/api/deploy-status', requireAuth, requireRole(['snco', 'admin']), async (req: AuthRequest, res: Response) => {
  try {
    if (!fs.existsSync(DEPLOY_STATUS_FILE)) {
      return res.json({ status: 'unknown', message: 'No deploy status file found. Auto-deploy may not have run yet.' });
    }
    const raw = fs.readFileSync(DEPLOY_STATUS_FILE, 'utf-8');
    const data = JSON.parse(raw);
    return res.json(data);
  } catch (error) {
    console.error('Error reading deploy status:', error);
    return res.json({ status: 'unknown', message: 'Failed to read deploy status' });
  }
});

// ========== ALERT TEST ENDPOINT (admin/snco only) ==========
// Triggers a controlled 500 error so email alert + server error log can be validated.
app.post('/api/test-error-alert', requireAuth, requireRole(['snco', 'admin']), (req: AuthRequest, _res: Response, next: NextFunction) => {
  const err: any = new Error(`Intentional test error triggered by ${req.user?.name || 'unknown'}`);
  err.statusCode = 500;
  next(err);
});

// SPA fallback - must be AFTER all API routes (static file serving moved above CORS middleware)
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }

  // Avoid rewriting sensitive-looking paths to index.html.
  if (/\/(?:\.[^/]+|\.git(?:\/|$)|\.env(?:\.|$)|server(?:\/|$)|package(?:-lock)?\.json$|tsconfig\.json$)/i.test(req.path)) {
    return res.status(404).send('Not found');
  }

  res.sendFile(path.join(__dirname, '../dist/index.html'));
});

// Global error handler - catches 5xx errors and notifies admins
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  const statusCode = err.statusCode || 500;
  const errorMsg = err.message || 'Internal Server Error';
  const stack = err.stack || '';
  const timestamp = new Date().toISOString();
  const endpoint = (req as any).path || req.url;
  const method = req.method;
  const user = (req as AuthRequest).user?.name || 'unknown';

  const errorLogEntry = [
    `[${timestamp}] ${statusCode} ${method} ${endpoint}`,
    `User: ${user}`,
    `IP: ${req.ip}`,
    `Error: ${errorMsg}`,
    `Stack:`,
    stack || '(no stack)',
    '---',
  ].join('\n');
  try {
    fs.appendFileSync(SERVER_ERROR_LOG_FILE, `${errorLogEntry}\n`);
  } catch (logErr) {
    console.error('Failed to write server error log file:', logErr);
  }

  // Log the error
  console.error(`[${timestamp}] Error (${statusCode}):`, errorMsg);
  if (stack) {
    console.error('Stack:', stack.split('\n').slice(0, 5).join('\n'));
  }

  // Send email alert for 5xx errors (skip CORS errors — caused by client/proxy behaviour, not server bugs)
  const isCorsError = errorMsg.includes('CORS') || errorMsg.includes('cross-origin');
  if (statusCode >= 500 && isEmailConfigured() && !isCorsError) {
    const emailBody = `
Website Error Alert
===================
Timestamp: ${timestamp}
Status: ${statusCode}
Error: ${errorMsg}
Endpoint: ${method} ${endpoint}
User: ${user}
IP: ${req.ip}

Stack Trace:
${stack.split('\n').slice(0, 10).join('\n')}
    `.trim();

    sendAlertEmail(`[Flight Points] Website Error: ${statusCode} ${errorMsg}`, emailBody).catch(e => {
      console.error('Failed to send error alert email:', e);
    });
  }

  // Return error response (don't expose stack to client in production)
  const clientMsg = process.env.NODE_ENV === 'production' 
    ? 'Internal server error. Admins have been notified.'
    : errorMsg;
  
  res.status(statusCode).json({ error: clientMsg });
});

// Start server
app.listen(PORT, process.env.FLIGHT_POINTS_HOST || '0.0.0.0', () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log('Security: helmet enabled, auth enforced on data endpoints, upload restrictions active');
  // Warm up role defaults cache
  loadRoleDefaults().catch((err) => console.error('Failed to load role defaults cache:', err));
});