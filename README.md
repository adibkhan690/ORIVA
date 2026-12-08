# ORIVA — Organizational Operating Platform

ORIVA is an organizational operating platform combining application-based membership governance, four official departmental workspaces, event management, guest and member ticketing with manual payment verification, scannable Digital ORIVA IDs, an internal Knowledge Base, performance analytics, and support intake.

## Architecture Summary

- **Frontend & Server Routes**: Next.js App Router + React + TypeScript + Tailwind CSS
- **Authentication & Email Verification**: Firebase Authentication (exclusively for user identity, login, email verification, and password reset)
- **Database, Storage & Realtime**: Supabase PostgreSQL + Supabase Storage + Supabase Realtime (Single Source of Truth, authenticated via Supabase's official Firebase Third-Party Auth integration)
- **Production Hosting**: Vercel via GitHub repository integration

## Official Departments

1. Research and Development
2. HR and Administration
3. Sponsors and Partnerships
4. Marketing and Promotion

## Setup Documentation

- `SETUP_GUIDE.md` — Complete ordered setup checklist and Environment Variables table
- `FIREBASE_SETUP.md` — Step-by-step Firebase Authentication setup
- `SUPABASE_SETUP.md` — Step-by-step Supabase PostgreSQL, Firebase JWT trust, RLS, Storage, and Realtime setup
- `VERCEL_DEPLOYMENT_GUIDE.md` — Step-by-step GitHub + Vercel browser-only deployment checklist
- `DEPLOYMENT.md` — Ongoing maintenance and deployment notes
- `SECURITY.md` — Security architecture, RBAC, and storage rules
