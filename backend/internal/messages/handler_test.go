package messages

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/database"
	"github.com/tacla/backend/internal/irc"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func TestGetMessages(t *testing.T) {
	db, err := database.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := database.Now()
	if _, err := db.Exec(`INSERT INTO organizations(id,name,created_at,updated_at) VALUES(1,'Acme',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO channels(id,org_id,type,name,is_public,created_at,updated_at) VALUES(2,1,'normal','General',1,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO users(id,name,password_hash,created_at,updated_at) VALUES(3,'alice','unused',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO organization_users(id,user_id,org_id,role,created_at,updated_at) VALUES(4,3,1,'user',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}

	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.URL.Path != "/select/logsql/query" {
			t.Fatalf("path = %q", request.URL.Path)
		}
		parameters := request.URL.Query()
		if parameters.Get("start") != "2026-07-26T10:00:00Z" {
			t.Fatalf("start = %q", parameters.Get("start"))
		}
		if parameters.Get("limit") != "200" {
			t.Fatalf("limit = %q", parameters.Get("limit"))
		}
		query := parameters.Get("query")
		for _, expected := range []string{`channel:="#org-1-chan-normal-2"`, `~"(?i)hello \"world\"\\.\\*"`} {
			if !strings.Contains(query, expected) {
				t.Fatalf("query %q does not contain %q", query, expected)
			}
		}
		if strings.Contains(query, `org_id="acme"`) {
			t.Fatalf("query %q should remain compatible with events that predate the org_id field", query)
		}
		body := `{"_time":"2026-07-26T10:01:00Z","sender_uuid":"irc-uuid","sender_nick":"` + irc.UserNick(1, 3) + `","sender_ident":"alice","sender_account_id":"","sender_account_name":"","_msg":"hello world","is_action":"false","status_target":""}` + "\n"
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})}
	handler := New(db, "http://victorialogs:9428", client)
	parameters := url.Values{"org_id": {"1"}, "channel_id": {"2"}, "timestamp": {"2026-07-26T10:00:00Z"}, "search": {`hello "world".*`}}
	request := httptest.NewRequest(http.MethodGet, "/messages?"+parameters.Encode(), nil)
	request = request.WithContext(auth.ContextWithIdentity(request.Context(), auth.Identity{UserID: 3, Name: "alice"}))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	for _, expected := range []string{`"channel_id":2`, `"channel_type":"normal"`, `"sender_uuid":3`, `"sender_nick":"alice"`, `"message":"hello world"`, `"timestamp":"2026-07-26T10:01:00Z"`} {
		if !strings.Contains(recorder.Body.String(), expected) {
			t.Fatalf("body %q does not contain %q", recorder.Body.String(), expected)
		}
	}
}
