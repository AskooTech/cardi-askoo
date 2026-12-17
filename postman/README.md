# Cardi local simulation

The local configuration has been generated from Askoo (`../botbio/.env.local`). Google credentials are copied into Cardi's ignored `.local/` folder, with owner-only permissions. No Google or live Meta secrets are included in the collection or Postman environment.

## Start

From the Cardi project root:

```bash
npm run dev:simulation
```

This configures the local environment, starts PostgreSQL through Docker, generates Prisma Client, applies migrations, then starts or reuses the ngrok tunnel at **https://frenzy-autistic-awkward.ngrok-free.dev** and runs the frontend and API. Postman URLs, signup invitation URLs, and allowed origins are configured for that domain; localhost remains available. The tunnel URL is also saved in `/tmp/cardi-ngrok-url`. If PostgreSQL is already running without Docker, use:

```bash
CARDI_SKIP_DOCKER=true npm run dev:simulation
```

For localhost only, run `CARDI_SIMULATION_ORIGIN=http://localhost:3000 npm run dev:simulation`.

If the normal Cardi dev servers are already running, stop that terminal first to free ports 3000/3001. The setup is repeatable and preserves the generated demo username/password and signing secret. `npm run simulation:setup` regenerates just the configuration and collection files; restart the API after changing server environment variables.

## Import into Postman

1. Import `Cardi.simulation.postman_collection.json` and the generated **`Cardi.local.postman_environment.json`**.
2. Select **Cardi · Local simulation** as the active environment. Use Postman Desktop or its desktop agent for localhost.
3. Run the collection in order with Collection Runner. No credentials or IDs need to be typed.

| Folder | What happens |
| --- | --- |
| 00 · Vendor session | Registers a fake vendor, logs in using Cardi's existing auth, saves the session cookie. Repeating registration returns 409 and login continues. |
| 01 · Successful account integrations | Simulates completed authorization for WhatsApp, Instagram, and Shopee and saves vendor-owned connections. |
| 02 · Customer message callbacks | Sends realistic WhatsApp and Instagram text envelopes and a local Shopee envelope, waits for real Vertex replies, then replays a WhatsApp callback to verify deduplication. |
| 03 · WhatsApp attendance and invite enrollment | Creates a group, returns a signup URL, confirms name/phone/consent, submits a member's attendance message, and reads today's attendance. |
| 04 · Inspect inbox and callback log | Shows customer messages, bot responses, complete callback payloads, timestamps, errors, and processing status. |

Each customer message gets a fresh ID and timestamp. Callback scripts compute HMAC-SHA256 over the exact request bytes using the **local simulation secret**. Requests also carry the vendor session and configured Origin. In Runner, the wait requests poll until the reply is ready (up to two minutes). When clicking **Send** manually, repeat the wait request until `status` is `REPLIED`, `PAUSED`, or `SUPERSEDED`. `PAUSED` means the bot is waiting for an admin; `SUPERSEDED` means a newer message or admin reply has replaced that job.

To view results in Cardi, sign in at `https://frenzy-autistic-awkward.ngrok-free.dev` (or `http://localhost:3000`) using `username` and `password` from the local Postman environment or `.local/simulation.env`, then open Pipeline or Chat. Bot messages show **Bot · Vertex AI** and all simulation messages are labelled **Simulasi**. The collection creates its own demo vendor, so its messages are visible under that login.

## Fake business and customers

- Business: **Kopi Cardi Demo**; fake WhatsApp number **6280000000101**.
- Customer: **Dina Demo**; fake WhatsApp number **6280000000202**.
- Instagram: `kopi_cardi_instagram_demo` with a separate fake customer account ID.
- Shopee: `kopi_cardi_shopee_demo` with a separate fake buyer ID.
- Business facts: kopi susu Rp25,000, americano Rp18,000, opening hours 08:00–18:00 WIB, simulated Jakarta delivery Rp10,000.

All account IDs begin with `sim_` and are unique to your generated demo vendor. Raw callback templates live in the separate `callbacks/` folder. Instagram/Shopee `timestamp` values must be JSON numbers when submitting templates manually; collection scripts already handle that.

