package apiclient

// AuthScope indicates which authentication level a backend endpoint requires.
type AuthScope string

const (
	ScopePublic AuthScope = "public"
	ScopeUser   AuthScope = "user"
	ScopeArtist AuthScope = "artist"
	ScopeAdmin  AuthScope = "admin"
)

// Capability documents a verified NestJS backend API endpoint discovered from backend/src/.
type Capability struct {
	Key        string    `json:"key"`
	Name       string    `json:"name"`
	Method     string    `json:"method"`
	Endpoint   string    `json:"endpoint"`
	Auth       AuthScope `json:"auth"`
	Idempotent bool      `json:"idempotent"`
	Supported  bool      `json:"supported"`
}

// CapabilityRegistry returns the explicit registry of verified NestJS backend endpoints.
// Only endpoints verified in backend/src/*.controller.js are listed here.
func CapabilityRegistry() []Capability {
	return []Capability{
		{Key: "health", Name: "Health Check", Method: "GET", Endpoint: "/health", Auth: ScopePublic, Idempotent: true, Supported: true},
		{Key: "auth_signup", Name: "Register User", Method: "POST", Endpoint: "/auth/signup", Auth: ScopePublic, Idempotent: false, Supported: true},
		{Key: "auth_signin", Name: "Sign In", Method: "POST", Endpoint: "/auth/signin", Auth: ScopePublic, Idempotent: true, Supported: true},
		{Key: "auth_refresh", Name: "Refresh Token", Method: "POST", Endpoint: "/auth/refresh", Auth: ScopeUser, Idempotent: false, Supported: true},
		{Key: "auth_me", Name: "Get Current Profile", Method: "GET", Endpoint: "/auth/me", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "profile_update", Name: "Update Profile & Avatar", Method: "PUT", Endpoint: "/auth/profile", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "artist_apply", Name: "Submit Artist Application", Method: "POST", Endpoint: "/artist/applications", Auth: ScopeUser, Idempotent: false, Supported: true},
		{Key: "artist_approve", Name: "Approve Artist Application", Method: "POST", Endpoint: "/admin/artist-applications/:id/review", Auth: ScopeAdmin, Idempotent: true, Supported: true},
		{Key: "artist_create", Name: "Create Artist", Method: "POST", Endpoint: "/artist", Auth: ScopeAdmin, Idempotent: false, Supported: true},
		{Key: "artist_profile_update", Name: "Update Artist Profile", Method: "PUT", Endpoint: "/artist/profile", Auth: ScopeArtist, Idempotent: true, Supported: true},
		{Key: "artist_follow", Name: "Follow Artist", Method: "POST", Endpoint: "/artist/:id/follow", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "track_create", Name: "Upload Track", Method: "POST", Endpoint: "/track", Auth: ScopeAdmin, Idempotent: false, Supported: true},
		{Key: "track_update", Name: "Update Track", Method: "PUT", Endpoint: "/track/:id", Auth: ScopeAdmin, Idempotent: true, Supported: true},
		{Key: "track_playback", Name: "Record Playback Event", Method: "POST", Endpoint: "/track/:id/playback-event", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "favorite_add", Name: "Add Favorite Track", Method: "POST", Endpoint: "/favorites/:trackId", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "favorite_list", Name: "List Favorite Tracks", Method: "GET", Endpoint: "/favorites", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "playlist_create", Name: "Create Playlist", Method: "POST", Endpoint: "/playlist", Auth: ScopeUser, Idempotent: false, Supported: true},
		{Key: "playlist_add_track", Name: "Add Track to Playlist", Method: "POST", Endpoint: "/playlist/:id/tracks", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "playlist_update", Name: "Update Playlist", Method: "PATCH", Endpoint: "/playlist/:id", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "playlist_list", Name: "List Playlists", Method: "GET", Endpoint: "/playlist/all", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "sub_plans", Name: "List Subscription Plans", Method: "GET", Endpoint: "/api/subscriptions/plans", Auth: ScopePublic, Idempotent: true, Supported: true},
		{Key: "sub_checkout", Name: "Premium Checkout", Method: "POST", Endpoint: "/api/subscriptions/checkout", Auth: ScopeUser, Idempotent: true, Supported: true},
		{Key: "payment_reconcile", Name: "Reconcile Payment (Admin)", Method: "POST", Endpoint: "/api/admin/payments/:id/reconcile", Auth: ScopeAdmin, Idempotent: true, Supported: true},
		{Key: "sub_me", Name: "Verify Subscription Status", Method: "GET", Endpoint: "/api/subscriptions/me", Auth: ScopeUser, Idempotent: true, Supported: true},
	}
}
