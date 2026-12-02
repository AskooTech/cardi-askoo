# Cardi

Cardi is a multi-vendor inbox and attendance app. The Next.js frontend lives in
`frontend/` and the NestJS API lives in `backend/`.

- Run both applications with `npm run dev` from the project root.
- Run `npm run build` to validate both builds.
- Use Prisma ORM with PostgreSQL for application queries and version schema changes.
- Scope application reads and writes to the authenticated vendor. Verify provider
  webhook signatures before processing and deduplicate delivery retries.
- Keep provider credentials and session secrets out of Git.
