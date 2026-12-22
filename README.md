# DBIT Campus Portal — College Communication, Navigation & Guidance System

**Live app:** https://college-communication-navigation-an.vercel.app/

A mobile-first campus portal for **Don Bosco Institute of Technology (DBIT), Kumbalagodu, Mysore Road, Bengaluru 560074**. It connects first-year students with faculty, clubs, notices, recordings and a Google 3D campus map without needing a WhatsApp group or sharing personal phone numbers.

The root portal is backed by an Express API and Supabase/PostgreSQL. Accounts, sessions and campus content are stored server-side; the browser receives only an HttpOnly session cookie and the data its signed-in role is allowed to see.

---

## Features

### Student portal
- **Home** — signed-in profile with temporary student ID, branch, section and contact details.
- **Noticeboard** — ongoing and upcoming notices published by staff.
- **Faculty Directory** — browse faculty profiles and portfolios, and send private messages without exposing a phone number.
- **Clubs Directory** — explore clubs with leader/team photos and submit membership requests.
- **Live Recordings** — browse published recordings, podcasts and workshops.
- **Campus Map** — Google Photorealistic 3D campus map with a satellite fallback, showing verified campus stops.

### Faculty / Admin portal
- **Admin Panel** — manage a faculty profile and links; create, disable or delete first-year class codes; generate student password-reset codes; disable, enable or delete student accounts.
- **Manage Clubs** — add, edit or delete clubs, attach leader/member photos, and approve or decline join requests.
- **Student Messages** — read and reply to student conversations addressed to your faculty profile.
- **Manage Recordings** — publish and delete recordings.
- **Manage Notices** — publish and delete notices.
- **Manage Map** — preview the campus map and add, edit or delete stops with validated coordinates.

### First-year activation
1. Staff create or share a class code. Class codes can be restricted to a branch, given an expiry date and given a maximum number of uses.
2. A new student enters the class code, full name, email address, branch and section.
3. The student creates a password, then enters the 6-digit verification code sent to their email.
4. The account is created with a temporary ID such as `DBIT-FY26-0001`, and the student is signed in immediately.

A pending activation is resumed if the student reloads the page. Staff can generate a 15-minute reset code for a student who forgets their password.

---

## Architecture

```text
Browser (root portal HTML/CSS/JS)
   │  same-origin fetch + HttpOnly cookie
   ▼
Express app (src/app.js)
   ├── /api/portal/*  → portal API, server-side session checks, role guards
   ├── /api/health    → Supabase connectivity check
   ├── root pages     → role-protected student and staff pages
   ├── /assets/*      → static CSS/JS/images
   └── /api/*         → legacy institutional modules (separate Supabase Auth)
   │
   ▼  server-only service-role key
Supabase PostgreSQL (portal_accounts, portal_class_codes,
portal_sessions, portal_activations, portal_items)
```

Key points:
- **No browser-side auth or storage.** Root portal pages do not read accounts, sessions or content from `localStorage`. They hydrate an in-memory cache from `/api/portal/bootstrap` after the server verifies the session.
- **Server-enforced guards.** Express redirects unauthenticated users away from protected pages and rejects unauthorised page/API requests. Client-side checks are only a UX layer.
- **Server-only database access.** Portal tables have RLS enabled, no browser policies, and all privileges revoked from `public`, `anon` and `authenticated`. The browser never receives the Supabase secret key.
- **Sessions.** Random 256-bit session tokens are stored hashed in `portal_sessions` and sent in an HttpOnly, SameSite=Lax cookie (`Secure` in production). Student sessions last 12 hours; staff sessions last 8 hours.
- **Passwords and codes.** Passwords are hashed with salted `scrypt`. OTPs and password-reset codes are stored as SHA-256 hashes. Temporary IDs and class codes are generated server-side.

### Repository layout
```text
index.html, assets/, <role-page>/*.html   Root portal frontend (served by Express)
src/app.js                               Express wiring, page guards and route mounting
src/server.js                            Local server entry point
src/routes/portal.js                     /api/portal activation, auth, admin and content API
src/lib/portal.js                        Sessions, validation, hashing, OTP and bootstrap helpers
api/index.js                             Vercel serverless entry point (exports the Express app)
vercel.json                              Rewrites all routes to the Express function
supabase/migrations/                     Database schema (013 is the portal backend)
public/, Backend/                        Legacy material not used by the root portal
src/routes/*.js (existing modules)       Legacy /api/* institutional endpoints
```

---

## Local setup

