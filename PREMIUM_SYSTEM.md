# Simplified Single-Plan Premium Subscription System

This document describes the refactored **Single Premium Plan** subscription architecture for the **Resonance Music Streaming Web Application** (NestJS + PostgreSQL + React 19/Vite).

---

## 1. Subscription Model

There is exactly **one subscription type: Premium**, with **two billing intervals**:

| Billing Option | Code | Interval | Duration | Default Price (VND) | Features |
|---|---|---|---|---|---|
| **Premium Monthly** | `premium_monthly` | `monthly` | 1 month | 59,000 ₫ | Full Premium feature set |
| **Premium Yearly** | `premium_yearly` | `yearly` | 12 months | 590,000 ₫ | Full Premium feature set (identical) |

- Users without an active Premium subscription automatically receive **Free** access.
- Prices and active/inactive status are managed in PostgreSQL and editable from the Admin Dashboard (`/admin` → **Premium & Payments**).
- Obsolete Individual, Student, and Family tiers, family groups/invitations, and student verifications have been removed via migration `0021_simplify_single_premium_plan.sql` while safely migrating and preserving all existing user accounts, subscriptions, and payment history.

---

## 2. Centralized Entitlement Service (`backend/src/premium/entitlement.service.js`)

All active (or cancelled-within-paid-period) Premium subscribers receive the exact same feature set regardless of whether they chose Monthly or Yearly billing:

- `AD_FREE`
- `HIGH_AUDIO_QUALITY`
- `LOSSLESS_AUDIO`
- `UNLIMITED_SKIPS`
- `OFFLINE_DOWNLOAD`
- `BACKGROUND_PLAYBACK`
- `PREMIUM_CONTENT`
- `EXCLUSIVE_PLAYLISTS`

Key methods:
- `hasActivePremiumSubscription(userId)`
- `hasFeature(userId, featureCode)`
- `assertFeature(userId, featureCode)`
- `getUserEntitlements(userId)`

`StreamController` (`backend/src/track/stream.controller.js`) enforces `PREMIUM_CONTENT` for `is_premium_only` tracks and `LOSSLESS_AUDIO` for `?quality=lossless` (`403 PREMIUM_REQUIRED`).

---

## 3. Billing Interval Switching & Lifecycle

- **Duplicate Prevention:** Partial unique index `idx_user_subscriptions_one_active` + server-side check in `SubscriptionService.checkout()` prevent duplicate active Premium subscriptions.
- **Monthly → Yearly:** Initiates a Yearly checkout payment linked to the active subscription; upon verified payment confirmation, updates the subscription to `yearly` and extends `end_date` by 12 months.
- **Yearly → Monthly:** Schedules `pending_plan_id = premium_monthly.id` to take effect at the end of the current paid period with no extra charge.
- **Cancellation:** Marks subscription `Cancelled`, disables `auto_renew`, and preserves Premium access until `end_date`.
- **Expiration:** `PremiumJobsService` (`premium-jobs.service.js`) periodically expires elapsed subscriptions and pending payments and sets `users.is_premium = FALSE`.

---

## 4. API Endpoints

### Subscriptions (`/api/subscriptions`)
- `GET /api/subscriptions/plans` — Active Premium Monthly & Yearly options (DB-driven)
- `GET /api/subscriptions/me` — Current subscription & resolved entitlements
- `GET /api/subscriptions/history` — Subscription lifecycle history
- `POST /api/subscriptions/checkout` — Create pending subscription & payment (`billingInterval: 'monthly' | 'yearly'`, `provider: 'vnpay' | 'bank_transfer' | 'momo'`)
- `POST /api/subscriptions/switch-interval` — Switch between Monthly and Yearly billing
- `POST /api/subscriptions/renew` — Renew/extend subscription
- `POST /api/subscriptions/cancel` — Cancel renewal (keeps paid access until `end_date`)
- `POST /api/subscriptions/reactivate` — Reactivate cancelled subscription before `end_date`

### Payments (`/api/payments`)
- `POST /api/payments/create`
- `GET /api/payments/history`
- `GET /api/payments/:id`
- `GET` & `POST /api/payments/vnpay/ipn` (VNPay HMAC-SHA512 IPN)
- `POST /api/payments/bank-transfer/webhook` (VietQR HMAC-SHA256 webhook)
- `POST /api/payments/momo/callback` (MoMo HMAC-SHA256 IPN)

### Admin (`/api/admin`)
- `GET /api/admin/plans`, `PUT /api/admin/plans/:id` (edit Monthly/Yearly prices & active status)
- `GET /api/admin/subscriptions`, `POST /api/admin/subscriptions/:id/suspend`, `POST /api/admin/subscriptions/:id/reactivate`
- `GET /api/admin/payments`, `POST /api/admin/payments/:id/reconcile`, `POST /api/admin/payments/:id/refund`

---

## 5. Web Frontend Pages
- **`/premium`** (`PremiumPage.tsx`): Single **Premium** offering with `[ Monthly ] [ Yearly ]` segmented toggle, dynamic DB pricing, annual savings, unified feature list, and Subscribe CTA.
- **`/premium/checkout`** (`CheckoutPage.tsx`): Premium checkout with Monthly/Yearly selector, **VNPay QR** (default) / VietQR / MoMo, countdown timer, and 5s server-verified status polling.
- **`/subscription`** (`SubscriptionPage.tsx`): Overview (status, billing interval, dates, auto-renew, switch interval, cancel, reactivate, renew, history) + Payment History.
- **`/admin`** (`AdminPremiumSection.tsx`): Premium Pricing, Subscriptions, and Payments management.
