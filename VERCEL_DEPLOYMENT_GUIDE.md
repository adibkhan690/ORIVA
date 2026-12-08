# ORIVA — Vercel Deployment Guide (Browser-Only Checklist)

Follow these exact browser steps to save ORIVA to GitHub and deploy to Vercel without using any terminal or local tools.

## 1. Save ORIVA Source Code to GitHub

1. In Google AI Studio, click the **GitHub / Export** icon in the top toolbar.
2. Authorize your GitHub account if prompted.
3. Choose **Create new repository** (or select an existing empty repository) and name it **`oriva`**.
4. Save and push all project files to the `main` branch.
5. Open `https://github.com/` and verify your `oriva` repository contains `app/`, `components/`, `lib/`, `supabase/migrations/`, and `package.json`.

## 2. Connect GitHub to Vercel & Import Repository

1. Open: `https://vercel.com/`
2. Click **Sign Up** or **Log In** and select **Continue with GitHub**.
3. On the Vercel Dashboard, click **Add New...** → **Project**.
4. Under **Import Git Repository**, locate **`oriva`** and click **Import**.

## 3. Configure Project Settings

1. **Project Name**: Enter `oriva`.
2. **Framework Preset**: Confirm **Next.js** is automatically selected.
3. **Root Directory**: Leave as `./` (repository root).
4. **Build and Output Settings**: Leave **Build Command**, **Output Directory**, and **Install Command** set to their automatic defaults.

## 4. Add Environment Variables in Vercel

Expand the **Environment Variables** section and add every variable from `SETUP_GUIDE.md`:

- Select **Production** and **Preview** checkboxes for all variables (`Development` optional).
- Add the 6 `NEXT_PUBLIC_FIREBASE_*` variables.
- Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- Add `NEXT_PUBLIC_APP_URL` (e.g., `https://oriva.vercel.app` — update if Vercel assigns a custom suffix, then redeploy once).
- Add server-only secrets: `SUPABASE_SERVICE_ROLE_KEY`, `SUPER_ADMIN_EMAIL`, and optionally `FIREBASE_SERVICE_ACCOUNT_JSON`.

## 5. Deploy & Verify

1. Click **Deploy** and wait ~1–2 minutes for the build to finish.
2. Click the generated `.vercel.app` domain to open your live ORIVA platform.
3. Copy that exact domain into **Firebase Console → Authentication → Settings → Authorized domains** (see `FIREBASE_SETUP.md`).
4. Verify:
   - Public pages (`/`, `/departments`, `/events`, `/membership`) load cleanly.
   - Sign up with your `SUPER_ADMIN_EMAIL` account, verify your email, and confirm you access `/dashboard` and `/admin`.
   - Open `/api/health` in your browser and confirm `firebaseConfigured`, `supabaseClientConfigured`, `supabaseServerConfigured`, and `databaseConnected` are all `true`.

## 6. Updating ORIVA After Changes

Whenever you save updates from Google AI Studio to your `oriva` GitHub repository on `main`, Vercel automatically builds and deploys the new production version. Pull requests or feature branches automatically generate Preview Deployments. Your Supabase data and environment variables remain intact across deployments.
