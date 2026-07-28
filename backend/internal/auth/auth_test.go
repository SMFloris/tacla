package auth_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/database"
	"golang.org/x/crypto/bcrypt"
)

func TestSessionLifecycleAndCSRF(t *testing.T) {
	db, err := database.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	hash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	now := database.Now()
	if _, err := db.Exec(`INSERT INTO users(name,password_hash,created_at,updated_at) VALUES('alice',?,?,?)`, string(hash), now, now); err != nil {
		t.Fatal(err)
	}
	manager := auth.New(db, time.Hour, false)
	handler := manager.Routes()

	loginBody, _ := json.Marshal(map[string]string{"name": "alice", "password": "password123"})
	login := httptest.NewRequest(http.MethodPost, "/login", bytes.NewReader(loginBody))
	login.Header.Set("Content-Type", "application/json")
	loginRecorder := httptest.NewRecorder()
	handler.ServeHTTP(loginRecorder, login)
	if loginRecorder.Code != http.StatusOK {
		t.Fatalf("login status = %d: %s", loginRecorder.Code, loginRecorder.Body.String())
	}
	var session auth.Session
	if err := json.NewDecoder(loginRecorder.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	cookies := loginRecorder.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("unexpected session cookie: %#v", cookies)
	}
	var storedToken string
	if err := db.QueryRow(`SELECT token_hash FROM auth_sessions`).Scan(&storedToken); err != nil {
		t.Fatal(err)
	}
	if storedToken == cookies[0].Value {
		t.Fatal("raw session token was stored in the database")
	}

	logoutWithoutCSRF := httptest.NewRequest(http.MethodPost, "/logout", nil)
	logoutWithoutCSRF.AddCookie(cookies[0])
	forbidden := httptest.NewRecorder()
	handler.ServeHTTP(forbidden, logoutWithoutCSRF)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("logout without CSRF status = %d", forbidden.Code)
	}

	logout := httptest.NewRequest(http.MethodPost, "/logout", nil)
	logout.AddCookie(cookies[0])
	logout.Header.Set("X-CSRF-Token", session.CSRFToken)
	logoutRecorder := httptest.NewRecorder()
	handler.ServeHTTP(logoutRecorder, logout)
	if logoutRecorder.Code != http.StatusNoContent {
		t.Fatalf("logout status = %d", logoutRecorder.Code)
	}

	current := httptest.NewRequest(http.MethodGet, "/session", nil)
	current.AddCookie(cookies[0])
	currentRecorder := httptest.NewRecorder()
	handler.ServeHTTP(currentRecorder, current)
	if currentRecorder.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session status = %d", currentRecorder.Code)
	}
}
