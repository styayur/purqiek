# Compatibility and migration

The [archive guide](../../engineering/archive.md) describes the IndexedDB v1 to v2 migration, request allowlist and export behavior. Save original downloads before upgrading an existing profile. An aborted upgrade rolls back. The previous reader cannot open a successfully upgraded database. Previously overwritten versions cannot be recovered. Unlinked legacy data is kept apart from normal projections. No profile from a real user was opened.

Resource IDs can change during migration. Use the remapped references, never the display URL or array index. Conflicting bodies are separate. Two inline calendars with identical text can represent one content identity. A changed inline text has no stable network address and gets a new identity. The original metadata-only contract remains readable and the canonical schema is unchanged.

The browser requires user invocation on the active page. A discovered link can remain unread. Reviewed ICS excludes incomplete or unrepresentable records. The feed list does not grant access. Raw downloads can contain private data. Clearing the collection cannot recall a downloaded file.

Verified on Windows with the installed Google Chrome channel and separately Playwright Chromium. See [invocation evidence](evidence/chrome/report.json) and [browser checks](evidence/checks.txt). Edge, a manual toolbar interaction, store installation, browser-policy variants, actual power interruption, and a deployed v1.0.0 upgrade are NOT_TESTED. No claim of Edge support is made. No public Zakruor v1.0.0 package has been pinned.
