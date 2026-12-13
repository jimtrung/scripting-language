package apiclient

import (
	"context"
	"net/http"
	"net/url"
)

// SubscriptionPlanDTO matches GET /api/subscriptions/plans.
type SubscriptionPlanDTO struct {
	ID              string  `json:"id"`
	Code            string  `json:"code"`
	Name            string  `json:"name"`
	Price           float64 `json:"price"`
	Currency        string  `json:"currency"`
	BillingInterval string  `json:"billing_interval"`
}

// CheckoutResponse matches POST /api/subscriptions/checkout.
type CheckoutResponse struct {
	Subscription struct {
		ID              string `json:"id"`
		Status          string `json:"status"`
		BillingInterval string `json:"billing_interval"`
	} `json:"subscription"`
	Payment struct {
		ID            string  `json:"id"`
		Status        string  `json:"status"`
		Amount        float64 `json:"amount"`
		Currency      string  `json:"currency"`
		Provider      string  `json:"provider"`
		ReferenceCode string  `json:"reference_code"`
	} `json:"payment"`
}

// ReconcileResponse matches POST /api/admin/payments/:id/reconcile.
type ReconcileResponse struct {
	Status  string `json:"status"`
	Payment struct {
		ID            string `json:"id"`
		Status        string `json:"status"`
		ReferenceCode string `json:"reference_code"`
	} `json:"payment"`
}

// MySubscriptionDTO matches GET /api/subscriptions/me.
type MySubscriptionDTO struct {
	IsPremium    bool `json:"isPremium"`
	Subscription *struct {
		ID              string `json:"id"`
		Status          string `json:"status"`
		BillingInterval string `json:"billing_interval"`
		EndDate         string `json:"end_date"`
	} `json:"subscription"`
}

// AdminStatsDTO matches GET /admin/stats.
type AdminStatsDTO struct {
	TotalUsers   int     `json:"total_users"`
	TotalArtists int     `json:"total_artists"`
	TotalTracks  int     `json:"total_tracks"`
	Revenue      float64 `json:"revenue"`
}

// GetSubscriptionPlans calls GET /api/subscriptions/plans.
func (c *Client) GetSubscriptionPlans(ctx context.Context) ([]SubscriptionPlanDTO, error) {
	var resp []SubscriptionPlanDTO
	err := c.DoJSON(ctx, http.MethodGet, "/api/subscriptions/plans", nil, &resp, RequestOptions{Idempotent: true})
	return resp, err
}

// CheckoutSubscription calls POST /api/subscriptions/checkout as the target user.
// Creates a Pending subscription and Pending VNPay payment with idempotency support.
func (c *Client) CheckoutSubscription(ctx context.Context, userToken, billingInterval, idempotencyKey string) (*CheckoutResponse, error) {
	var resp CheckoutResponse
	err := c.DoJSON(ctx, http.MethodPost, "/api/subscriptions/checkout", map[string]any{
		"billingInterval": billingInterval,
		"provider":        "vnpay",
		"idempotencyKey":  idempotencyKey,
	}, &resp, RequestOptions{
		Token:          userToken,
		IdempotencyKey: idempotencyKey,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// ReconcilePayment calls POST /api/admin/payments/:id/reconcile as an Admin.
// This is the backend's official safe payment completion mechanism: it marks the payment
// Succeeded, creates a payment_transactions ledger entry, activates the user_subscriptions
// record, and sets users.is_premium = TRUE.
func (c *Client) ReconcilePayment(ctx context.Context, adminToken, paymentID, providerTransID, note string) (*ReconcileResponse, error) {
	var resp ReconcileResponse
	err := c.DoJSON(ctx, http.MethodPost, "/api/admin/payments/"+url.PathEscape(paymentID)+"/reconcile", map[string]any{
		"providerTransId": providerTransID,
		"note":            note,
	}, &resp, RequestOptions{
		Token:      adminToken,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// GetMySubscription calls GET /api/subscriptions/me to verify Premium status.
func (c *Client) GetMySubscription(ctx context.Context, userToken string) (*MySubscriptionDTO, error) {
	var resp MySubscriptionDTO
	err := c.DoJSON(ctx, http.MethodGet, "/api/subscriptions/me", nil, &resp, RequestOptions{
		Token:      userToken,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// GetAdminUsers calls GET /admin/users (requires Admin token).
func (c *Client) GetAdminUsers(ctx context.Context, adminToken string) ([]AuthUser, error) {
	var resp []AuthUser
	err := c.DoJSON(ctx, http.MethodGet, "/admin/users", nil, &resp, RequestOptions{
		Token:      adminToken,
		Idempotent: true,
	})
	return resp, err
}

// GetAdminStats calls GET /admin/stats (requires Admin token).
func (c *Client) GetAdminStats(ctx context.Context, adminToken string) (*AdminStatsDTO, error) {
	var resp AdminStatsDTO
	err := c.DoJSON(ctx, http.MethodGet, "/admin/stats", nil, &resp, RequestOptions{
		Token:      adminToken,
		Idempotent: true,
	})
	return &resp, err
}
