package channelmembers

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/database"
)

func postMembership(t *testing.T, handler http.Handler, actorID, userID, channelID int64) *httptest.ResponseRecorder {
	t.Helper()
	body := bytes.NewBufferString(`{"user_id":` + strconv.FormatInt(userID, 10) + `,"channel_id":` + strconv.FormatInt(channelID, 10) + `}`)
	request := httptest.NewRequest(http.MethodPost, "/", body)
	request.Header.Set("Content-Type", "application/json")
	request = request.WithContext(auth.ContextWithIdentity(request.Context(), auth.Identity{UserID: actorID}))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

func TestPublicSelfJoinAndPrivateInvitationRules(t *testing.T) {
	db, err := database.Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := database.Now()
	if _, err := db.Exec(`INSERT INTO organizations(id,name,created_at,updated_at) VALUES(1,'Acme',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	for id, name := range []string{"admin", "member", "outsider"} {
		if _, err := db.Exec(`INSERT INTO users(id,name,password_hash,created_at,updated_at) VALUES(?,?, 'unused',?,?)`, id+1, name, now, now); err != nil {
			t.Fatal(err)
		}
		role := "user"
		if id == 0 {
			role = "admin"
		}
		if _, err := db.Exec(`INSERT INTO organization_users(user_id,org_id,role,created_at,updated_at) VALUES(?,1,?,?,?)`, id+1, role, now, now); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`INSERT INTO channels(id,org_id,type,name,is_public,created_at,updated_at) VALUES(1,1,'normal','public',1,?,?),(2,1,'normal','private',0,?,?)`, now, now, now, now); err != nil {
		t.Fatal(err)
	}

	handler := New(db).Routes()
	if recorder := postMembership(t, handler, 2, 2, 1); recorder.Code != http.StatusCreated {
		t.Fatalf("public self-join status = %d: %s", recorder.Code, recorder.Body.String())
	}
	if recorder := postMembership(t, handler, 3, 3, 2); recorder.Code != http.StatusForbidden {
		t.Fatalf("private self-join status = %d: %s", recorder.Code, recorder.Body.String())
	}
	if recorder := postMembership(t, handler, 1, 2, 2); recorder.Code != http.StatusCreated {
		t.Fatalf("admin private invitation status = %d: %s", recorder.Code, recorder.Body.String())
	}
}
