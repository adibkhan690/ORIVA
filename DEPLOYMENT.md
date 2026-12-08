# ORIVA — Deployment & Maintenance Notes

- **Primary Production Host**: Vercel (Next.js App Router serverless functions + edge static assets).
- **Database Migrations**: Stored under `/supabase/migrations/` in chronological order (`0001_oriva_schema.sql`, `0002_oriva_rls_and_seed.sql`). Apply new migrations via Supabase SQL Editor before deploying dependent application changes.
- **Health Check Endpoint**: Visit `/api/health` on any deployment to verify integration readiness (`firebaseConfigured`, `supabaseClientConfigured`, `supabaseServerConfigured`, `databaseConnected`, `hasSuperAdmin`).
- **Zero Local Filesystem Reliance**: All uploaded avatars, application PDFs, payment receipts, and Knowledge Base documents persist in Supabase Storage buckets.
