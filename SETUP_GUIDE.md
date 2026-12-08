# ORIVA — Master Setup Guide (Browser-Only)

Follow these stages in order. You do **not** need a terminal, PowerShell, or local Node.js installation.

## Order of Setup

1. **Firebase Authentication** — Follow `FIREBASE_SETUP.md`
2. **Supabase Database, Storage & Realtime** — Follow `SUPABASE_SETUP.md`
3. **Environment Variables** — Enter values in Google AI Studio Secrets (for preview) and Vercel (for production) using the table below
4. **GitHub & Vercel Deployment** — Follow `VERCEL_DEPLOYMENT_GUIDE.md`

---

## Complete Environment Variables Table

| Variable Name | Purpose | Type | Obtain From | Dashboard Location | Action | Where to Enter | Required For |
|---|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Firebase Web API key for client auth | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Firebase Authentication domain | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Firebase Project ID (also used for server JWT verification) | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Firebase app config identifier | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Firebase app sender ID | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Firebase web app ID | Public | Firebase Console | Project Settings → General → Your apps → Web app config | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project REST & Realtime URL | Public | Supabase Dashboard | Project Settings → Data API (or API) → Project URL | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase public publishable/anon key | Public | Supabase Dashboard | Project Settings → API Keys → `anon` / Publishable key | Copy existing value | Google AI Studio & Vercel | Both |
| `NEXT_PUBLIC_APP_URL` | Public URL used in Digital ORIVA ID verification QR codes | Public | Vercel Dashboard | Project Overview → Domains (e.g., `https://oriva.vercel.app`) | Copy your deployed URL | Vercel (and AI Studio preview URL) | Both |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase secret key for payment verification, signed URLs & audit logs | **Secret** | Supabase Dashboard | Project Settings → API Keys → `service_role` / Secret key | Copy existing value (Never prefix with `NEXT_PUBLIC_`) | Google AI Studio Secrets & Vercel | Both |
| `SUPER_ADMIN_EMAIL` | Verified email address automatically granted Super Admin role on sign-in | **Secret** | Your own email | Enter your personal/org admin email address | Type your verified email | Google AI Studio Secrets & Vercel | Both |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Optional single-line Firebase Admin JSON for custom role claims | **Secret** | Firebase Console | Project Settings → Service accounts → Generate new private key | Generate & copy JSON (optional) | Vercel / Google AI Studio Secrets | Optional |

---

## Initial Super Admin Provisioning

1. Set `SUPER_ADMIN_EMAIL` in your environment variables to your own email address.
2. Open ORIVA, click **Sign In** → **Create an account**, and register using that exact email address.
3. Click the verification link Firebase emails to you, then click **I Have Verified My Email**.
4. ORIVA automatically promotes your verified account to **Super Admin** and unlocks the **Administration** sidebar.
5. (If `SUPER_ADMIN_EMAIL` was left blank and zero Super Admins exist yet, an inline **Claim Initial Super Admin** banner appears once for the first verified user and locks permanently after one claim.)
