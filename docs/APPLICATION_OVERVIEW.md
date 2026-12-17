# Cardi — application overview and scope

Last reviewed: **17 December 2026**. This document describes the repository's
current implementation and product decisions. Read it before exploring the
whole repository. For a new task, inspect the relevant files and changes since
this review; this document is not a guarantee that every deployment is healthy.

## 1. What Cardi does

Cardi is a multi-vendor workspace for customer conversations, AI-assisted sales
research, posting drafts, WhatsApp transaction summaries, and attendance.
The primary POC uses simulated provider accounts and customers, signed HTTP
webhooks, real Vertex AI responses, PostgreSQL persistence, and Socket.IO updates.
Each user belongs to one vendor. All private workspace data is scoped to that vendor.

The interface is primarily Indonesian, with a dark Cardi theme and green
accents. **Dashboard is the default home**, followed by Chat, Market Research,
Blast, Summary, Absensi, Integrasi, and Simulasi. The desktop sidebar collapses
to icons; mobile navigation scrolls horizontally.

## 2. Agreed product behavior

- Registration has two steps. Personalization requires username, password,
  business name, products/business description, address, and email. Onboard
  offers WhatsApp, Instagram, and Shopee; users can connect later. Existing
  accounts do not have to repeat registration.
- **Chat status and pipeline stage are independent.** Taking over a chat pauses
  its bot. Returning to bot mode is explicit. Only an admin marks a conversation
  complete. An incoming message reopens a completed conversation.
- A manually moved pipeline card retains its stage until **Kembalikan ke AI**.
  AI suggestions cannot overwrite a manual stage.
- Customer simulation must enter through webhooks and appear without refreshing.
  Bot messages must come from Vertex, not hard-coded demo responses.
- Research is real discovery. Never populate invented social posts, contacts,
  purchase intentions, or successful Blast deliveries as real results.
- Invoice classification is advisory. Vendors can correct direction and validate
  results; extracted amounts do not prove that payment happened.

### Status vocabulary

| Area | Stored values | Meaning |
| --- | --- | --- |
| Chat | `BOT`, `HUMAN`, `COMPLETED` | Otomatis, Perlu dilayani, Selesai |
| Pipeline | `NEW_LEAD`, `CONTACTED`, `NEEDS_IDENTIFIED`, `PROPOSAL`, `NEGOTIATION`, `WON`, `LOST` | Lead baru → Terhubung → Kebutuhan jelas → Penawaran → Negosiasi → Berhasil / Tidak lanjut |
| Blast | `NOT_PROGRESSED`, `IN_PROGRESS`, `DONE` | Not started, draft/work underway, vendor-confirmed completion |
| Transaction direction | `INPUT`, `OUTPUT`, `UNKNOWN` | Sales/income, purchases/expense, needs review |
| Transaction validation | `UNREVIEWED`, `CORRECT`, `INCORRECT` | Vendor review decision |
| Simulation callback | `PENDING`, `PROCESSING`, `REPLIED`, `PAUSED`, `SUPERSEDED`, `FAILED` | Queued, working, replied, admin owns chat, newer state replaced job, failure |

## 3. Feature map

