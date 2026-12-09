# Premium Subscription, Membership & Entitlement System

This document describes the architecture, database schema, subscription lifecycle, centralized entitlement system, API endpoints, and web frontend workflows for the **Resonance Music Streaming Web Application**.

> **Note on Stack:** This repository runs a **NestJS (JavaScript) + PostgreSQL (`pg` + `node-pg-migrate`) + React 19 / Vite / TypeScript** web application. All subscription, entitlement, and payment business logic is implemented natively in this stack and targets the web application exclusively.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
  Web[React Web App\n/premium, /premium/checkout,\n/subscription, /admin] -->|JWT Bearer| API[NestJS Backend\nPremiumModule]
  API --> SubSvc[SubscriptionService]
  API --> PaySvc[PaymentService]
  API --> EntSvc[EntitlementService]
  API --> FamSvc[FamilyService]
  API --> StuSvc[StudentVerificationService]
  API --> Jobs[PremiumJobsService]

  PaySvc --> MoMo[MomoPaymentProvider]
  PaySvc --> VietQR[BankTransferPaymentProvider]
  Stream[StreamController\n/tracks/:id/stream] --> EntSvc

  SubSvc --> PG[(PostgreSQL)]
  PaySvc --> PG
  EntSvc --> PG
  FamSvc --> PG
  StuSvc --> PG
  StuSvc --> S3[(RustFS / MinIO)]
