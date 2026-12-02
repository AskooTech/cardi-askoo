# Cardi

Cardi has a Next.js frontend in `frontend/` and a NestJS API in `backend/`. The
project uses npm workspaces and Prisma with PostgreSQL.

## Development

Install Node.js 24 LTS (includes npm) and PostgreSQL 16. You can use Docker
Compose for PostgreSQL or supply a connection URL for an existing database.

```sh
npm ci
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
docker compose up -d postgres
npm run db:deploy -w @cardi/backend
npm run dev
```

Open http://localhost:3000 and register a vendor. The API health endpoint is
http://localhost:3001/health. Run `npm run build` to build both applications.

| Variable | Application | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Backend | PostgreSQL connection URL |
| `PORT` | Backend | API port, defaults to 3001 |
| `APP_ORIGIN` | Backend | Comma-separated exact browser origins allowed to submit auth requests; defaults to localhost and 127.0.0.1 on port 3000 |
| `API_URL` | Frontend | Server-side destination of the /api proxy, defaults to http://localhost:3001 |

Production requires HTTPS for the session cookie. Use a trusted reverse proxy
and production database credentials.

## Integrations

### WhatsApp

1. Prepare a Cloud API business number and a Meta app with
   `whatsapp_business_messaging` access for inbound customer messages.
   WhatsApp attendance groups also require a compatible Official Business
   Account. Meta currently limits Groups API groups to eight participants.
2. Configure Facebook Login for Business and create a WhatsApp Embedded Signup
   configuration in the Meta App Dashboard. Add `whatsapp_business_messaging`
   and `whatsapp_business_management` permissions, then provide the App ID and
   configuration ID in `backend/.env` (`META_APP_ID`) and
   `frontend/.env.local` (`NEXT_PUBLIC_META_APP_ID` and
   `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`). Keep `META_APP_SECRET` on the
   backend only, and keep `CARDI_ENCRYPTION_KEY` stable across instances and
   restarts. Meta requires a public HTTPS domain for the SDK.
3. Set Meta's public HTTPS callback to `/api/webhooks/whatsapp` on the frontend
   origin, or `/webhooks/whatsapp` on the API origin. Subscribe the app to the
   `messages` webhook field and `group_lifecycle_update` for attendance groups.
   Cardi subscribes each onboarded WABA to the app automatically.
4. In **Integrasi**, select **Lanjutkan dengan Meta** and complete Meta's
   onboarding screens. Cardi validates the selected phone number, subscribes
   its WABA to webhooks, and stores the access token encrypted. Then create a
   group and select **Grup absensi** to enable attendance processing. The
   invite link is available after Meta confirms group creation. Use **Muat
   ulang** to refresh the dashboard.
5. In **Absensi**, an admin enrolls each consenting member once with their
   international WhatsApp number and a single-face JPEG or PNG reference.
   Removing a member deletes their stored reference. The app encrypts
   references and access tokens in PostgreSQL and removes photo metadata.
6. The member sends a photo with a clock-in caption, such as “saya masuk”, or
   a text clock-out, such as “saya pulang”. The dashboard shows verified times
   and highlights who has not clocked in today in Asia/Jakarta. The initial
   implementation uses the first verified arrival and latest departure after
   that arrival. A photo without a caption cannot clock someone in.

[Meta Groups API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/get-started/)

### Google Cloud Askoo

Set `GOOGLE_CLOUD_PROJECT` to the Askoo project ID, enable Vertex AI, and set
`GOOGLE_CLOUD_LOCATION` and `VERTEX_ATTENDANCE_MODEL` to an available model and
location. The Cardi runtime's Application Default Credentials need
`aiplatform.endpoints.predict`. The classifier receives message text or a
caption from configured attendance groups. It returns CLOCK_IN, CLOCK_OUT,
INVOICE, or OTHER. The invoice intent is stored on the message's attendance
event for future inbox display.

`FACE_MATCH_URL` is the private HTTPS endpoint of the separate 1:1 face matcher
in Askoo. The backend uses a Google ID token with the endpoint origin as the
audience. Grant the Cardi runtime identity permission to invoke the service.
Cloud Vision face detection alone cannot provide the identity match.

The face matcher contract is a JSON POST with `reference` and `submitted`
fields containing base64-encoded JPEG images. Respond with
`{"result":"MATCH"}`, `{"result":"NO_MATCH"}`, or
`{"result":"UNUSABLE"}`. The service should require exactly one usable face
per image and calibrate its verification threshold on pilot data. The
matcher is a dependency and requires a deployed model. This repository
contains the authenticated client. Cardi persists the result and timestamp,
and processes submitted clock-in photo bytes in memory.

Unknown senders, unusable photos, mismatches, and exhausted service retries
appear for review. The current dashboard shows review reasons. Manual
approval and reminder delivery are pending. When a signed Meta callback includes both the enrolled number and sender ID,
Cardi can use the linked sender ID on later callbacks with a hidden number.
A hidden number without this link goes to review.
The **Chat** tab groups messages into vendor-owned conversations, with status and channel filters, summary counts, and message history. **Pipeline** is the default homepage. See the simulation guide for admin takeover and AI classification.

### Instagram

Use a Business or Creator account and create an Instagram API Unified Login
configuration. Set `NEXT_PUBLIC_META_INSTAGRAM_CONFIG_ID` in the frontend to
that Facebook Login for Business configuration ID. The OAuth code is exchanged
server-side with `META_APP_ID` and `INSTAGRAM_APP_SECRET` (or `META_APP_SECRET`
as a fallback); access tokens are encrypted per vendor in PostgreSQL. Keep both
secrets on the backend only.

Register `/meta/instagram/callback` as the OAuth redirect URI in the Meta
configuration and allow Cardi's HTTPS domain. In the Meta App Dashboard,
configure `/api/webhooks/instagram` on the public HTTPS frontend and subscribe
to `messages` for the professional account. Use `META_WEBHOOK_VERIFY_TOKEN`
for the callback handshake. The Unified Login configuration must grant the
account identity and messaging permissions Cardi needs. Use **Integrasi →
Hubungkan Instagram** to connect the professional account to the signed-in
vendor. The inbox accepts signed, duplicate-safe message events for connected
account IDs.

[Meta Instagram messaging setup](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks)

### Shopee

The integration requires a Shopee Open Platform developer app and approval
for seller chat. Confirm the chat API and push capabilities shown for the
approved partner app before configuring delivery.

## Local Postman simulation

Run `npm run dev:simulation` to prepare PostgreSQL/Prisma, reuse Askoo Vertex credentials, and start Cardi. Import the generated collection and local environment from `postman/`. See [the simulation guide](postman/README.md) for WhatsApp, Instagram, Shopee, attendance invitations, and bot replies.