| Feature | Current behavior | Main files |
| --- | --- | --- |
| Registration/login | Mandatory profile fields, password hashing, cookie session, optional onboarding, logout | `backend/src/auth.controller.ts`, `session.ts`; `frontend/app/page.tsx`, `onboarding.tsx` |
| Dashboard | Conversation categories with counts and inline chat list; first 5 with show more; open chat; pipeline drag, keyboard arrows and tap buttons; manual stage protection | `frontend/app/dashboard.tsx`; `backend/src/conversation.controller.ts` |
| Chat | Search, channel/status filters, message history and images, admin takeover/reply, complete/resume, callback state/retry | `frontend/app/dashboard.tsx`, `inbox.tsx`; `backend/src/conversation.controller.ts` |
| Market Research | Objective discussion, products, seed keywords, goal, region, hashtags, platforms, interval; AI expands queries and assesses public post evidence | `frontend/app/research.tsx`; `backend/src/research.ts`, `research-sources.ts`, `workspace-ai.ts` |
| Blast | Research result → draft with AI → vendor edits/copies → opens source platform → vendor feedback and Done | `frontend/app/research.tsx`; result routes in `backend/src/research.ts` |
| Summary | WhatsApp text/image invoice extraction, date and review filters, income/expense/unknown, direction correction, validation, link to original chat | `frontend/app/summary.tsx`; `backend/src/summary.ts` |
| Absensi | WhatsApp groups, members, daily WIB report, pending/review reasons; demo invitations enroll consenting users | `frontend/app/attendance.tsx`, `simulation/join/[token]/page.tsx`; `backend/src/attendance/`, `simulation/simulation.controller.ts` |
| Integrasi | Existing Meta connection UI and server exchanges; separate demo connection buttons; Shopee demo | `frontend/app/onboarding.tsx`, `attendance.tsx`, `meta/instagram/callback/page.tsx`; `backend/src/attendance/attendance.controller.ts`, `inbox.controller.ts` |
| Simulasi | Per-channel account selector, customer identity/name, text/image input, signed callback dispatch, live preview and actual Vertex response | `frontend/app/simulation.tsx`; `backend/src/simulation/` |

### Market Research scope

The current discovery source is **Vertex AI with Google Search grounding**,
not a logged-in crawler for Instagram, Facebook, or Threads.

1. AI uses vendor products and the objective to expand keywords, use cases,
   customer segments, and search intent.
2. The worker searches three angles per selected platform.
3. Only supported, canonical post/reel/thread permalinks with individually
   attributed evidence qualify. Profile pages, hashtag feeds, generic group
   pages, unrelated sites, and unsupported claims are excluded.
4. Results include relevance, evidence, uncertainty, prospect type, score, and
   a suggested approach. A score is not a purchase probability.
5. Repeated discovery deduplicates URLs and preserves vendor drafts/status.

Private or unindexed posts are unavailable. Zero qualifying results is possible
even when search succeeds. This does not fulfill unrestricted platform crawling
or comprehensive community discovery. Scheduled runs require the backend to stay on.

### Scope boundaries: do not describe these as shipped

- **Real provider outbound chat:** admin replies and bot handling currently work
  for simulation accounts. Live provider reply routes are not implemented.
- **Shopee production integration:** requires approved partner credentials and
  implementation. The local callback envelope is not a verified Shopee API contract.
- **Automatic Blast publication/DM:** not implemented. Posting is manual on the
  source platform; Done records vendor feedback, not provider delivery confirmation.
- **Attendance identity verification in simulation:** no face verification.
  Demo events remain `REVIEW / SIMULATION_NO_FACE_VERIFICATION`; enrollment is not
  proof of identity and does not join a real WhatsApp group.
- **Real attendance:** depends on Meta Groups capability, provider media access,
  Vertex intent classification, enrolled reference photos, and a separately
  deployed face-matching service. Manual attendance approval/reminders are pending.
- **Accounting:** Summary is not a payment ledger. The same invoice sent as a
  different message needs review; message retry deduplication is not invoice deduplication.
- **Meta review/live delivery:** code presence does not mean Meta has approved
  the app, granted permissions, or delivered production events.

## 4. Architecture and data flow

```text
Browser (Next.js / React / Tailwind)
  /api/* ──rewrite──> NestJS API (routes have no /api prefix)
  /realtime ────────> Socket.IO (session + allowed Origin)
                         │
                         ├─ Prisma → PostgreSQL
                         └─ workers → Vertex AI / provider services
```

Simulation onboarding/message buttons call authenticated `/simulation/*` routes.
The backend creates a provider-shaped payload, signs its exact JSON bytes, and
performs a local HTTP POST to `/simulation/webhooks/*`. The webhook checks the
signature, authenticated vendor, demo account, payload and message ID, then
persists the message, conversation, and callback job in a transaction.