## Clickable attendance invite

After **Create simulated attendance group**, open the environment's `invite_url` in your browser (or use **Buka undangan** in Cardi's attendance screen under the demo vendor). It shows a form for name, international phone number, and explicit consent. Viewing the page does not enroll anyone. Invitations expire after seven days; repeated submission for the same number does not create duplicate members or overwrite the original name.

The collection's confirmation request performs the same submission as this browser form. If using a different phone in the form, update `customer_phone` before sending that person's attendance callback. Enrollment is self-declared in this simulation; it does not prove ownership of the phone number.

Attendance text receives a Vertex intent classification and stays in **REVIEW** with `SIMULATION_NO_FACE_VERIFICATION`. It never becomes face-verified attendance. Instagram and Shopee scenarios are direct customer chats; they do not create attendance groups.

## Local behavior and Vertex

The simulation routes are under `/api/simulation` (or `/simulation` on backend port 3001), require `CARDI_SIMULATION_ENABLED=true`, and return 404 in production. Live provider routes continue to require their original app signatures and exclude simulated connections.

Provider onboarding, message delivery, and group membership are simulated locally. No requests are sent to WhatsApp, Instagram, or Shopee. Shopee's envelope is explicitly a **Cardi simulation contract**, not an implementation of Shopee's production API. The group invite enrolls a local Cardi member, not a real WhatsApp group member.

Vertex AI calls are real and use Askoo's project, service-account credentials, region and the same `gemini-2.5-flash-lite` model. They incur normal Google Cloud usage. Replies use the fake business facts supplied at onboarding and scoped recent conversation history; Askoo's private knowledge base is not imported.

Each callback is committed before HTTP 202 is returned. The database queue records `PENDING`, `PROCESSING`, `REPLIED`, `PAUSED`, `SUPERSEDED`, or `FAILED`. The worker retries failures up to three times and resumes interrupted jobs. A unique connection/message key prevents duplicate incoming messages and stored bot replies. A crash after a Vertex call but before the database commit can repeat the AI call on recovery.

If a reply fails, inspect `error` in the callback log. After correcting Google permissions, credentials, model or network configuration, import **`Cardi.retry.postman_collection.json`** and run it with the same environment. It retries the selected `callback_id` if it is still the latest unanswered message and the conversation has not been taken over or completed by an admin. Retrying a bot failure resumes bot mode. Otherwise use **Kembalikan ke bot** in Chat. No canned response is substituted for a failed Vertex call.

## Files and checks

- `backend/.env`: server-only configuration populated by setup.
- `.local/simulation.env`: generated demo login, signing secret and origin.
- `.local/askoo-google-credentials.json`: local copy of Askoo's credential file.
- `Cardi.local.postman_environment.json`: generated local Postman values. Treat it as private; keep it out of shared workspaces/source control.
- `SimulationCallback`: all simulation raw callbacks and bot processing results.
- `WhatsAppCallback`: WhatsApp callback body, sender phone, recipient phone, business ID and creation time.
- Existing `Message`, `Connection`, `WhatsAppGroup`, `AttendanceMember` and `AttendanceEvent` tables power the dashboard.

```bash
npm run simulation:check
# Real local DB/API/Vertex integration check; temporary test vendors are removed afterward:
node scripts/check-simulation-live.cjs
```

To use a different Askoo checkout, run setup with `ASKOO_ENV_FILE=/absolute/path/to/.env.local`. To use another frontend origin, set `CARDI_SIMULATION_ORIGIN=https://your-tunnel.example` when running setup; it fills Postman URLs and adds the origin to Cardi's allowlist. Google credentials never belong in a `NEXT_PUBLIC_` variable.

## Pipeline and chat status

