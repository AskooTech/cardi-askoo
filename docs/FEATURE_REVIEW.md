# Feature review — 16 December 2026

Product scope and navigation: [APPLICATION_OVERVIEW.md](APPLICATION_OVERVIEW.md).

This review distinguishes code inspection, automated checks, and live provider
behavior. It does not certify a production deployment or Meta approval.

## Environment

The normal Docker PostgreSQL database at port 55432 was stopped. Docker socket
access was denied and sudo required the user's password. Tests therefore use
an isolated PostgreSQL 16 database (`cardi_review`, port 55433), with all nine
Prisma migrations applied. The review API runs on port 3302 and the local frontend
on port 3000. Existing vendor data and passwords are not altered.

## Results

| Check | Result |
| --- | --- |
| Backend and frontend builds | Passed |
| Backend regression tests | Initial eight tests pass; additional demo/error checks being run |
| Postman/payload checks | Passed: channel payloads, tampering, echo rejection, disabled/production guard, script syntax |
| Registration/onboarding | Passed API and browser: required fields, optional onboarding, three signed webhook connections |
| Chat / pipeline | Passed live API: three actual Vertex channel replies, manual pipeline retained, takeover, admin reply deduplication, complete/resume, filters and cross-vendor isolation |
| Summary | Passed live: actual text/image extraction with expected purchase/sales totals, scoped review, stale revision rejection, chat links |
| Realtime | Passed HTTP/socket integration and live session checks; browser simulation received updates |
| Blast | First live attempt reached Vertex capacity error (429); retry pending |
| Research | Objective discussion passed; live post discovery pending |
| Browser UX | Desktop registration/chat inspected; full mobile/research pass pending |
| Demo population | New repeatable script under live validation with a disposable vendor |
| Existing `kenniskiu` data | Not populated: normal Docker database not available |
| Real Meta / Shopee / face verification | Not verified; provider dependencies remain outside the local simulation check |

## Fixes made during review

- Updated the Instagram regression mock for transactional message storage and
  added an assertion that a delivery retry does not update the thread twice.
- Research discussion now scrolls when the initial editor actually mounts.
- Pipeline retains drag-and-drop, with tap buttons for touch users; nested
  buttons no longer accidentally trigger keyboard stage moves. Columns refresh
  after mutations even if a socket notification is missed.
- Added explicit accessible names to collapsed sidebar buttons and expanded state
  to the toggle. Reserved consistent select-chevron padding.
- Demo group creation routes to simulation instead of requiring a live Meta token.
  Attendance data subscribes to workspace updates; public invite enrollment sends
  a vendor-scoped notification. Simulation review reason is readable Indonesian.
- Simulator has an account selector so seeded demo accounts are usable even when
  other demo connections already exist on the same channel.
- Vertex SDK errors become safe, actionable 503 responses, including capacity
  guidance for 429. SDK request objects do not reach Nest's exception logger.
- Corrected the example database port to match Compose (55432).
- Live check scripts respect explicitly supplied environment overrides, allowing
  isolated test databases without editing the developer's `.env`.

## Remaining boundaries

See the overview's scope boundaries for live outbound messages, production Shopee,
manual Blast posting, real attendance dependencies, and grounded research coverage.
Do not label those features production-ready based on simulation success.

The normal workspace still needs its database started before applying migrations,
running live checks there, or populating the existing account:

```sh
sudo docker compose up -d postgres
npm run dev:simulation
# In another terminal, after startup:
npm run simulation:populate
```

No database volume was removed, no customer-facing message was sent, and no social
post was published during this review.