### Prerequisites
- Node.js 18 or newer (Node 20+ recommended)
- A Supabase project
- Supabase CLI or dashboard access to apply migrations

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and fill in the values. Never commit `.env` or expose `SUPABASE_SECRET_KEY` to the browser.

Required for the root portal:
```dotenv
PORT=3000
NODE_ENV=development
APP_BASE_URL=http://localhost:3000

SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<publishable-anon-key>
SUPABASE_SECRET_KEY=<service-role-secret-key>

# Master faculty/admin staff account (created or synchronised server-side)
PORTAL_ADMIN_EMAIL=<staff-email>
PORTAL_ADMIN_PASSWORD=<strong-password-with-a-letter-and-number>
PORTAL_ADMIN_USERNAME=faculty
PORTAL_ADMIN_DISPLAY_NAME=Faculty Coordinator

# Optional first class code (created once if the code does not exist)
PORTAL_BOOTSTRAP_CLASS_CODE=<initial-class-code>
PORTAL_BOOTSTRAP_CLASS_BRANCH=ANY
PORTAL_BOOTSTRAP_CLASS_LABEL=First-Year class
```

### 3. Apply the database migration
Apply `supabase/migrations/20261220120000_013_portal_backend.sql` to the Supabase project (for example with `supabase db push`, the dashboard SQL editor, or MCP migration tooling). It creates the `portal_*` tables, locks them down with RLS and seeds the five verified campus map stops.

The existing migrations `001`–`012` belong to the legacy institutional modules and are only needed if those `/api/*` routes are used.

### 4. Start the server
```bash
npm start
```
Open **http://localhost:3000**. Check `http://localhost:3000/api/health` to confirm Supabase connectivity and server credentials.

`npm run dev` runs the same command. There is no separate static demo server.

### Master faculty/admin account

Faculty and admin share one real staff account stored in `portal_accounts` with a salted scrypt password hash. Configure it with server-only environment variables:

```dotenv
PORTAL_ADMIN_EMAIL=admin@dbit.edu.in
PORTAL_ADMIN_PASSWORD=<strong-password-with-a-letter-and-number>
PORTAL_ADMIN_USERNAME=admin
PORTAL_ADMIN_DISPLAY_NAME=Portal Administrator
PORTAL_ADMIN_DESIGNATION=Administrator
PORTAL_ADMIN_DEPARTMENT=Administration
```

- On the first `/api/portal/*` request the server creates the staff account if it does not exist, or updates its password/status/display fields when the environment values change. This makes the env-defined account the authoritative master login and lets you recover access by updating `PORTAL_ADMIN_PASSWORD` and redeploying.
- To create or update it immediately without waiting for a request, run `npm run seed:staff` (reads the same env vars, or pass `-- --email ... --password ...`).
- Never commit real credentials to the repository. In production set them in Vercel's server environment variables (or run `seed:staff` locally against the production Supabase project so the account row exists in the database).

---

## OTP delivery

Activation sends a 6-digit code to the email address entered by the student. Outgoing codes are delivered through an HTTP webhook configured on the server:

```dotenv
PORTAL_OTP_WEBHOOK_URL=https://your-mail-service.example/send-otp
PORTAL_OTP_WEBHOOK_TOKEN=<optional-bearer-token>
```

The server sends a `POST` request with JSON:

```json
{
  "code": "123456",
  "fullName": "Student Name",
  "email": "student@example.com",
  "branch": "CSE",
  "section": "A",
  "classCode": "CLASS-CODE"
}
```

A 2xx response marks the code as delivered. The webhook must handle its own email/SMS provider integration.

For local development without a webhook, the code is logged to the server console and returned to the browser in a local-only box when `NODE_ENV` is not `production`. Set `PORTAL_OTP_ECHO=false` to disable that fallback. The echo mode is always disabled when `NODE_ENV=production`; if production has no webhook configured, activation fails with a clear configuration error instead of exposing the code.

OTP settings: 6 digits, 10-minute expiry, 20-second resend cooldown and 5 incorrect attempts before the code is locked (resend the code or restart activation to try again).

---

## Security model and limitations

Implemented protections:
- Server-side role checks for every page and `/api/portal/*` mutation.
- Students can read only their own private messages and their own club join requests; staff see messages addressed to their own faculty profiles.
- Portal tables are unreachable directly from the browser Supabase client (RLS enabled, privileges revoked).
- Login errors do not reveal whether an account exists. Five failed staff/student sign-in attempts trigger a temporary lockout that lengthens after repeated lockouts.
- Activation enforces unique name + branch + section and unique email, including pending activations.
- Password reset requires a staff-generated, hashed 6-digit code valid for 15 minutes and revokes existing sessions.
- Input validation and sanitisation are applied server-side for class codes, profiles, notices, club data, links, photo data URLs and map coordinates.
- Security headers include `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` and HSTS on HTTPS.

