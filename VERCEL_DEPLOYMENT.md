# MigrationGuard — Vercel Serverless Deployment Guide

This guide documents how to deploy **MigrationGuard** as a single unified Vercel project (React + Vite static frontend + Fastify Node.js serverless API) backed by **Neon PostgreSQL** and **S3-compatible object storage** (Cloudflare R2 or AWS S3).

---

## 1. Architecture Overview

- **Frontend (Static Hosting):** `apps/frontend` built with Vite (`apps/frontend/dist`), served at `/` with SPA fallback.
- **Backend API (Serverless Function):** `api/index.ts` wraps the existing `buildApp()` Fastify factory from `apps/server/dist/app.js` and handles all `/api/*` requests.
- **Database:** **Neon PostgreSQL** using a pooled connection string (`DATABASE_URL`) at runtime and `PrismaClient` singleton caching in `apps/server/src/config/prisma.ts`.
- **Object Storage:** **Cloudflare R2** (`AWS_REGION=auto`) or **AWS S3** via `@aws-sdk/client-s3` in `apps/server/src/config/s3.ts`.
- **Verification Engine (Local / CI):** Docker-based CLI (`@abhinavsaha24/migrationguard`) continues to run locally or in CI runners and uploads verified runs and artifacts to the Vercel deployment via `/api/runs` and `/api/runs/artifact`.

---

## 2. Vercel Project Settings

When importing `abhinavsaha24/MigrationGuard` into Vercel:

- **Framework Preset:** `Other` (or `Vite` — `vercel.json` overrides build & routing)
- **Root Directory:** `.` (repository root)
- **Node.js Version:** `22.x`
- **Install Command:** `npm install` (default; triggers `postinstall` to generate Prisma Client)
- **Build Command:** `npm run build:vercel` (defined in `vercel.json`)
- **Output Directory:** `apps/frontend/dist` (defined in `vercel.json`)

---

## 3. Required Environment Variables

Configure these in **Vercel Dashboard → Project → Settings → Environment Variables** (for Production & Preview):

| Variable                | Required     | Example / Notes                                                                                                                                                                                                |
| ----------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`          | **Yes**      | Neon **pooled** connection string (`...-pooler...aws.neon.tech/neondb?sslmode=require`)                                                                                                                        |
| `JWT_SECRET`            | **Yes**      | Strong random secret (32+ characters)                                                                                                                                                                          |
| `AWS_ACCESS_KEY_ID`     | **Yes**      | Cloudflare R2 or AWS S3 Access Key ID                                                                                                                                                                          |
| `AWS_SECRET_ACCESS_KEY` | **Yes**      | Cloudflare R2 or AWS S3 Secret Access Key                                                                                                                                                                      |
| `AWS_ENDPOINT`          | **Yes (R2)** | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` (omit for standard AWS S3)                                                                                                                                     |
| `AWS_REGION`            | **Yes**      | `auto` for Cloudflare R2, or AWS region (e.g., `us-east-1`)                                                                                                                                                    |
| `S3_BUCKET`             | **Yes**      | Bucket name (e.g., `migrationguard-evidence`)                                                                                                                                                                  |
| `FRONTEND_ORIGIN`       | Optional     | Comma-separated explicitly authorized origins (e.g., `https://your-app.vercel.app`). Wildcards (`*`) are disallowed in production; deployment's own `VERCEL_URL` / `VERCEL_PROJECT_PRODUCTION_URL` are allowed |
| `VITE_BASE_PATH`        | Optional     | Leave unset or `/` for Vercel (`/MigrationGuard/` for GitHub Pages)                                                                                                                                            |
| `VITE_API_URL`          | Optional     | Leave empty for same-origin `/api/*` requests on Vercel                                                                                                                                                        |
| `AI_ENABLED`            | Optional     | `true` or `false` (falls back gracefully to deterministic `MockProvider` if key omitted)                                                                                                                       |
| `GEMINI_API_KEY`        | Optional     | Google Gemini API key for AI assistant explanations                                                                                                                                                            |
| `GEMINI_MODEL`          | Optional     | e.g. `gemini-2.5-flash`                                                                                                                                                                                        |

