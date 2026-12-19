# DBIT Campus Portal — College Communication, Navigation & Guidance System

A mobile-first campus portal for **Don Bosco Institute of Technology (DBIT), Kumbalagodu, Mysore Road, Bengaluru 560074**.

It connects first-year students with faculty, clubs, notices, recordings and a Google 3D campus map — without needing a WhatsApp group or sharing personal phone numbers.

## Repository contents

This repository contains two related pieces:

- **Full-stack app (`src/`, `public/`, `supabase/`, `package.json`)** — Express API with Supabase auth/backend. To run it, copy `.env.example` to `.env` and fill in the Supabase credentials, apply the migrations in `supabase/migrations`, run `npm install`, then `npm start` (default `http://localhost:3000`). Express serves the pages in `public/`.
- **Standalone frontend portal (root `index.html`, `assets/`, and the root-level page folders)** — the client-side demo portal documented below. It needs no backend or Supabase: open root `index.html` through any static server (or host these files on GitHub Pages). Demo data is stored in the browser.

The rest of this README covers the standalone frontend portal.

---

## Quick start (standalone frontend portal)

One command starts a local server that serves the combined Student + Faculty/Admin portal:

```bash
npm run demo
```

Open **http://localhost:4173/** (the actual URL is printed in the terminal).

- No `npm install`, backend, Supabase or `.env` is needed for this demo server — it uses only Node's built-in modules.
- Port `4173` is chosen to avoid clashing with the Express backend on `3000`. If the port is busy, the server automatically tries the next ports; you can also set one with `PORT=4174 npm run demo` (PowerShell: `$env:PORT=4174; npm run demo`).
- `scripts/serve-portal.js` exposes only the portal pages and `assets/`; it never serves `.env`, `.git`, `src/`, `public/`, `supabase/`, `node_modules` or other backend files.

The root `index.html` is now the **single sign-in page** for both portals. Use the **Student** and **Faculty / Admin** tabs at the top; every feature of each portal is still on its own page and no separate link is needed. A signed-in session goes straight to the correct portal, and the unified page can also be opened with `?role=staff` or `?role=student`.

> Opening `index.html` directly as a `file://` path will not work because login uses Web Crypto and browser storage. Serve it through `npm run demo` (or any static server / GitHub Pages).

---

## Demo details (demo mode is ON by default)

These are defined in `assets/js/shared/config.js` under `demo`.

| Purpose | Value |
| --- | --- |
| Demo staff sign-in (faculty + admin view) | `faculty@dbit.edu.in` or `faculty` / `Dbit@2026` |
| Demo student sign-in | `DBIT-FY26-0001` / `Student@2026` |
| Demo first-year class code | `DBIT-FY26` |

- The demo staff account has the unified **staff** role. There is no separate admin account: faculty sign in once and get the admin/management view alongside their portfolio.
- The demo helpers on the login pages are only shown while `demoMode: true`.
- **Change the demo secrets and set `demoMode: false` before sharing a real deployment.** In demo mode the activation OTP is displayed on screen; real OTP delivery requires `window.DBIT_OTP_SENDER` and a backend.

### Trying first-year activation

1. On the student sign-in card choose **I'm new here**.
2. Enter a class code (use `DBIT-FY26` in demo mode), full name, branch and section.
3. Set a password, then enter the 6-digit code shown in the demo box.
4. The account receives a temporary student ID such as `DBIT-FY26-0002` and can sign in immediately — no USN or college email needed.

First-year safeguards:

- Only an active class code created by faculty works. Codes can be branch-restricted, limited by days/number of students, switched off or deleted from the staff panel.
- One name can only activate once per branch + section (normalised, case-insensitive), so another student cannot claim an existing student's account.
- Staff can later disable, delete or generate a 15-minute password reset code for any first-year account from the Admin Panel.

---

## What works

### Unified sign-in
- Root `index.html` — one page with **Student** and **Faculty / Admin** tabs. Student side: sign in, **I'm new here** first-year activation wizard, and forgot-password recovery. Faculty/Admin side: one staff sign-in. Signing out always returns to this page.