Current limitations:
- No per-IP rate limiting or bot protection is built in; put the deployment behind a provider with rate limiting/WAF or a reverse proxy if the portal is public.
- Email delivery is delegated to the configured webhook; the repository does not bundle an SMTP provider.
- File uploads are metadata-only for resumes and recordings; club leader photos are compressed in the browser and stored as data URLs in the item JSON. Profile photo upload is not implemented.
- All staff accounts share staff-management capabilities; there is no separate super-admin role.
- The master staff account is driven by `PORTAL_ADMIN_EMAIL` / `PORTAL_ADMIN_PASSWORD`; if those env vars are not set, existing staff accounts remain usable but no new staff account is created automatically. Changing the password in the environment updates the matching staff account (and clears its lockout), and there is no in-app staff password-reset UI.
- The legacy `/api/*` routes under `src/routes/` use a separate Supabase Auth flow and are not part of the root portal sign-in. They remain mounted for backward compatibility.

---

## API overview

All root portal endpoints are under `/api/portal` and use the HttpOnly portal session cookie.

| Area | Endpoints |
| --- | --- |
| Activation | `POST /auth/activation/begin`, `/password`, `/resend`, `/verify`, `/restart`, `/cancel`; `GET /auth/activation` |
| Session | `GET /auth/session`, `POST /auth/signin`, `POST /auth/signout`, `POST /auth/reset-password` |
| Portal data | `GET /bootstrap`; `GET /data/:collection`; `POST /data/:collection`; `PATCH /data/:collection/:id`; `DELETE /data/:collection/:id` |
| Clubs | `POST /data/clubs/:id/join` (student); `PATCH /data/clubs/:id/requests/:reqId` (staff) |
| Admin | `GET /admin/students`; `POST /admin/students/:id/reset-code`; `PATCH /admin/students/:id/status`; `DELETE /admin/students/:id`; CRUD under `/admin/class-codes` |

Collections: `clubs`, `faculty`, `messages`, `recordings`, `notices`, `stops`.

---

## Deploying on Vercel

This repository is configured to deploy the Express server as a single Vercel Function:

- `api/index.js` exports the app from `src/app.js`.
- `vercel.json` rewrites every route to `/api`, so pages, assets and `/api/portal/*` all go through Express guards.
- `functions["api/index.js"].includeFiles` bundles the root HTML pages and `assets/` with the function.
- `.vercelignore` keeps local secrets, `node_modules`, the legacy `public/` pages, `Backend/` and `supabase/` out of the deployment.

Before deploying:
1. Apply the portal migration to the production Supabase project.
2. Set these environment variables in the Vercel project (Production, and Preview if used):
   - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
   - `PORTAL_ADMIN_EMAIL`, `PORTAL_ADMIN_PASSWORD`, and optionally `PORTAL_ADMIN_USERNAME`, `PORTAL_ADMIN_DISPLAY_NAME`, `PORTAL_ADMIN_DESIGNATION`, `PORTAL_ADMIN_DEPARTMENT` (the master faculty/admin account)
   - `PORTAL_BOOTSTRAP_CLASS_CODE` and class options if a first class code is wanted
   - `PORTAL_OTP_WEBHOOK_URL` and optional `PORTAL_OTP_WEBHOOK_TOKEN`
   - `APP_BASE_URL=https://college-communication-navigation-an.vercel.app`
3. Ensure Vercel provides `NODE_ENV=production` (it does by default), so cookies are `Secure` and local OTP echo is disabled.
4. Deploy with the Vercel CLI (`vercel --prod`) or by connecting the Git repository to the Vercel project.
5. If you cannot set the `PORTAL_ADMIN_*` env vars in Vercel yet, run `npm run seed:staff` locally against the production Supabase project. The staff account is stored in Supabase, so the deployed portal can sign it in immediately.

After deployment, verify:
- `GET https://college-communication-navigation-an.vercel.app/api/health` returns `ok: true` with `supabase.adminConfigured: true`.
- Visiting a protected page while signed out redirects to the unified sign-in page.
- Staff sign-in and first-year activation work with the production OTP webhook.

The legacy `public/` pages are not served by this deployment. The legacy `/api/*` routes remain mounted but need their own Supabase Auth configuration if used.
