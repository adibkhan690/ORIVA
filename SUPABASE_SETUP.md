# ORIVA — Supabase Setup Guide

Supabase PostgreSQL is the **Single Source of Truth** for all ORIVA data, files, and real-time updates.

## 1. Create the Supabase Project

1. Open: `https://supabase.com/dashboard`
2. Click **New project**.
3. Select your organization, name the project `oriva`, choose a strong database password, and select the region closest to your users.
4. Click **Create new project** and wait ~1–2 minutes for provisioning.

## 2. Obtain Your Project URL & Keys

1. In the left sidebar, click **Project Settings** (gear icon) → **API Keys** (or **API**).
2. Copy:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **`anon` / Publishable key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **`service_role` / Secret key** → `SUPABASE_SERVICE_ROLE_KEY` (**Keep secret! Never use `NEXT_PUBLIC_`.**)

## 3. Configure Firebase as a Third-Party Auth Provider

1. In the left sidebar, click **Authentication** → **Sign In / Providers** (or **Third-Party Auth**).
2. Scroll to **Third-Party Auth** and click **Add provider** → **Firebase**.
3. Enter your **Firebase Project ID** (the exact value of `NEXT_PUBLIC_FIREBASE_PROJECT_ID`).
4. Click **Save**.
5. Supabase now validates Firebase-issued JWTs automatically on database, Storage, and Realtime requests.

## 4. Apply the ORIVA SQL Migrations

1. In the left sidebar, click **SQL Editor** → **New query**.
2. Open `/supabase/migrations/0001_oriva_schema.sql` from this repository, copy all contents, paste into the SQL Editor, and click **Run**.
3. Confirm it succeeds with zero errors.
4. Click **New query** again, open `/supabase/migrations/0002_oriva_rls_and_seed.sql`, copy all contents, paste into the SQL Editor, and click **Run**.

This automatically creates:
- All 20 relational tables with foreign keys and indexes
- Row Level Security (RLS) policies validating Firebase JWT `sub`
- Supabase Realtime publications across live tables
- All 5 Storage buckets (`public-assets`, `profile-avatars`, `application-documents`, `payment-receipts`, `org-documents`)
- The 4 official ORIVA departments, permissions, event categories, and default settings

## 5. Verify Storage Buckets & Realtime

1. Click **Storage** in the left sidebar and confirm all 5 buckets appear (`application-documents`, `payment-receipts`, and `org-documents` should show as Private).
2. Click **Database** → **Publications** → `supabase_realtime` and verify that `membership_applications`, `memberships`, `events`, `ticket_types`, `orders`, `payments`, `tasks`, `announcements`, `support_requests`, and `audit_logs` are enabled.
