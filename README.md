# Origami For Good Nepal

A multi-page chapter website with public programs, events, gallery and team pages, a volunteer application, a volunteer dashboard, and an admin workspace.

## Run locally

Use Node.js 22.13 or newer. The server uses Node's built-in SQLite support.

1. In PowerShell, copy `.env.example` to `.env` with `Copy-Item .env.example .env`.
2. Open `.env` and set `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Choose a long, unique password and keep the file private.
3. Install dependencies once with `npm.cmd install`, then start the site with `npm.cmd start`.
4. Open `http://localhost:3000`.

In PowerShell, use `npm.cmd` to avoid the blocked `npm.ps1` shim. In Command Prompt, use `npm install` and `npm start`.

The administrator is created at first startup when no admin account exists. If the database already has an administrator, changing `.env` does not change that account's password. Sign in to the volunteer portal from the site header.

## Pages

- `/` Home, chapter introduction, programs and contact form.
- `/programs` Programs and past activities.
- `/events` Chapter events, sorted newest first.
- `/gallery` Gallery.
- `/team` Chapter team.
- `/get-involved` Volunteer application.
- `/#portal` Volunteer and administrator sign-in.

The admin workspace can publish and edit programs, events, gallery entries and team members. The volunteer dashboard groups hours, event attendance and account settings into tabs. Admins can search volunteers, view their application and activity, and reset passwords.

## Email delivery

Contact messages and volunteer applications are saved in the admin Inbox. To also send them by email, set `GMAIL_USER`, `GMAIL_APP_PASSWORD` and `CONTACT_EMAIL` in `.env`. `GMAIL_APP_PASSWORD` is a Google App Password, not the normal Gmail password. Restart the server after changing environment values.

## Storage and deployment

Local runs use SQLite at `data/ofg.sqlite` and store uploaded images in `public/uploads`. These files are excluded from Git.

Vercel runs the `/api` routes as serverless functions. It uses Neon Postgres for accounts, events, attendance, hour logs and messages, and Vercel Blob for uploaded images. The Vercel database is initialized with the starter programs, gallery and team entries on first use; local SQLite data is not automatically migrated.

To deploy on Vercel:

1. Import `hiteshhighest/OFGNepal` from the Vercel dashboard and use the `main` branch.
2. Connect a Neon Postgres database through Vercel Marketplace so `DATABASE_URL` is available to the project.
3. Create a **public** Vercel Blob store and connect it to the project. Uploaded gallery images are intended to be publicly viewable.
4. Add `ADMIN_EMAIL`, `ADMIN_PASSWORD` and a random `SESSION_SECRET` of at least 32 characters to Vercel Production environment variables. Keep these private. The first API request creates the admin account if one does not exist.
5. Optionally set `GMAIL_USER`, `GMAIL_APP_PASSWORD` and `CONTACT_EMAIL` for email delivery. Redeploy after changing environment variables.

For self-hosting, use one Node server with persistent storage and HTTPS. Set `NODE_ENV=production` so session cookies use the Secure flag. Review the chapter's privacy and retention practices before collecting volunteer information.

## Editorial notes

Initial program, gallery and team entries are starter content based on the chapter material already in the repository. The photos are illustrative and should be replaced with approved OFG Nepal images before publication.
# OFGNepal
