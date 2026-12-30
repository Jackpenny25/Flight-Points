# Copilot Context Index

Purpose: Extended handover context for complex tasks.
Do not read this by default. Open only when normal instructions are insufficient.

## Fast Load Order (cheap -> deep)
1. 00-usage.md
2. 00-project-overview.md
3. 10-system-profile.md
4. 60-open-items-and-handover.md
5. 20-operations-runbook.md
6. 30-api-db-reference.md
7. 40-security-history-and-decisions.md
8. 50-feature-behavior.md

## What each file contains
- 00-usage.md: Rules for when to open this pack.
- 00-project-overview.md: Comprehensive repository-safe product, architecture, feature, API, security, deployment, and handover overview.
- 10-system-profile.md: Stack, hosting, env, roles, high-level architecture.
- 20-operations-runbook.md: Deploy, monitoring, alerts, scheduled tasks, troubleshooting.
- 30-api-db-reference.md: API patterns, key endpoints, table map.
- 40-security-history-and-decisions.md: Security hardening and rationale timeline.
- 50-feature-behavior.md: Product behavior details by module.
- 60-open-items-and-handover.md: Remaining server-side actions, pitfalls, and validation checklist.

## Maintenance
- Keep concise; append only important facts.
- Prefer updating existing sections over adding new files.
- Never include secrets, credentials, or private tokens.

## Last Updated
- 2026-12-30: Added comprehensive project overview covering product modules, permissions, API/data model, security, deployment, panel operations, validation, and repository rules.
- 2026-03-18: Per-account permission overrides added (tabs + actions), with backend enforcement and dashboard/nav integration.
