# Flight Points server update

## First rollout

Use a quiet period. The Windows scheduled task owns deployment. The PM2 workflow is now manual. GitHub checks build a disposable copy without deploying it.

1. In the panel, check Git & Deploy for the latest commit and Logs for a successful deployment. If the scheduled watcher has already deployed this revision, skip the manual build. Avoid the old Pull button because its running code resets local edits.
2. If an update is needed, check that the watcher is idle and review Git status for server edits. Preserve any local changes. In Command Center run `git pull --ff-only origin main` from the project directory. Stop on a conflict. Do not discard files to get past a conflict.
3. Under Git & Deploy select Full Deploy once. The new script runs even at the latest commit. Check the output for successful tests, publication, API restart and a healthy response. If a timeout occurs, check the deploy log before retrying.
4. Restart the panel using Panel only and unlock it again. Under System check the auto-deploy task. When no deployment is active, restart an old watcher once to pick up the new script. Enable it if disabled and select Run if Ready. The watcher should stay Running. Leave the tunnel alone.
5. Confirm the scheduled task and panel use the same database, uploads directory and backup location. The backup reads the project .env.local and respects process settings. If the API has service specific overrides, align them first. The backup task needs Node, dotenv and matching PostgreSQL client tools. Confirm that only authorised operators can read backups and that the directory is outside the served site. Keep a second protected copy off the server.
6. In Database select Run Backup Now. Load Backup Files and look for a dump, ZIP and manifest with the same timestamp. Check the upload count against expectations. A partial file without a manifest indicates an unfinished set. Under System enable weekly-backup, run it once under its scheduled identity and confirm a second complete set and the next Sunday run. Existing schedules are unchanged. The installer defaults to Sunday at 03:00 server time.
7. Confirm production access settings with the operator. Check Cloudflare access to the panel, operator MFA, Windows service identities, database permissions and the shared device sign out policy. No Cloudflare, database grants, login durations or server accounts are changed by this release.

## Recovery and retention

The dump and ZIP are made sequentially. Use a quiet period and verify restored attachments. Compare SHA256 hashes with the accompanying manifest. Restore only to a new empty database on an isolated recovery host using pg_restore with exit on error, no owner and no privileges. Extract the ZIP into a new empty uploads folder. Keep the recovery instance disconnected from email and production. Check record counts, evidence ownership and sample files before making any production recovery decision.

For a synthetic exercise, run the following from a development checkout with dependencies installed and PostgreSQL tools available. Supply the installed bin directories. The drill starts a temporary loopback database on port 55481 and stops it in a finally block.

```powershell
powershell.exe -NoProfile -File .\tests\backup-restore.ps1 -ServerBin "C:\Program Files\PostgreSQL\17\bin" -ClientBin "C:\Program Files\PostgreSQL\17\bin"
```

The existing 30 day backup rotation now targets complete sets produced by the new script. Review older backups and incomplete sets separately. Check storage regularly, including old site assets retained for users with open tabs.

In Command Center select Ticket retention report (read only) for aggregate ticket and attachment counts by creation year and status. Review record types and retention periods with the squadron data owner before automating deletion. The previous empty monthly job was retired. No ticket deletion is scheduled.

Run npm run test:security in development to repeat the six role and demo tests. The Windows deployment runs them before publishing. A failed build leaves the existing entry page available. A pending deployment retries after 30 minutes or on a newer commit. If a health check fails after a manual pull, the previous commit may no longer be available to the script for automatic rollback. Review the log and last known good revision before retrying.
