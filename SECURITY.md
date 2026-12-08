# ORIVA — Security Architecture & Safeguards

## 1. Identity & Token Verification
- **Firebase Authentication Only**: Registration, email verification, password reset, and sign-in are handled exclusively by Firebase Auth.
- **Verified Email Gate**: Unverified users are blocked on both client routes (`/verify-email`) and server API routes (`requireAuth` checks `emailVerified === true`).
- **Server-Side Cryptographic Verification**: Every protected `/api/*` endpoint verifies the `Authorization: Bearer <token>` Firebase ID token via `firebase-admin` or cryptographic RS256 verification against Google's official X509 certificates.

## 2. Database & Row Level Security
- **Firebase Third-Party Auth in Supabase**: Supabase verifies Firebase JWTs natively (`public.firebase_uid()` extracts `auth.jwt() ->> 'sub'`).
- **Role Authority**: Roles and granular permissions are stored in PostgreSQL (`user_roles`) and never trusted from client request payloads.
- **Initial Super Admin**: Provisioned securely via `SUPER_ADMIN_EMAIL` (server-side env var) or locked single-claim bootstrap when zero Super Admins exist.

## 3. Manual Payment & Ticketing Integrity
- **Server-Side Pricing**: Order totals are calculated exclusively from `ticket_types.price_amount` on the server.
- **Atomic Verification**: Payment verification (`/api/payments/[id]/verify`) verifies authorization, blocks duplicate payment verification (`409 Conflict`), blocks duplicate ticket issuance, checks remaining inventory, and records `verified_by` + `verified_at` + audit log entry.
- **Private Storage**: Application documents (`application-documents`), manual payment receipts (`payment-receipts`), and restricted documents (`org-documents`) live in private Supabase Storage buckets accessed solely through permission-checked, time-limited signed URLs.

## 4. Secret Boundaries
- `SUPABASE_SERVICE_ROLE_KEY`, `SUPER_ADMIN_EMAIL`, and `FIREBASE_SERVICE_ACCOUNT_JSON` exist strictly on the server (`process.env`) and are never exposed to browser bundles.