### Student pages
- `student-home/StudentHome.html` — signed-in profile details from the session.
- `clubs-directory/ClubsDirectory.html` — browse clubs published by staff, see each club leader's photo, and submit membership requests.
- `faculty-directory/FacultyDirectory.html` — view faculty portfolios and send private messages (student phone number is never shown).
- `live-recordings/LiveRecordings.html` — browse published recordings/podcasts/workshops, with its own **Recordings** button in the student bottom taskbar.
- `noticeboard/Noticeboard.html` — ongoing and upcoming notices.
- `campus-map/CampusMap.html` — Google 3D campus map (or keyless satellite fallback) with verified stops.

### Staff (faculty + admin) pages
- `admin-panel/AdminPanel.html` — faculty portfolio/resume/social links, first-year class-code management, first-year account management (reset codes, disable/enable, delete) and links to all management modules.
- `admin-clubs/AdminClubs.html` — add, edit or delete clubs, attach leader and team member photos, and approve/decline join requests.
- `admin-chat/AdminFacultyChat.html` — student conversation inbox with replies.
- `admin-recordings/AdminRecordings.html` — publish and delete recordings.
- `admin-notices/AdminNotices.html` — publish and delete notices.
- `admin-map/AdminMap.html` — preview the campus map and add/edit/delete stops with validated coordinates.

All data created in the staff pages is immediately visible on the matching student pages in the same browser (persisted in `localStorage`).

> `student-login/StudentLogin.html` and `admin-login/AdminLogin.html` are kept as standalone compatibility pages, but normal use starts at the unified root URL. Unauthenticated visits to any protected page redirect to the unified page with the right tab and return to the requested page after sign-in.

---

## Google 3D campus map setup

The map module lives in `assets/js/shared/map.js` and reads settings from `assets/js/shared/config.js`:

```js
googleMaps: {
  apiKey: '',        // <-- put your Google Maps JavaScript API key here
  mapId: '',         // optional Map ID for styling
  center: { lat: 12.8822713, lng: 77.4448709 },
  tilt: 62,
  heading: 0,
  range: 520,
  fallbackZoom: 18
}
```

### To switch on the photorealistic 3D map

