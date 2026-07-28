package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/database"
	"golang.org/x/crypto/bcrypt"
)

const csrfHeader = "X-CSRF-Token"

type contextKey struct{}

type Identity struct {
	UserID    int64
	Name      string
	CSRFToken string
}

type User struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

type Session struct {
	User      User   `json:"user"`
	CSRFToken string `json:"csrf_token"`
	ExpiresAt string `json:"expires_at"`
}

type Manager struct {
	db         *sql.DB
	ttl        time.Duration
	secure     bool
	cookieName string
}

var dummyPasswordHash, _ = bcrypt.GenerateFromPassword([]byte("invalid-password-placeholder"), bcrypt.DefaultCost)

func New(db *sql.DB, ttl time.Duration, secure bool) *Manager {
	name := "tacla_session"
	if secure {
		name = "__Host-tacla_session"
	}
	return &Manager{db: db, ttl: ttl, secure: secure, cookieName: name}
}

func (m *Manager) Routes() http.Handler {
	router := chi.NewRouter()
	router.Post("/login", m.login)
	router.With(m.Require).Get("/session", m.session)
	router.With(m.Require).Post("/logout", m.logout)
	return router
}

func (m *Manager) Require(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		identity, session, err := m.authenticate(r)
		if err != nil {
			m.clearCookie(w)
			api.WriteError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			provided := r.Header.Get(csrfHeader)
			if len(provided) != len(identity.CSRFToken) || subtle.ConstantTimeCompare([]byte(provided), []byte(identity.CSRFToken)) != 1 {
				api.WriteError(w, http.StatusForbidden, "invalid CSRF token")
				return
			}
		}
		ctx := context.WithValue(r.Context(), contextKey{}, identity)
		ctx = context.WithValue(ctx, sessionContextKey{}, session)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func IdentityFromContext(ctx context.Context) (Identity, bool) {
	identity, ok := ctx.Value(contextKey{}).(Identity)
	return identity, ok
}

// ContextWithIdentity is used by authenticated internal handler composition
// and unit tests. HTTP callers cannot influence this context value.
func ContextWithIdentity(ctx context.Context, identity Identity) context.Context {
	return context.WithValue(ctx, contextKey{}, identity)
}

type sessionContextKey struct{}

func (m *Manager) login(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct {
		Name     string `json:"name"`
		Password string `json:"password"`
	}
	if !api.Decode(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" || input.Password == "" || len(input.Password) > 72 {
		api.WriteError(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	var user User
	var passwordHash string
	err := m.db.QueryRowContext(r.Context(), `SELECT id,name,password_hash,created_at,updated_at FROM users WHERE name=?`, input.Name).Scan(&user.ID, &user.Name, &passwordHash, &user.CreatedAt, &user.UpdatedAt)
	hashToCompare := []byte(passwordHash)
	if err != nil {
		hashToCompare = dummyPasswordHash
	}
	passwordErr := bcrypt.CompareHashAndPassword(hashToCompare, []byte(input.Password))
	if errors.Is(err, sql.ErrNoRows) {
		api.WriteError(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	if err != nil {
		api.DBError(w, err)
		return
	}
	if passwordErr != nil {
		api.WriteError(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	token, err := randomToken()
	if err != nil {
		api.WriteError(w, http.StatusInternalServerError, "could not create session")
		return
	}
	csrf, err := randomToken()
	if err != nil {
		api.WriteError(w, http.StatusInternalServerError, "could not create session")
		return
	}
	expires := time.Now().UTC().Add(m.ttl)
	if _, err := m.db.ExecContext(r.Context(), `INSERT INTO auth_sessions(token_hash,csrf_token,user_id,expires_at,created_at) VALUES(?,?,?,?,?)`, hashToken(token), csrf, user.ID, expires.Format(time.RFC3339Nano), database.Now()); err != nil {
		api.DBError(w, err)
		return
	}
	m.setCookie(w, token, expires)
	api.Write(w, http.StatusOK, Session{User: user, CSRFToken: csrf, ExpiresAt: expires.Format(time.RFC3339Nano)})
}

func (m *Manager) session(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	session, ok := r.Context().Value(sessionContextKey{}).(Session)
	if !ok {
		api.WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	api.Write(w, http.StatusOK, session)
}

func (m *Manager) logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if cookie, err := r.Cookie(m.cookieName); err == nil {
		_, _ = m.db.ExecContext(r.Context(), `DELETE FROM auth_sessions WHERE token_hash=?`, hashToken(cookie.Value))
	}
	m.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
}

func (m *Manager) authenticate(r *http.Request) (Identity, Session, error) {
	var identity Identity
	var session Session
	cookie, err := r.Cookie(m.cookieName)
	if err != nil || cookie.Value == "" {
		return identity, session, sql.ErrNoRows
	}
	err = m.db.QueryRowContext(r.Context(), `
SELECT u.id,u.name,u.created_at,u.updated_at,s.csrf_token,s.expires_at
FROM auth_sessions s JOIN users u ON u.id=s.user_id
WHERE s.token_hash=? AND s.expires_at>?`, hashToken(cookie.Value), database.Now()).Scan(&session.User.ID, &session.User.Name, &session.User.CreatedAt, &session.User.UpdatedAt, &session.CSRFToken, &session.ExpiresAt)
	if err != nil {
		return identity, session, err
	}
	identity = Identity{UserID: session.User.ID, Name: session.User.Name, CSRFToken: session.CSRFToken}
	return identity, session, nil
}

func (m *Manager) RunCleanup(ctx context.Context) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = m.db.ExecContext(ctx, `DELETE FROM auth_sessions WHERE expires_at<=?`, database.Now())
		}
	}
}

func (m *Manager) setCookie(w http.ResponseWriter, token string, expires time.Time) {
	http.SetCookie(w, &http.Cookie{Name: m.cookieName, Value: token, Path: "/", Expires: expires, MaxAge: int(m.ttl.Seconds()), HttpOnly: true, Secure: m.secure, SameSite: http.SameSiteStrictMode})
}

func (m *Manager) clearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: m.cookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: m.secure, SameSite: http.SameSiteStrictMode})
}

func randomToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func hashToken(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}
