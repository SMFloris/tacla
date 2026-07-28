package database

import (
	"context"
	"testing"
)

func TestEntityIDsAutoIncrement(t *testing.T) {
	db, err := Open(context.Background(), ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	first, err := db.Exec(`INSERT INTO organizations(name,created_at,updated_at) VALUES('First','now','now')`)
	if err != nil {
		t.Fatal(err)
	}
	second, err := db.Exec(`INSERT INTO organizations(name,created_at,updated_at) VALUES('Second','now','now')`)
	if err != nil {
		t.Fatal(err)
	}
	firstID, _ := first.LastInsertId()
	secondID, _ := second.LastInsertId()
	if firstID != 1 || secondID != 2 {
		t.Fatalf("generated ids = %d, %d", firstID, secondID)
	}
}
