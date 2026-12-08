# ORIVA — Firebase Authentication Setup Guide

Firebase is used **strictly for authentication and email verification**. Do **not** create or use Cloud Firestore or Firebase Realtime Database.

## 1. Create the Firebase Project

1. Open: `https://console.firebase.google.com/`
2. Click **Create a project** (or **Add project**).
3. Enter the project name `ORIVA` and click **Continue**.
4. Disable or enable Google Analytics as you prefer, then click **Create project**.

## 2. Enable Email / Password Authentication

1. In the left sidebar, click **Build** → **Authentication**.
2. Click **Get started**.
3. Under **Sign-in method**, click **Email/Password**.
4. Toggle **Enable** on for Email/Password (leave Email link passwordless disabled unless desired) and click **Save**.

## 3. Configure Email Verification Templates

1. Inside **Authentication**, click the **Templates** tab at the top.
2. Review **Email address verification** and **Password reset** templates.
3. Firebase sends verification and password-reset emails automatically using these templates with zero extra email provider keys required.

## 4. Register the Web Application & Obtain Web Configuration

1. Click the gear icon next to **Project Overview** → **Project settings**.
2. Scroll down to **Your apps** and click the Web icon (`</>`).
3. Enter nickname `ORIVA Web` (leave Firebase Hosting unchecked) and click **Register app**.
4. Copy the six values from `firebaseConfig`:
   - `apiKey` → `NEXT_PUBLIC_FIREBASE_API_KEY`
   - `authDomain` → `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `projectId` → `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
   - `storageBucket` → `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `messagingSenderId` → `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `appId` → `NEXT_PUBLIC_FIREBASE_APP_ID`

> **Public vs. Secret Distinction**: Those 6 `NEXT_PUBLIC_FIREBASE_*` keys are intentionally public browser identifiers. Never confuse them with a Firebase Admin Service Account key (`FIREBASE_SERVICE_ACCOUNT_JSON`), which is strictly server-only.

## 5. Authorize Your Vercel & Preview Domains

1. Go to **Authentication** → **Settings** → **Authorized domains**.
2. Click **Add domain**.
3. Add your Google AI Studio preview domain and your Vercel production domain (for example, `oriva.vercel.app`).
4. Click **Add**.
