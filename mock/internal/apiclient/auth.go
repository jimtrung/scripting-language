package apiclient

import (
	"context"
	"net/http"
	"time"
)

// AuthUser represents the user object returned by /auth/signup, /auth/signin, /auth/me.
type AuthUser struct {
	ID         string `json:"id"`
	Username   string `json:"username"`
	Email      string `json:"email"`
	Role       string `json:"role"`
	IsVerified bool   `json:"is_verified"`
	IsPremium  bool   `json:"is_premium"`
}

// AuthResponse represents /auth/signup and /auth/signin responses.
type AuthResponse struct {
	AccessToken          string   `json:"access_token"`
	RefreshToken         string   `json:"refresh_token"`
	RequiresVerification bool     `json:"requires_verification"`
	RequiresTwoFactor    bool     `json:"requires_two_factor"`
	MFAToken             string   `json:"mfa_token"`
	Message              string   `json:"message"`
	User                 AuthUser `json:"user"`
}

// UserProfile represents /auth/me and /auth/profile responses.
type UserProfile struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	ArtistID   string `json:"artist_id"`
	Username   string `json:"username"`
	Name       string `json:"name"`
	Email      string `json:"email"`
	AvatarURL  string `json:"avatar_url"`
	Bio        string `json:"bio"`
	Role       string `json:"role"`
	IsVerified bool   `json:"is_verified"`
	IsPremium  bool   `json:"is_premium"`
}

// Health calls GET /health on the NestJS backend.
func (c *Client) Health(ctx context.Context) (bool, error) {
	var out map[string]any
	err := c.DoJSON(ctx, http.MethodGet, "/health", nil, &out, RequestOptions{Idempotent: true})
	if err != nil {
		return false, err
	}
	return true, nil
}

// Signup calls POST /auth/signup to register a new user (which also creates their profile row).
func (c *Client) Signup(ctx context.Context, username, email, password string, createdAt ...time.Time) (*AuthResponse, error) {
	payload := map[string]any{
		"username": username,
		"email":    email,
		"password": password,
	}
	if len(createdAt) > 0 && !createdAt[0].IsZero() {
		payload["created_at"] = createdAt[0].UTC().Format(time.RFC3339)
	}
	var resp AuthResponse
	err := c.DoJSON(ctx, http.MethodPost, "/auth/signup", payload, &resp, RequestOptions{Idempotent: false})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// Signin calls POST /auth/signin to authenticate an existing user.
func (c *Client) Signin(ctx context.Context, username, password string) (*AuthResponse, error) {
	var resp AuthResponse
	err := c.DoJSON(ctx, http.MethodPost, "/auth/signin", map[string]any{
		"username": username,
		"password": password,
	}, &resp, RequestOptions{Idempotent: true})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// RefreshToken calls POST /auth/refresh to rotate a refresh token.
func (c *Client) RefreshToken(ctx context.Context, refreshToken string) (*AuthResponse, error) {
	var resp AuthResponse
	err := c.DoJSON(ctx, http.MethodPost, "/auth/refresh", map[string]any{
		"refresh_token": refreshToken,
	}, &resp, RequestOptions{Idempotent: false})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// GetMe calls GET /auth/me to fetch the authenticated user's profile.
func (c *Client) GetMe(ctx context.Context, token string) (*UserProfile, error) {
	var resp UserProfile
	err := c.DoJSON(ctx, http.MethodGet, "/auth/me", nil, &resp, RequestOptions{
		Token:      token,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// UpdateProfile calls PUT /auth/profile with multipart name, bio, and optional avatar image.
func (c *Client) UpdateProfile(ctx context.Context, token, name, bio, avatarPath string) (*UserProfile, error) {
	fields := map[string]string{}
	if name != "" {
		fields["name"] = name
	}
	if bio != "" {
		fields["bio"] = bio
	}
	var files []MultipartFile
	if avatarPath != "" {
		files = append(files, MultipartFile{FieldName: "avatar", FilePath: avatarPath})
	}
	var resp UserProfile
	err := c.DoMultipart(ctx, http.MethodPut, "/auth/profile", fields, files, &resp, token)
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// VerifyTwoFactorLogin calls POST /auth/2fa/verify-login to complete a 2FA challenge.
func (c *Client) VerifyTwoFactorLogin(ctx context.Context, mfaToken, code, recoveryCode string) (*AuthResponse, error) {
	payload := map[string]any{"mfa_token": mfaToken}
	if code != "" {
		payload["code"] = code
	}
	if recoveryCode != "" {
		payload["recovery_code"] = recoveryCode
	}
	var resp AuthResponse
	err := c.DoJSON(ctx, http.MethodPost, "/auth/2fa/verify-login", payload, &resp, RequestOptions{Idempotent: false})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// LoginAdmin authenticates as an admin account and caches its Bearer token in memory.
// If the admin account has 2FA enabled, it completes the challenge using code/recoveryCode
// or returns a clear authentication_error explaining that 2FA is required.
func (c *Client) LoginAdmin(ctx context.Context, username, password string, twoFactor ...string) (*AuthResponse, error) {
	resp, err := c.Signin(ctx, username, password)
	if err != nil {
		return nil, err
	}
	if resp.RequiresTwoFactor {
		code, recovery := "", ""
		if len(twoFactor) > 0 {
			code = twoFactor[0]
		}
		if len(twoFactor) > 1 {
			recovery = twoFactor[1]
		}
		if code == "" && recovery == "" {
			return nil, &APIError{
				Category:   ErrCategoryAuth,
				StatusCode: http.StatusUnauthorized,
				Method:     http.MethodPost,
				Path:       "/auth/signin",
				Message:    "admin account has 2FA enabled; set MOCK_ADMIN_2FA_CODE or MOCK_ADMIN_RECOVERY_CODE in mock/.env (or use an admin account without 2FA)",
			}
		}
		resp, err = c.VerifyTwoFactorLogin(ctx, resp.MFAToken, code, recovery)
		if err != nil {
			return nil, err
		}
	}
	if resp.AccessToken == "" {
		return nil, &APIError{
			Category:   ErrCategoryAuth,
			StatusCode: http.StatusUnauthorized,
			Method:     http.MethodPost,
			Path:       "/auth/signin",
			Message:    "admin signin did not return an access_token",
		}
	}
	c.SetAdminTokens(resp.AccessToken, resp.RefreshToken)
	return resp, nil
}
