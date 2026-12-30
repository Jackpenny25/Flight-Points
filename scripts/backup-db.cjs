const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');

function backup(dump, output) {
  const root = path.resolve(__dirname, '..');
  const config = dotenv.parse(fs.readFileSync(path.join(root, '.env.local')));
  const url = new URL(process.env.DATABASE_URL || config.DATABASE_URL);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname ||
      !url.username || url.pathname.length < 2) throw Error('Invalid database configuration');
  const uploads = path.resolve(root, process.env.FLIGHT_POINTS_DATA_DIR ||
    config.FLIGHT_POINTS_DATA_DIR || 'data', 'uploads');
  if (!fs.statSync(uploads).isDirectory()) throw Error('Missing uploads directory');

  // Keep credentials out of process arguments, log files and PowerShell output.
  const env = { ...process.env, PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)) };
  const params = { sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT',
    sslkey: 'PGSSLKEY', connect_timeout: 'PGCONNECT_TIMEOUT', options: 'PGOPTIONS' };
  if (!env.PGSSLMODE && config.PGSSLMODE) env.PGSSLMODE = config.PGSSLMODE;
  for (const [key, value] of url.searchParams) {
    if (!Object.hasOwn(params, key)) throw Error('Unsupported database option');
    env[params[key]] = value;
  }
  const run = (exe, args) => {
    const result = spawnSync(exe, args, { env, windowsHide: true, stdio: 'ignore' });
    if (result.status !== 0) throw Error('PostgreSQL tool failed');
  };
  run(dump, ['--no-password', '--format=custom', '--file', output, '--no-owner', '--no-privileges']);
  if (!fs.statSync(output).size) throw Error('Empty backup');
  run(path.join(path.dirname(dump), 'pg_restore.exe'), ['--list', output]);
  process.stdout.write(uploads);
}

try {
  backup(...process.argv.slice(2));
} catch {
  console.error('Backup failed. Check database settings, uploads path and matching pg_dump and pg_restore tools.');
  process.exitCode = 1;
}
