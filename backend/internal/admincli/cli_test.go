package admincli

import (
	"bytes"
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

func TestCreateResources(t *testing.T) {
	databasePath := filepath.Join(t.TempDir(), "tacla.db")
	getenv := func(key string) string {
		if key == "DATABASE_PATH" {
			return databasePath
		}
		return ""
	}
	run := func(args ...string) string {
		t.Helper()
		var stdout, stderr bytes.Buffer
		if code := Run(context.Background(), args, bytes.NewReader(nil), &stdout, &stderr, getenv); code != 0 {
			t.Fatalf("Run(%q) = %d: %s", args, code, stderr.String())
		}
		return stdout.String()
	}

	run("organizations", "create", "--name", "Acme")
	run("users", "create", "--name", "Alice", "--password", "password123")
	run("organization-users", "create", "--organization-id", "1", "--user-id", "1", "--role", "admin")
	channelOutput := run("channels", "create", "--organization-id", "1", "--type", "normal", "--name", "General", "--is-public")
	if !bytes.Contains([]byte(channelOutput), []byte(`"irc_name": "#org-1-chan-normal-1"`)) {
		t.Fatalf("channel output missing IRC name: %s", channelOutput)
	}
	run("organizations", "create", "--name", "Acme", "--if-not-exists")
	run("users", "create", "--name", "Alice", "--password", "password123", "--if-not-exists")
	run("organization-users", "create", "--organization-id", "1", "--user-id", "1", "--role", "admin", "--if-not-exists")
	run("channels", "create", "--organization-id", "1", "--type", "normal", "--name", "General", "--is-public", "--if-not-exists")

	db, err := sql.Open("sqlite", databasePath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var organizationCount, membershipCount, channelCount int
	var hash string
	if err := db.QueryRow(`SELECT count(*) FROM organizations`).Scan(&organizationCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM channels WHERE is_public=1`).Scan(&channelCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT count(*) FROM organization_users WHERE role='admin'`).Scan(&membershipCount); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT password_hash FROM users WHERE id=1`).Scan(&hash); err != nil {
		t.Fatal(err)
	}
	if organizationCount != 1 || membershipCount != 1 || channelCount != 1 {
		t.Fatalf("organization count=%d membership count=%d channel count=%d", organizationCount, membershipCount, channelCount)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte("password123")); err != nil {
		t.Fatal("password was not hashed correctly")
	}
}

func TestPasswordFromStdin(t *testing.T) {
	databasePath := filepath.Join(t.TempDir(), "tacla.db")
	getenv := func(string) string { return databasePath }
	var stdout, stderr bytes.Buffer
	code := Run(context.Background(), []string{"users", "create", "--name", "Alice", "--password-stdin"}, bytes.NewBufferString("password123\n"), &stdout, &stderr, getenv)
	if code != 0 {
		t.Fatalf("Run = %d: %s", code, stderr.String())
	}
}

func TestInsecurePasswordRequiresExplicitDevelopmentFlag(t *testing.T) {
	databasePath := filepath.Join(t.TempDir(), "tacla.db")
	getenv := func(string) string { return databasePath }
	var stdout, stderr bytes.Buffer
	args := []string{"users", "create", "--name", "test", "--password", "test"}
	if code := Run(context.Background(), args, bytes.NewReader(nil), &stdout, &stderr, getenv); code == 0 {
		t.Fatal("short password succeeded without explicit override")
	}
	stdout.Reset()
	stderr.Reset()
	args = append(args, "--allow-insecure-password")
	if code := Run(context.Background(), args, bytes.NewReader(nil), &stdout, &stderr, getenv); code != 0 {
		t.Fatalf("development override returned %d: %s", code, stderr.String())
	}
}