```

### Core Modules (`backend/src/premium/`)
- **`SubscriptionService`** (`subscription.service.js`): Database-driven plan catalog, checkout initiation, upgrade/downgrade scheduling, cancellation (preserving paid period), reactivation, renewal, and admin plan/subscription management.
- **`EntitlementService`** (`entitlement.service.js`): Single authoritative source of truth for feature access (`AD_FREE`, `HIGH_AUDIO_QUALITY`, `LOSSLESS_AUDIO`, `UNLIMITED_SKIPS`, `OFFLINE_DOWNLOAD`, `BACKGROUND_PLAYBACK`, `PREMIUM_CONTENT`, `EXCLUSIVE_PLAYLISTS`). Resolves direct subscriptions first, then active Family memberships, and synchronizes `users.is_premium`.
- **`PaymentService`** (`payment.service.js`) & **`payment-provider.js`**: Provider-agnostic payment orchestration supporting MoMo and VietQR bank transfers.
- **`FamilyService`** (`family.service.js`): Family group creation (requires active Family plan), expiring cryptographic invitation tokens, member limit enforcement, duplicate membership prevention, member removal, and leave workflows.
- **`StudentVerificationService`** (`student-verification.service.js`): Student verification applications with private document upload to RustFS/MinIO, admin approval/rejection, and 12-month eligibility expiration.
- **`PremiumJobsService`** (`premium-jobs.service.js`): Periodic idempotent maintenance sweep expiring elapsed subscriptions, pending payments, family invitations, and student verifications (automatically skipped when `NODE_ENV=test`).

---

## 2. Database Design (`backend/migrations/0020_create_premium_subscription_system.sql`)

```mermaid
erDiagram
  users ||--o{ user_subscriptions : has
  subscription_plans ||--o{ user_subscriptions : defines
  subscription_plans ||--o{ subscription_plan_features : includes
  subscription_features ||--o{ subscription_plan_features : maps
  user_subscriptions ||--o{ subscription_history : logs
  users ||--o{ payments : initiates
  payments ||--o{ payment_transactions : records
  payments ||--o{ payment_webhook_events : receives
  users ||--o| family_groups : owns
  family_groups ||--o{ family_members : contains
  family_groups ||--o{ family_invitations : sends
  users ||--o{ student_verifications : submits
```

### Key Integrity Constraints
- **`idx_user_subscriptions_one_active`**: Partial unique index on `user_subscriptions(user_id) WHERE status IN ('Active', 'PastDue')` preventing duplicate active subscriptions.
- **`family_members(user_id)` UNIQUE**: Prevents a user from belonging to multiple family groups simultaneously.
- **`payments(idempotency_key)` UNIQUE**: Prevents accidental duplicate payment sessions on double clicks or retries.
- **`payment_webhook_events(event_id)` UNIQUE**: Prevents webhook replay attacks.
- **`tracks.is_premium_only`**: Boolean flag checked server-side in `StreamController`.

### Seeded Plans (VND)
| Plan Code | Type | Monthly | Annual | Max Family |
|---|---|---|---|---|
| `free` | `free` | 0 ₫ | 0 ₫ | 1 |
| `individual` | `individual` | 59,000 ₫ | 590,000 ₫ | 1 |
| `student` | `student` | 29,500 ₫ | 295,000 ₫ | 1 |
| `family` | `family` | 99,000 ₫ | 990,000 ₫ | 6 |

All prices and feature mappings are stored in PostgreSQL and editable via the Admin Dashboard (`/admin` -> **Premium & Payments**).

---

## 3. Subscription Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Pending : Checkout created
  Pending --> Active : Verified Payment (MoMo IPN / Bank Webhook / Admin Reconcile)
  Pending --> Expired : Checkout TTL elapsed
  Active --> Cancelled : User cancels (keeps access until end_date)
  Cancelled --> Active : User reactivates before end_date
  Cancelled --> Expired : end_date reached
  Active --> Expired : end_date reached without renewal
  Active --> Suspended : Admin suspension or full refund
  Suspended --> Active : Admin reactivation
```

---

## 4. Backend API Reference

### Subscriptions (`/api/subscriptions`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/subscriptions/plans` | Public | List active plans and features from DB |
| `GET` | `/api/subscriptions/me` | JWT | Current subscription + resolved entitlements |
| `GET` | `/api/subscriptions/history` | JWT | Subscription lifecycle audit history |
| `POST` | `/api/subscriptions/checkout` | JWT | Start checkout (`planCode`, `billingInterval`, `provider`, `idempotencyKey`) |
| `POST` | `/api/subscriptions/upgrade` | JWT | Start upgrade checkout |
| `POST` | `/api/subscriptions/downgrade` | JWT | Schedule downgrade at period end |
| `POST` | `/api/subscriptions/cancel` | JWT | Cancel renewal while keeping paid access |
| `POST` | `/api/subscriptions/reactivate` | JWT | Reactivate a cancelled subscription before expiry |
| `POST` | `/api/subscriptions/renew` | JWT | Create renewal payment session |

### Payments (`/api/payments`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/payments/create` | JWT | Create payment directly for a plan |
| `GET` | `/api/payments/history` | JWT | Paginated/filtered payment history |
| `GET` | `/api/payments/:id` | JWT (Owner/Admin) | Payment status, QR/bank info, auto-expiry check |
| `POST` | `/api/payments/momo/callback` | MoMo HMAC | Verified MoMo IPN callback |
| `POST` | `/api/payments/bank-transfer/webhook` | Bank HMAC | Verified bank transfer webhook |

### Family (`/api/families`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/families` | JWT (Active Family Plan) | Create family group |
| `GET` | `/api/families/me` | JWT | Current family group, members, invitations |
| `POST` | `/api/families/invitations` | JWT (Owner) | Create expiring invitation token |
| `POST` | `/api/families/invitations/accept` | JWT | Accept invitation via token |
| `DELETE` | `/api/families/members/:userId` | JWT (Owner) | Remove family member |
| `POST` | `/api/families/leave` | JWT (Member) | Leave family group |

### Student Verification (`/api/student-verifications` & `/api/admin/student-verifications`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/student-verifications` | JWT (Multipart) | Submit school details & ID proof (JPG/PNG/WebP/PDF) |
| `GET` | `/api/student-verifications/me` | JWT | Latest verification & submission history |
| `GET` | `/api/admin/student-verifications` | Admin | List applications (filterable by status) |
| `POST` | `/api/admin/student-verifications/:id/approve` | Admin | Approve verification (12-month validity) |
| `POST` | `/api/admin/student-verifications/:id/reject` | Admin | Reject application with reason |

### Admin Management (`/api/admin`)
- `GET /api/admin/plans`, `POST /api/admin/plans`, `PUT /api/admin/plans/:id`
- `GET /api/admin/subscriptions`, `POST /api/admin/subscriptions/:id/suspend`, `POST /api/admin/subscriptions/:id/reactivate`
- `GET /api/admin/payments`, `POST /api/admin/payments/:id/reconcile`, `POST /api/admin/payments/:id/refund`
- `GET /api/admin/families`

---

## 5. Streaming Entitlement Enforcement
In `backend/src/track/stream.controller.js`:
- Tracks with `is_premium_only = true` require the `PREMIUM_CONTENT` entitlement.
- Requests with `?quality=lossless` require the `LOSSLESS_AUDIO` entitlement.
- Unauthorized requests receive HTTP `403` with `{ code: "PREMIUM_REQUIRED", message: "..." }`.

---

## 6. Web Frontend Pages
- **`/premium`** (`PremiumPage.tsx`): Hero, benefits, monthly/annual toggle with savings, DB-driven plan cards, Free vs Premium comparison table, FAQ.
- **`/premium/checkout`** (`CheckoutPage.tsx`): Plan/interval/provider selection, idempotent submission, VietQR code + bank details + copy buttons + expiration countdown + MoMo redirect + live 5s polling.
- **`/subscription`** (`SubscriptionPage.tsx`): Tabbed dashboard for Overview & Subscription History, Payment History (filter/sort/pagination/receipt), Family Group management, and Student Verification uploads.
- **`/admin`** (`AdminPremiumSection.tsx`): Admin tabs for Plans, Subscriptions, Payments (Reconcile & Refund), and Student Verifications.
