# Payment Integration Guide (MoMo & VietQR)

This guide explains how to configure, test, verify, and operate **MoMo E-Wallet** and **VietQR / Bank Transfer** payments in the Resonance backend (`backend/src/premium/`).

---

## 1. Payment Provider Abstraction

All payment logic is decoupled behind `PaymentProvider` in `backend/src/premium/payment-provider.js`:
- **`MomoPaymentProvider`**: Implements MoMo v2 Capture Wallet creation (`POST /v2/gateway/api/create`) and HMAC-SHA256 IPN callback verification.
- **`BankTransferPaymentProvider`**: Generates official VietQR image URLs (`https://img.vietqr.io/image/{BIN}-{ACCOUNT}-compact2.png`) with unique reference codes (`RES...`) and verifies signed bank-transfer webhooks via HMAC-SHA256.

> **Security Rule:** Generating a VietQR image or redirecting to MoMo **never** activates Premium. Subscription activation happens **exclusively** inside a PostgreSQL transaction (`withTransaction`) after:
> 1. A valid signed MoMo IPN callback (`POST /api/payments/momo/callback`), OR
> 2. A valid signed Bank Transfer webhook (`POST /api/payments/bank-transfer/webhook`), OR
> 3. An authorized administrator's manual reconciliation (`POST /api/admin/payments/:id/reconcile`).

---

## 2. Environment Variables (`backend/.env`)

Add the following variables (also documented in `backend/.env.example`):

```env
# MoMo E-Wallet (v2 API)
MOMO_PARTNER_CODE=your_momo_partner_code
MOMO_ACCESS_KEY=your_momo_access_key
MOMO_SECRET_KEY=your_momo_secret_key
MOMO_ENDPOINT=https://test-payment.momo.vn/v2/gateway/api/create
MOMO_REDIRECT_URL=http://localhost:5173/premium/checkout
MOMO_IPN_URL=https://your-public-backend-domain/api/payments/momo/callback

# VietQR / Bank Transfer
VIETQR_BANK_BIN=970422
VIETQR_BANK_NAME=MB Bank
VIETQR_ACCOUNT_NO=0123456789
VIETQR_ACCOUNT_NAME=RESONANCE MUSIC
BANK_WEBHOOK_SECRET=replace_with_strong_random_secret_32_chars_min
```

Never commit real merchant credentials or webhook secrets to Git.

---

## 3. Signature Verification & Replay Protection

### MoMo IPN (`POST /api/payments/momo/callback`)
The backend recomputes `HMAC-SHA256(MOMO_SECRET_KEY, rawString)` over the canonical MoMo v2 field order:
```text
accessKey=...&amount=...&extraData=...&message=...&orderId=...&orderInfo=...&orderType=...&partnerCode=...&payType=...&requestId=...&responseTime=...&resultCode=...&transId=...
```
Comparison uses `crypto.timingSafeEqual`.

### Bank Transfer Webhook (`POST /api/payments/bank-transfer/webhook`)
Pass the signature in header `x-webhook-signature` (or `payload.signature`). The backend computes `HMAC-SHA256(BANK_WEBHOOK_SECRET, rawString)` over:
```text
${eventId}|${referenceCode}|${amount}|${currency}|${status}|${providerTransId}
```

### Transaction Integrity Checks
Every verified callback runs inside a single PostgreSQL transaction:
1. **Replay Protection**: Checks `payment_webhook_events(event_id)`. Duplicate deliveries return `{ duplicate: true, status: 'already_processed' }` without re-applying side effects.
2. **Row Locking**: Locks the payment with `SELECT ... FROM payments WHERE reference_code = $1 FOR UPDATE`.
3. **Amount & Currency Validation**: Rejects mismatched VND amounts or non-VND currencies and logs a high-severity `SECURITY_AUDIT` event (`payment_amount_mismatch`).
4. **Activation**: Only `status === 'Succeeded'` creates/extends `user_subscriptions`, logs `subscription_history`, updates `users.is_premium = TRUE`, and dispatches an async confirmation email. Failed/cancelled/expired callbacks never grant Premium.

---

## 4. Sandbox & Local Testing

### Option A: Automated Unit Tests
```bash
npm --prefix backend test -- src/premium/premium.spec.js
```
Verifies MoMo HMAC signing/tampering rejection, VietQR generation, bank webhook HMAC verification, replay protection, amount mismatch rejection, refund eligibility, and entitlement/admin authorization.

### Option B: Local VietQR + Signed Webhook Test
1. Run migration `0020_create_premium_subscription_system.sql`:
   ```bash
   npm --prefix backend run migrate:up
   ```
2. Start backend & frontend, sign in, visit `/premium`, select a plan, and create a **VietQR / Bank Transfer** payment. Note the `referenceCode` (e.g., `RES1A2B3C4D`) and `amount` (e.g., `59000`).
3. Either:
   - Reconcile manually as an admin in `/admin` -> **Premium & Payments** -> **Payments** -> **Reconcile**, OR
   - Send a signed webhook to `POST /api/payments/bank-transfer/webhook` using your `BANK_WEBHOOK_SECRET`.

---

## 5. Production Deployment Checklist

- [ ] Switch `MOMO_ENDPOINT` from `test-payment.momo.vn` to MoMo's production endpoint.
- [ ] Set `MOMO_IPN_URL` and `MOMO_REDIRECT_URL` to HTTPS production URLs.
- [ ] Configure real corporate bank details (`VIETQR_BANK_BIN`, `VIETQR_ACCOUNT_NO`, `VIETQR_ACCOUNT_NAME`).
- [ ] Generate a cryptographically strong `BANK_WEBHOOK_SECRET` (at least 32 random bytes) and configure your bank/payment aggregator (e.g., Casso, SePay, PayOS) to forward signed webhooks.
- [ ] Ensure `NODE_ENV=production` so `PremiumJobsService` runs periodic expiration sweeps and strict TLS/security headers are active.
- [ ] Monitor `SECURITY_AUDIT` logs for `payment_webhook_invalid_signature`, `payment_amount_mismatch`, and `admin_payment_refunded`.