1. In [Google Cloud Console](https://console.cloud.google.com/) create/select a project and enable billing.
2. Enable **Maps JavaScript API** and **Map Tiles API**.
3. Create an API key and restrict it:
   - Application restriction: **HTTP referrers (websites)** — add your deployed domain and `http://localhost:*/*` for local testing.
   - API restriction: **Maps JavaScript API** and **Map Tiles API**.
4. Paste the key into `googleMaps.apiKey` in `assets/js/shared/config.js` (and optionally set `googleMaps.mapId`).
5. Reload the map pages.

When a key is present the map uses the Google Photorealistic 3D Maps JavaScript API (`maps3d`, `Map3DElement`). If the key is missing, WebGL is unavailable, or the 3D library fails/times out, it automatically falls back to a keyless Google satellite embed using the same coordinates.

### Verified campus stops seeded on first run

| Stop | Category | Latitude | Longitude |
| --- | --- | --- | --- |
| Main Academic Block (includes ground-floor library) | Academic | 12.881902 | 77.444583 |
| Central Garden | Student Life | 12.882210 | 77.444512 |
| DBIT Playground | Student Life | 12.882810 | 77.445632 |
| Don Bosco Girls Hostel | Student Life | 12.881055 | 77.445639 |
| Kumbalagodu Bus Stop | Access | 12.879323 | 77.445708 |

Campus pin: **12.8822713, 77.4448709** (Don Bosco Institute of Technology, Mysore Road, Kumbalagodu, Bengaluru 560074). Only add new stops with verified coordinates from Google Maps (right-click a point → copy coordinates).

> API keys used in browser code are always visible to visitors. Always restrict your key by HTTP referrer and Google Cloud quotas. For a public production launch, proxy map requests or move sensitive operations to a backend.

---

## How auth is structured

- `assets/js/shared/guard.js` runs synchronously in `<head>` on every protected page. It reads the `data-role` (`student` or `staff`) and redirects unauthenticated or wrong-role visitors to the unified root page with `role` (correct tab) and `next` (return page) before the page content paints.
- `assets/js/shared/app.js` exposes `window.DBIT`:
  - passwords are hashed with PBKDF2-SHA256 (Web Crypto), never stored in plain text in `localStorage`;
  - sessions have a role, expiry and server-style session token record (demo);
  - unknown account lookups still do a dummy hash derivation to reduce timing differences;
  - repeated failures trigger a progressive lockout;
  - sign-in is separated by role: a staff account cannot sign in on the Student tab and a student account cannot sign in on the Faculty/Admin tab, even though both forms share one page;
  - sign-out clears the session and returns to the unified page with the matching tab selected.
- `assets/js/shared/auth-pages.js` controls the unified page and the two standalone compatibility login pages (student tabs, activation steps, OTP cooldown/resend, recovery, staff sign-in, demo autofill). It detects which forms exist on the page, so both forms work on the root page without conflicting.
- `assets/js/shared/unified-login.js` only switches the **Student** / **Faculty / Admin** tab panels, hero copy and `?role=` URL on the root page.
- `assets/js/shared/helpers.js`, `assets/js/student/page-*.js` and `assets/js/staff/page-*.js` contain the shared helpers and the controllers for the student and staff pages.

Every protected page loads scripts in this order at the end of `<body>`: `assets/js/shared/config.js` → `assets/js/shared/app.js` → `assets/js/shared/helpers.js` → page/map controller(s).

### No fake Google OAuth button

There is deliberately **no "Continue with Google" button**, because no Google OAuth client is configured. A real OAuth integration can be added later behind `window.DBIT` without changing the page flows.

---

## Project layout

```
index.html                  Unified Student + Faculty/Admin sign-in page (single entry)
scripts/
  serve-portal.js           Single localhost demo server (`npm run demo`)
assets/
  css/
    base.css                Theme tokens, fonts, paper canvas and mobile app shell
    app.css                 Shared components: cards, buttons, taskbar, club photos, map, toast, OTP
  js/
    shared/                 Module 1 — shared core and login controllers
      config.js             Demo flags, policies, seeds, Google Maps settings
      tailwind-config.js    Shared Tailwind CDN theme (no inline config in pages)
      app.js                window.DBIT auth, session, admin & data APIs
      auth-pages.js         Sign-in, activation, recovery & staff login controller
      unified-login.js      Student / Faculty-Admin tab switcher for index.html
      guard.js              Synchronous route guard
      helpers.js            Shared page controller helpers (safeImage, emptyCard, etc.)
      map.js                Google 3D / satellite fallback map module
    student/                Module 2 — student page controllers
      page-home.js, page-clubs.js, page-faculty.js, page-notices.js,
      page-recordings.js, page-map.js
    staff/                  Module 3 — staff (faculty + admin) page controllers
      page-admin.js, page-admin-clubs.js, page-admin-chat.js,
      page-admin-notices.js, page-admin-recordings.js
student-login/              Standalone student compatibility login page
admin-login/                Standalone staff compatibility login page
student-home/               Student dashboard
clubs-directory/            Student clubs + join request
faculty-directory/          Faculty profiles + private chat
live-recordings/            Student recordings archive
noticeboard/                Student noticeboard
campus-map/                 Student Google 3D / satellite campus map
admin-panel/                Faculty portfolio + first-year access management
admin-clubs/                Manage clubs + join requests
admin-chat/                 Faculty inbox / student chat replies
admin-recordings/           Manage recordings
admin-notices/              Manage notices
admin-map/                  Manage map stops + live map preview
```

Every page keeps its markup, styling and behaviour in separate files: HTML pages contain no inline `<style>` or inline Tailwind config; shared styling lives in `assets/css/`; behaviour is split across the three `assets/js/` module folders (`shared/`, `student/`, `staff/`).

---

## Demo limitations / what needs a backend for production

This build is a complete working front-end demo. Browser storage is per-browser and can be inspected or cleared by the user, so it is **not** a substitute for a server for real college use. A production version needs:

1. A backend database/API for students, staff, class codes, clubs, messages, notices, recordings and map stops.
2. Real OTP delivery (SMS/email) via `window.DBIT_OTP_SENDER`, plus rate limiting on the server.
3. Real file storage for resumes, circular attachments, recording media and club leader photos (the demo stores file names only for resumes/attachments/media, and compresses club photos to small square JPEG data URLs inside `localStorage`).
4. Real Google OAuth / institutional SSO if required later.
5. HTTPS hosting with a restricted Google Maps API key.
6. Replacing the client-side `window.DBIT` implementation with API calls while keeping the same page controllers.

The legacy single-file prototype that originally lived in `index.html` is preserved in the git history; the current `index.html` is the unified Student + Faculty/Admin sign-in entry page.