**Pipeline** is the homepage after login. Customer conversations appear in seven stages: Lead baru, Terhubung, Kebutuhan jelas, Penawaran, Negosiasi, Berhasil, and Tidak lanjut. Vertex assigns the stage and an explanation when it processes a simulated customer message. Existing conversations start at Lead baru and receive classification on their next bot-handled message. Attendance groups remain in Chat and are excluded from the sales board. Stage counts cover all matching conversations; cards are paginated in batches of 50. Select a stage to focus its cards.

The independent chat status is **Ditangani bot**, **Perlu bantuan admin**, or **Selesai**. Summary cards and filters count conversations, not individual messages. Click a card to view the thread, pipeline explanation, and customer/bot/admin messages.

- **Ambil alih** pauses pending and in-progress bot replies. New customer messages stay paused until an admin resumes the bot.
- **Kembalikan ke bot** resumes automatic replies. Only the latest unanswered message is queued; old messages already answered by an admin are not replayed.
- **Selesaikan** closes the conversation without changing its sales stage. A new inbound message reopens it (bot mode for simulation, human mode for live accounts).
- In human mode, use the composer to save an admin reply. The sender is labelled with the authenticated admin username. Retries with the same request ID do not duplicate the message.
- Vertex can request human help or mark a chat completed based on the conversation. Exhausted bot failures also request human help. AI labels are inferred from chat text; a Berhasil label is not proof of an actual payment.

Admin and bot replies currently operate on **local simulation connections only**. They are stored locally and are not delivered to WhatsApp, Instagram, or Shopee. Live inbound messages are visible with human status; provider sending and bot mode are disabled for those accounts.

Conversation endpoints (vendor session and allowed Origin required for writes):

- `GET /api/inbox/conversations?status=HUMAN&channel=WHATSAPP&view=pipeline` — filters, counts, stages, and pagination (`skip`, optional `search` and `stage`).
- `GET /api/inbox/conversations/:id` — latest 50 messages; use `before=<oldest-message-id>` for earlier messages.
- `POST /api/inbox/conversations/:id/status` with `{ "chatStatus": "HUMAN", "revision": 0 }` — use the current revision from GET and one of BOT/HUMAN/COMPLETED.
- `POST /api/inbox/conversations/:id/reply` with `{ "text": "Halo, saya bantu ya.", "requestId": "<unique UUID>", "revision": 1 }` — local admin reply. A revision conflict returns 409; refresh and review the latest messages before retrying.

The original `GET /api/inbox` remains available for existing Postman requests.

## Simulation UI webhooks and realtime updates

The logged-in Simulation page sends text/photos to `/api/simulation/messages/:channel`. The backend builds a WhatsApp/Instagram-shaped event (or the local Shopee envelope), signs its exact JSON bytes using `CARDI_SIMULATION_SECRET`, and makes an HTTP POST to `/simulation/webhooks/:channel` on its own configured `PORT`. Postman uses that same handler via `/api/simulation/webhooks/:channel`. The handler validates the signature and vendor session, stores the callback/message, and queues Vertex processing. The internal HTTP hop stays local, so ngrok shows the UI dispatch request; backend logs show the signed webhook receipt and storage result.

Photos use a local `simulation_image: { data: "<base64>", mimeType: "image/png" }` extension on the event. Supported formats are JPEG, PNG, and WebP, up to 2 MB. This extension is specific to Cardi simulation.

Simulation, Chat, and Pipeline subscribe to authenticated Socket.IO notifications over WebSocket at `/realtime` on the same frontend/ngrok origin. No additional public port or browser secret is required. Incoming callbacks, bot results, retries, admin replies, and status changes trigger refreshes. Connections are restricted by `APP_ORIGIN`, and each notification rechecks the session. Chat/Pipeline retain a 30-second recovery refresh for other provider events; the Simulation page replaces its two-second polling with socket updates and reconnect refreshes. Restart both dev servers once after installing this update so Next.js loads the new proxy route.

Checks (no provider calls; in-memory persistence):

```bash
npm run build -w @cardi/backend
node --test backend/test/simulation-realtime.cjs
# Also exercise the actual Next.js development proxy using temporary local ports:
CARDI_TEST_NEXT_PROXY=true node --test backend/test/simulation-realtime.cjs
```
