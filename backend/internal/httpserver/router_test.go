package httpserver_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/database"
	"github.com/tacla/backend/internal/httpserver"
	"golang.org/x/crypto/bcrypt"
)

type unavailableSender struct{}

func (unavailableSender) Send(int64, int64, int64, string) error { return nil }
func request(t *testing.T, handler http.Handler, method, path string, body any, cookie *http.Cookie, csrf string) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, path, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, req)
	resp := recorder.Result()
	defer resp.Body.Close()
	result := map[string]any{}
	if resp.StatusCode != http.StatusNoContent {
		if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
	}
	return resp.StatusCode, result
}

func statusOnly(t *testing.T, handler http.Handler, method, path string, cookie *http.Cookie, csrf string) int {
	t.Helper()
	req := httptest.NewRequest(method, path, nil)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, req)
	return recorder.Code
}

func TestAdministrationLifecycle(t *testing.T) {
	db, err := database.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	passwordHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.DefaultCost)
	if err != nil {
		t.Fatal(err)
	}
	now := database.Now()
	if _, err := db.Exec(`INSERT INTO users(name,password_hash,created_at,updated_at) VALUES('owner',?,?,?)`, string(passwordHash), now, now); err != nil {
		t.Fatal(err)
	}
	authManager := auth.New(db, 24*time.Hour, false)
	handler := httpserver.New(db, authManager, http.NotFoundHandler(), http.NotFoundHandler(), logger)
	if status, _ := request(t, handler, "GET", "/api/v1/organizations/", nil, nil, ""); status != http.StatusUnauthorized {
		t.Fatalf("unauthenticated administration status: %d", status)
	}
	loginBody, _ := json.Marshal(map[string]string{"name": "owner", "password": "password123"})
	loginRequest := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(loginBody))
	loginRequest.Header.Set("Content-Type", "application/json")
	loginRecorder := httptest.NewRecorder()
	handler.ServeHTTP(loginRecorder, loginRequest)
	if loginRecorder.Code != http.StatusOK {
		t.Fatalf("login: %d %s", loginRecorder.Code, loginRecorder.Body.String())
	}
	var session auth.Session
	if err := json.NewDecoder(loginRecorder.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	cookies := loginRecorder.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("login cookies = %d", len(cookies))
	}
	cookie := cookies[0]
	csrf := session.CSRFToken
	if status, _ := request(t, handler, "POST", "/api/v1/organizations/", map[string]any{"name": "Blocked"}, cookie, ""); status != http.StatusForbidden {
		t.Fatalf("missing CSRF status: %d", status)
	}
	status, organization := request(t, handler, "POST", "/api/v1/organizations/", map[string]any{"name": "Acme"}, cookie, csrf)
	if status != 201 {
		t.Fatalf("create organization: %d", status)
	}
	orgID := int64(organization["id"].(float64))
	status, user := request(t, handler, "POST", "/api/v1/users/", map[string]any{"name": "alice", "password": "password123"}, cookie, csrf)
	if status != 201 {
		t.Fatalf("create user: %d", status)
	}
	if _, ok := user["password"]; ok {
		t.Fatal("password leaked in response")
	}
	userID := int64(user["id"].(float64))
	if status, _ := request(t, handler, "POST", "/api/v1/organization-users/", map[string]any{"org_id": orgID, "user_id": userID, "role": "admin"}, cookie, csrf); status != 201 {
		t.Fatalf("create membership: %d", status)
	}
	if status := statusOnly(t, handler, "GET", "/api/v1/organization-users/?org_id="+strconv.FormatInt(orgID, 10), cookie, csrf); status != http.StatusOK {
		t.Fatalf("list memberships: %d", status)
	}
	status, channel := request(t, handler, "POST", "/api/v1/channels/", map[string]any{"org_id": orgID, "type": "normal", "name": "general", "is_public": true}, cookie, csrf)
	if status != 201 {
		t.Fatalf("create channel: %d", status)
	}
	channelID := int64(channel["id"].(float64))
	wantIRC := "#org-" + strconv.FormatInt(orgID, 10) + "-chan-normal-" + strconv.FormatInt(channelID, 10)
	if channel["irc_name"] != wantIRC {
		t.Fatalf("irc_name = %q, want %q", channel["irc_name"], wantIRC)
	}
	lastRead := "2026-07-26T10:00:00+03:00"
	if status, created := request(t, handler, "POST", "/api/v1/channel-users/", map[string]any{"user_id": userID, "channel_id": channelID, "last_read_timestamp": lastRead}, cookie, csrf); status != 201 {
		t.Fatalf("create channel membership: %d", status)
	} else if created["last_read_timestamp"] != "2026-07-26T07:00:00Z" {
		t.Fatalf("last_read_timestamp = %q", created["last_read_timestamp"])
	}
	if status := statusOnly(t, handler, "GET", "/api/v1/channel-users/?channel_id="+strconv.FormatInt(channelID, 10), cookie, csrf); status != http.StatusOK {
		t.Fatalf("list channel memberships: %d", status)
	}
	if status, _ := request(t, handler, "POST", "/channel-users", map[string]any{"user_id": userID, "channel_id": channelID}, cookie, csrf); status != http.StatusConflict {
		t.Fatalf("unversioned channel-user route: %d", status)
	}
	status, privateChannel := request(t, handler, "POST", "/api/v1/channels/", map[string]any{"org_id": orgID, "type": "normal", "name": "leadership", "is_public": false, "user_ids": []int64{1, userID}}, cookie, csrf)
	if status != http.StatusCreated {
		t.Fatalf("create private channel with members: %d", status)
	}
	privateChannelID := int64(privateChannel["id"].(float64))
	var privateMemberCount int
	if err := db.QueryRow(`SELECT count(*) FROM channel_users WHERE channel_id=?`, privateChannelID).Scan(&privateMemberCount); err != nil {
		t.Fatal(err)
	}
	if privateMemberCount != 2 {
		t.Fatalf("private channel member count = %d", privateMemberCount)
	}
	if status, _ := request(t, handler, "DELETE", "/api/v1/organizations/"+strconv.FormatInt(orgID, 10), nil, cookie, csrf); status != 204 {
		t.Fatalf("delete organization: %d", status)
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM channel_users`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("cascade left %d channel users", count)
	}
}