The simulation worker claims a job, calls Vertex, and stores the response only
if the conversation revision/ownership still allows it. Taking over or a newer
message prevents an obsolete bot reply. Workspace notifications tell the client
to refetch vendor-scoped resources. Reconnect/visibility changes recover missed updates.

WhatsApp inbound messages also queue Summary analysis, including messages in a
chat currently handled by an admin. Real Meta callbacks use their own signature
checks and account lookup, independently of the simulation secret.

### Database map

| Models | Purpose / important relationship |
| --- | --- |
| `Vendor`, `User`, `Session` | Tenant, login identity, hashed expiring session token |
| `Connection` | Vendor/provider account; `isSimulation` separates demo and live; encrypted live tokens |
| `Conversation`, `Message` | Thread state, revision, pipeline override; message unique by connection + external ID |
| `WhatsAppCallback` | Incoming WhatsApp message payload, sender, recipient, business ID, creation time |
| `SimulationCallback` | Stored payload and bot-job lifecycle, unique message association |
| `WhatsAppGroup`, `AttendanceMember`, `AttendanceEvent` | Group setup, enrollment, arrival/departure processing and review |
| `ResearchObjective`, `ResearchMessage`, `ResearchResult` | Objective/config/history, search evidence, discovered URLs and Blast drafts |
| `TransactionReview` | One analysis per WhatsApp message, extracted items/amount/direction and vendor validation |

Schema: `backend/prisma/schema.prisma`. Changes must use versioned migrations.
Do not write unscoped queries for workspace features. Session and provider secrets
must not enter Git, browser bundles, screenshots, or documentation.

## 5. Runtime and configuration

Run commands from the repository root with **Node 24+**.

| Service | Local address |
| --- | --- |
| Frontend | `http://localhost:3000` |
| Backend | `http://127.0.0.1:3001` |
| Docker PostgreSQL | `127.0.0.1:55432`, database `cardi`; credentials from local env/Compose |
| Public testing domain requested for this workspace | `https://frenzy-autistic-awkward.ngrok-free.dev` (only available while its tunnel runs) |

```sh
npm run dev:simulation        # setup demo env/Postman, Postgres, Prisma, app/tunnel
npm run dev:ngrok             # Postgres, Prisma, ngrok, frontend + backend
npm run dev                  # frontend + backend only; database must already run
npm run db:generate -w @cardi/backend
npm run db:deploy -w @cardi/backend
npm run build
```

`compose.yaml` preserves database data in the named `cardi_db` volume. Startup
scripts handle Docker privilege checks; sudo may require the user's password.
Do not delete the volume to repair network problems. `scripts/dev-ngrok.sh`
contains stale-container/network repair and prints the public URL.

Backend configuration lives in `backend/.env`, frontend public settings in
`frontend/.env.local`. Start from the corresponding `.env.example` files.

| Settings | Role |
| --- | --- |
| `DATABASE_URL`, `PORT` | Database/runtime |
| `APP_ORIGIN` | Comma-separated exact browser origins, including the current ngrok origin; controls mutation and socket access |
| `CARDI_ENCRYPTION_KEY` | Encrypt provider credentials/reference photos |
| `META_APP_ID`, `META_APP_SECRET`, optional `INSTAGRAM_APP_SECRET` | Provider token exchange and webhook signature validation |
| `META_WEBHOOK_VERIFY_TOKEN` | Meta verification handshake; distinct from the app secret |
| `CARDI_SIMULATION_ENABLED`, `CARDI_SIMULATION_SECRET`, `CARDI_SIMULATION_ORIGIN` | Local demo routes, signing and invitation URLs; demo routes disabled in production |
| `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_APPLICATION_CREDENTIALS` / ADC | Existing Askoo Google credentials used server-side |
| `VERTEX_SIMULATION_MODEL`, `VERTEX_WORKSPACE_MODEL` | Bot and research/invoice models; research needs grounding support |
| `VERTEX_ATTENDANCE_MODEL`, `FACE_MATCH_URL` | Real attendance dependencies |
| `API_URL`, `NEXT_PUBLIC_META_*` | Frontend rewrite target and public Meta app/config IDs; never place secrets in `NEXT_PUBLIC_*` |

