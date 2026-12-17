# Cardi

Cardi is a multi-vendor inbox and attendance app. The Next.js frontend lives in
`frontend/` and the NestJS API lives in `backend/`.

- Start with `docs/APPLICATION_OVERVIEW.md` for product scope, feature/file map,
  state rules, setup, and demo data. `docs/FEATURE_REVIEW.md` records dated checks
  and limitations. Inspect the relevant implementation and recent changes for
  the current task; update these documents when scope or verified behavior changes.

- Run both applications with `npm run dev` from the project root.
- Run `npm run build` to validate both builds.
- Use Prisma ORM with PostgreSQL for application queries and version schema changes.
- Scope application reads and writes to the authenticated vendor. Verify provider
  webhook signatures before processing and deduplicate delivery retries.
- Keep provider credentials and session secrets out of Git.