---

## 4. Database Setup & Migrations (Neon PostgreSQL)

1. Create a free project on [neon.tech](https://neon.tech).
2. Copy **two** connection strings from the Neon dashboard:
   - **Pooled connection string** (contains `-pooler` in hostname): set as `DATABASE_URL` in Vercel.
   - **Direct connection string** (no `-pooler`): use only from your local terminal or CI to apply migrations.
3. Run Prisma migrations against the **direct** Neon URL (never run migrations on serverless requests):

```bash
# PowerShell
$env:DATABASE_URL="postgresql://USER:PASSWORD@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require"
npx prisma migrate deploy --schema apps/server/prisma/schema.prisma

# Bash
DATABASE_URL="postgresql://USER:PASSWORD@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require" \
  npx prisma migrate deploy --schema apps/server/prisma/schema.prisma
```

4. Seed initial `ADMIN` and `REVIEWER` accounts:

```bash
# PowerShell
$env:NODE_ENV="production"
$env:INITIAL_ADMIN_PASSWORD="your-strong-admin-password"
$env:INITIAL_REVIEWER_PASSWORD="your-strong-reviewer-password"
npx tsx apps/server/src/seed.ts
```

---

## 5. Object Storage Setup (Cloudflare R2 / AWS S3)

1. Create a bucket (e.g., `migrationguard-evidence`) in **Cloudflare R2** (Dashboard → R2 Object Storage → Create bucket) or AWS S3.
2. Create an API Token / IAM key with **Object Read & Write** permissions on that bucket.
3. Set `AWS_ENDPOINT`, `AWS_REGION=auto`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `S3_BUCKET` in Vercel Environment Variables.

---

## 6. Deployment Commands

```bash
# Install Vercel CLI (if not installed)
npm install -g vercel

# Login and link project
vercel login
vercel link

# Deploy Preview
vercel

# Deploy Production
vercel --prod
```

Or connect the GitHub repository (`abhinavsaha24/MigrationGuard`, branch `master`) in the Vercel Dashboard for automatic deployments on push.

---

## 7. Local Docker Execution & CLI Uploads

The Docker-based verification engine remains unchanged and runs locally:

```bash
# Local full-stack Docker Compose (Frontend :8080, Backend :3000, Postgres, MinIO)
npm run deploy:local

# Run local CLI verification and upload genuine results to Vercel
export MG_API_URL="https://your-vercel-app.vercel.app"
export MG_API_TOKEN="<jwt-token-from-admin-login>"
npx migrationguard verify --config migrationguard.json --upload
```

---

## 8. Known Serverless Limitations

- **Payload Size Limit (4.5 MB):** Vercel Node.js serverless functions enforce a 4.5 MB request/response body limit. Standard CLI JSON verification reports (`reports.json`) are well under this limit. Large presentation uploads (> 4.5 MB) via `/api/presentations/:id/versions` will hit HTTP 413 on Vercel unless direct-to-S3 presigned uploads are used.
- **No Docker inside Serverless:** Verification sandboxes require a Docker daemon and must be executed via the CLI locally or in CI runners, never inside Vercel functions.
- **In-Memory Rate Limiting:** `@fastify/rate-limit` uses per-instance memory in serverless mode rather than a shared Redis store.

---

## 9. Troubleshooting

- **503 on `/api/health` (`database: disconnected`):** Verify `DATABASE_URL` in Vercel uses the Neon **pooled** URL with `?sslmode=require` and that `prisma migrate deploy` has been run.
- **Prisma binary error on Vercel:** Ensure `binaryTargets = ["native", "rhel-openssl-3.0.x"]` is in `apps/server/prisma/schema.prisma` and `vercel.json` includes `node_modules/.prisma/client/**`.
- **401 Unauthorized on CLI upload:** Obtain a fresh JWT token via `POST https://<your-app>.vercel.app/api/auth/login` (tokens expire after 1 hour).