### Meta URLs for the requested ngrok domain

- WhatsApp callback: `https://frenzy-autistic-awkward.ngrok-free.dev/api/webhooks/whatsapp`
- Instagram callback: `https://frenzy-autistic-awkward.ngrok-free.dev/api/webhooks/instagram`
- Instagram redirect: `https://frenzy-autistic-awkward.ngrok-free.dev/meta/instagram/callback`

Use the current `META_WEBHOOK_VERIFY_TOKEN` value from the local backend env in
Meta's verify-token field. A verification GET is not a customer message and does
not insert `WhatsAppCallback`. POST processing validates `X-Hub-Signature-256`
using the app secret over the raw body. Unlinked accounts, status-only events,
and duplicate message deliveries do not create new incoming-message rows.

## 6. Populate the `kenniskiu` POC

With the existing local database and API running:

```sh
npm run simulation:populate
```

Implementation: `scripts/populate-simulation.cjs`. Defaults to existing username
`kenniskiu`; does not create/reset that login or modify its business profile.
It creates separate **Demo** accounts and labeled contacts:

- Three demo channels and nine customer conversations covering all seven
  pipeline stages and all three chat statuses.
- Actual signed webhook inputs and real Vertex responses.
- Two WhatsApp invoice examples: supplier purchase text and sales invoice image.
- One attendance group, two members enrolled through the invite endpoint, and
  simulated attendance events requiring review.
- A configured research objective. Discovery stays manual; no fabricated leads
  or Blast outcomes are inserted.

It uses a temporary session and removes it afterward. IDs are deterministic;
reruns reuse existing messages/connections and preserve manual chat edits.
Existing expired invitations are not silently replaced. Vertex-dependent bot
or invoice failures are reported with a nonzero exit status and remain visible
for retry in the app; rerunning does not silently reprocess a failed callback.
Inspect the output and callback/Summary status before treating every AI example
as ready. Bot and invoice work uses Vertex and can incur normal service charges.

Overrides for a separate **local** test database/API: `DATABASE_URL`,
`CARDI_POPULATE_BASE`, `CARDI_POPULATE_USER`, `CARDI_POPULATE_ORIGIN`.
Production mode and nonlocal API/database hosts are refused.

## 7. Verification and remaining work

See [FEATURE_REVIEW.md](FEATURE_REVIEW.md) for dated test evidence, UX findings,
and checks blocked by runtime or provider access. Read this overview first for
scope; use the review to distinguish implemented behavior from verified behavior.

Useful checks (live checks create disposable vendors and make real Vertex calls):

```sh
npm run build
node --test backend/test/*.cjs
node scripts/check-simulation.cjs
node scripts/check-simulation-live.cjs
CARDI_CHECK_RESEARCH_LIVE=false node scripts/check-workspace-live.cjs
node scripts/check-research-live.cjs
node scripts/check-populate-live.cjs
CARDI_PLAYWRIGHT_MODULE=/path/to/playwright node scripts/check-ui.cjs
```

The browser check needs Chromium/Playwright. Screenshots go to
`/tmp/cardi-ui-review`. Source discovery evidence goes to
`/tmp/cardi-research-live-result.json`. Public search checks can fail when no
eligible posts are indexed; do not replace them with invented results.

## 8. Guidance for future changes

1. Read this document and relevant `AGENTS.md` files, then inspect the files in
   the feature map. Preserve unrelated uncommitted work.
2. Keep chat status independent from pipeline. Check vendor ownership, revisions,
   callback retries, and bot takeover races for any conversation change.
3. Treat external messages, invoice images and discovered content as untrusted
   inputs to AI. Never present uncertain inference as verified payment or identity.
4. Keep fixture data visibly labeled. Test destructive/edge cases with disposable
   vendors, not the populated `kenniskiu` account.
5. Update this overview when scope, routes, state rules, or setup changes. Update
   the dated review when tests establish new evidence. Recheck only affected areas
   and necessary regressions, rather than repeating a whole-repo exploration.
