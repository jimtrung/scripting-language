# Payment Integration Guide (VNPay QR, VietQR & MoMo)

This guide covers configuring, verifying, and testing **VNPay QR** (primary), **VietQR Bank Transfer**, and **MoMo** payments for Resonance's single **Premium** subscription (Monthly & Yearly billing).

---

## 1. Environment Variables (`backend/.env`)

```env
# VNPay QR Gateway (v2.1.0, HMAC-SHA512)
VNPAY_TMN_CODE=your_vnpay_tmn_code
VNPAY_HASH_SECRET=your_vnpay_hash_secret
VNPAY_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html
VNPAY_RETURN_URL=http://localhost:5173/premium/checkout

# VietQR / Bank Transfer (HMAC-SHA256 webhook)
VIETQR_BANK_BIN=970422
VIETQR_BANK_NAME=MB Bank
VIETQR_ACCOUNT_NO=0123456789
VIETQR_ACCOUNT_NAME=RESONANCE MUSIC
BANK_WEBHOOK_SECRET=replace_with_strong_random_secret

# MoMo E-Wallet (v2 API, HMAC-SHA256)
MOMO_PARTNER_CODE=
MOMO_ACCESS_KEY=
MOMO_SECRET_KEY=
MOMO_ENDPOINT=https://test-payment.momo.vn/v2/gateway/api/create
MOMO_REDIRECT_URL=http://localhost:5173/premium/checkout
MOMO_IPN_URL=http://localhost:3000/api/payments/momo/callback
```

---

## 2. VNPay QR Workflow (`VnpayPaymentProvider`)

1. User selects **Monthly** or **Yearly** billing on `/premium` or `/premium/checkout`.
2. Backend reads the authoritative VND price from `subscription_plans` (`premium_monthly` or `premium_yearly`).
3. Backend creates a `Pending` payment with a unique `reference_code` (`RES...`) and generates a signed VNPay v2.1.0 URL (`vnp_Amount = price * 100`, `vnp_SecureHash = HMAC-SHA512`).
4. User completes payment via VNPay QR.
5. VNPay sends an IPN request to `GET /api/payments/vnpay/ipn` (or `POST /api/payments/vnpay/ipn`).
6. Backend verifies:
   - **HMAC-SHA512 signature** (`crypto.timingSafeEqual`).
   - **Replay protection** via `payment_webhook_events(event_id)`.
   - **Amount & currency** (`Number(vnp_Amount) / 100 === payment.amount` and `VND`).
7. Inside a single PostgreSQL transaction:
   - If `vnp_ResponseCode === '00'` and `vnp_TransactionStatus === '00'`, payment is marked `Succeeded`, `user_subscriptions` is activated/extended (+1 month for `monthly`, +12 months for `yearly`), `subscription_history` is logged, and `users.is_premium = TRUE`.
   - Failed or cancelled payments (`vnp_ResponseCode !== '00'`) **never** activate Premium.

---

## 3. Running Migrations & Automated Tests

```powershell
# Apply single-Premium migration (preserves existing subscriptions & payment history)
npm --prefix backend run migrate:up

# Run backend payment, entitlement & lifecycle tests
npm --prefix backend test -- src/premium/premium.spec.js
```
