# Flight Points security review

30 December 2026 · commit `39aaa3f` · Node 24.12.0 on Windows

The local checks passed. Recovery and data retention still need attention. This review used fictional accounts on a temporary development API and PostgreSQL database. No production data was copied and no production settings were changed.

## Follow up changes

The findings below describe the original revision. The follow up adds matching uploads and database backups, a synthetic restore drill and a read only ticket retention report. The recovery drill passed with PostgreSQL 17.12. Confirm production settings using the [server rollout guide](server-rollout.md).

## Priorities for the site owner

1. Verify recovery before relying on scheduled backups. The last panel view showed weekly backup disabled. That view may be stale. Confirm the task state and last successful backup directly on the server. Check for any separate backup provider before changing the schedule.
2. Include ticket attachments in the recovery plan. In `server-backup.ps1`, database backup is enabled and file backup is disabled. The file source paths are examples. The API stores attachments under the configured data directory in `uploads` and saves references in PostgreSQL. Restoring the database alone would leave those files out. Keep both backups protected and restrict access to authorised operators.
3. Prove a restore in an isolated environment. Restore a matching database dump and file snapshot, compare record counts, open a sample ticket as its owner and confirm the file matches. Record the backup date, restore duration and result. No production restore was attempted.
4. Review the retention policy before enabling any cleanup. In `.github/workflows/retention-cleanup.yml` both required values are explicitly blank, so the job exits before cleanup. The referenced route has no corresponding handler in the checked server source. Agree what to retain, include attachment handling, and verify a preview of affected records before authorising deletion.

## Evidence

| Check | Observed result | Scope |
| --- | --- | --- |
| Dependency audit | 0 known vulnerabilities reported. Registry signatures verified for 472 packages and attestations for 87. | Local npm dependency tree at review time |
| TypeScript | Passed with no output | Project type check |
| API regression | 48 HTTP checks passed | Fictional accounts, protected pages, points totals, flight changes, attendance edits, ticket ownership, attachment downloads and repeat approvals |
| Simultaneous register submission | Four requests sharing a request ID produced one creation, three replays and one attendance award. Removing the test register restored the starting total. | One register and one test group |
| Concurrent use | 100 fictional cadets completed 500 requests in 1.496 seconds. Home and leaderboard totals matched the fixture. | Local synthetic workload, no production capacity estimate |
| Role permissions | Default allowed actions matched expectations for cadet, presentation, staff and point giver. A staff override stayed scoped to one calculation. | Shared permission helper. Individual account overrides still need owner review. |
| Demo isolation | All three roles used demo identities. An award followed the user across roles and disappeared in a fresh demo. No fetch calls occurred in the tested methods. | Session module only |
| Login policy | In memory, the fifth failure locked the fictional account, a separate account remained unaffected, and the lock expired after 15 simulated minutes. Clearing the counter reset the delay. | Isolated policy functions with a simulated clock. No password guessing. |
| Authentication settings | Source uses bcrypt cost 10 for account creation, seven day login tokens and a ten minute admin safeguard token. | Configuration review only. Review whether seven days suits shared devices. |
| Response headers | CSP, HSTS, frame options, content type protection and referrer policy were present. | Local API health response only |
| File hygiene | No tracked environment files or files ending in .pem, .key, .pfx or .dump matched. No bearer or JSON password pattern matched in the single local fixture log checked. | Current tracked filenames and a limited log sample. No repository history or production logs examined. |

## Repeatable checks

Run in the project directory with development dependencies installed.

```powershell
node --import tsx --test tests/security.test.mjs
npm.cmd audit --include=dev
npm.cmd audit signatures
node_modules\.bin\tsc.cmd --noEmit --incremental false
```

The committed application code was unchanged. The new test file contains six permission and demo tests. The separate API, concurrency and login counter runs used temporary local fixtures and are outside this six test suite. Keep fixture runs isolated from live data.

## Remaining assurance work

Confirm production database permissions, Windows service identities, panel access controls, Cloudflare configuration, backup encryption and restore history with the server administrator. Review account recovery, session revocation on shared devices and access to stored personal information. Arrange an independent assessment against the [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/) before treating this as a complete security review.
