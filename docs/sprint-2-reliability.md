# Publication, reporting and retention

## What changes for creators

After a lost publish or pause response the editor checks the owner-only publication endpoint. That read compares the saved public snapshot with the reviewed draft. If the read fails, use **Check live status**. It does not publish or pause again. Another editor can still change the live state after that check.

Use **Archive quiz** to close the public link and keep the draft, responses, contacts and private report links. Existing participants can finish. Experiments using the quiz cannot assign new visitors. The **Archived** filter includes a link to the report. **Restore draft** leaves the public link closed until you publish.

**Delete permanently** requires an archived quiz and its title. Export anything you need first. The client sends successive bounded deletion requests. Closing the window can interrupt deletion. Refresh the archive and choose **Resume deletion** to finish. Once deletion starts, restore is disabled. Public creator assets, experiment snapshots, delivery receipts, deletion markers and external copies are outside the participant data cleanup. This feature does not recover records from quizzes deleted before archiving was available.

## API compatibility and operations

- A plain DELETE to the quiz endpoint now archives it. Clients must not assume the ID is free for reuse. Dashboard archive and restore requests use PATCH with the displayed revision. Permanent removal requires an explicit deletion mode, title and archive timestamp.
- The reports and contacts screens request 25 rows at a time through the workspace-scoped report endpoint. Search terms stay in the request body. CSV exports use the full matching selection. Legacy submission and contact list endpoints remain available for existing clients.
- Storage uses ordered record IDs for cursor paging and continues until an empty page, even when the provider returns shorter pages. The reports overview requests only form IDs and timestamps for the quizzes displayed. Filters, exact totals and advanced contact facets can still require scanning matching records. Large exports still use server memory. Local file storage has no database indexes.
- The new indexes at the end of [supabase.sql](../database/supabase.sql) are performance improvements for hosted storage. They have not been applied by this work.
- See [integrations](integrations.md) for worker limits and retry health. After rollout the UI needs a successful authenticated worker run before it can show a verified timestamp. A successful worker run does not guarantee every delivery succeeded.

## Local verification

Run `npm run test:reporting-reliability` for the focused storage, API and worker checks. Use `npm run test:browser-reporting-reliability` with an isolated local app, a loopback TEST_BASE_URL, the server's disposable HEYQUIZ_DATA_DIR, and a temporary ARTIFACT_DIR. Use synthetic data with cloud storage and external integrations disabled. The browser suite creates, archives and permanently removes test fixtures.
