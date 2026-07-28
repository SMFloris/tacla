package admincli

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"strings"

	"github.com/tacla/backend/internal/channels"
	"github.com/tacla/backend/internal/database"
	"golang.org/x/crypto/bcrypt"
)

type getenvFunc func(string) string

func Run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer, getenv getenvFunc) int {
	if len(args) == 0 || args[0] == "help" || args[0] == "--help" || args[0] == "-h" {
		writeUsage(stdout)
		return 0
	}
	if len(args) < 2 || args[1] != "create" {
		fmt.Fprintln(stderr, "error: expected a resource followed by create")
		writeUsage(stderr)
		return 2
	}

	databasePath := getenv("DATABASE_PATH")
	if databasePath == "" {
		databasePath = "data/tacla.db"
	}

	var err error
	switch args[0] {
	case "organizations":
		err = createOrganization(ctx, databasePath, args[2:], stdout, stderr)
	case "users":
		err = createUser(ctx, databasePath, args[2:], stdin, stdout, stderr)
	case "organization-users":
		err = createOrganizationUser(ctx, databasePath, args[2:], stdout, stderr)
	case "channels":
		err = createChannel(ctx, databasePath, args[2:], stdout, stderr)
	default:
		fmt.Fprintf(stderr, "error: unknown resource %q\n", args[0])
		writeUsage(stderr)
		return 2
	}
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if err != nil {
		fmt.Fprintln(stderr, "error:", err)
		return 1
	}
	return 0
}

func writeUsage(output io.Writer) {
	fmt.Fprintln(output, `Usage:
  tacla organizations create --name NAME
  tacla users create --name NAME (--password PASSWORD | --password-stdin) [--allow-insecure-password]
  tacla organization-users create --organization-id ID --user-id ID --role admin|user
  tacla channels create --organization-id ID --type normal|dm --name NAME [--is-public]

The SQLite path is read from DATABASE_PATH (default: data/tacla.db).`)
}

func flags(name string, stderr io.Writer) *flag.FlagSet {
	set := flag.NewFlagSet(name, flag.ContinueOnError)
	set.SetOutput(stderr)
	return set
}

func open(ctx context.Context, path string) (*sql.DB, error) {
	db, err := database.Open(ctx, path)
	if err != nil {
		return nil, err
	}
	return db, nil
}

func writeJSON(output io.Writer, value any) error {
	encoder := json.NewEncoder(output)
	encoder.SetIndent("", "  ")
	return encoder.Encode(value)
}

func createOrganization(ctx context.Context, path string, args []string, stdout, stderr io.Writer) error {
	set := flags("organizations create", stderr)
	name := set.String("name", "", "organization name")
	ifNotExists := set.Bool("if-not-exists", false, "return the existing organization with this name")
	if err := set.Parse(args); err != nil {
		return err
	}
	if set.NArg() != 0 {
		return fmt.Errorf("unexpected arguments: %s", strings.Join(set.Args(), " "))
	}
	resolvedName := strings.TrimSpace(*name)
	if resolvedName == "" {
		return fmt.Errorf("--name is required")
	}
	db, err := open(ctx, path)
	if err != nil {
		return err
	}
	defer db.Close()
	now := database.Now()
	result, err := db.ExecContext(ctx, `INSERT INTO organizations(name,created_at,updated_at) VALUES(?,?,?)`, resolvedName, now, now)
	if err != nil {
		if *ifNotExists {
			var existing struct {
				ID        int64  `json:"id"`
				Name      string `json:"name"`
				CreatedAt string `json:"created_at"`
				UpdatedAt string `json:"updated_at"`
			}
			if queryErr := db.QueryRowContext(ctx, `SELECT id,name,created_at,updated_at FROM organizations WHERE name=?`, resolvedName).Scan(&existing.ID, &existing.Name, &existing.CreatedAt, &existing.UpdatedAt); queryErr == nil {
				return writeJSON(stdout, existing)
			}
		}
		return fmt.Errorf("create organization: %w", err)
	}
	resolvedID, err := result.LastInsertId()
	if err != nil {
		return fmt.Errorf("read organization id: %w", err)
	}
	return writeJSON(stdout, struct {
		ID        int64  `json:"id"`
		Name      string `json:"name"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	}{resolvedID, resolvedName, now, now})
}

func createUser(ctx context.Context, path string, args []string, stdin io.Reader, stdout, stderr io.Writer) error {
	set := flags("users create", stderr)
	name := set.String("name", "", "user name")
	password := set.String("password", "", "user password")
	passwordStdin := set.Bool("password-stdin", false, "read the password from standard input")
	allowInsecurePassword := set.Bool("allow-insecure-password", false, "allow a password shorter than eight characters (development only)")
	ifNotExists := set.Bool("if-not-exists", false, "return the existing user with this name")
	if err := set.Parse(args); err != nil {
		return err
	}
	if set.NArg() != 0 {
		return fmt.Errorf("unexpected arguments: %s", strings.Join(set.Args(), " "))
	}
	if *password != "" && *passwordStdin {
		return fmt.Errorf("use only one of --password or --password-stdin")
	}
	if *passwordStdin {
		raw, err := io.ReadAll(io.LimitReader(stdin, 4097))
		if err != nil {
			return fmt.Errorf("read password: %w", err)
		}
		if len(raw) > 4096 {
			return fmt.Errorf("password is too long")
		}
		*password = strings.TrimSuffix(strings.TrimSuffix(string(raw), "\n"), "\r")
	}
	if len(*password) < 8 && !*allowInsecurePassword {
		return fmt.Errorf("password must contain at least 8 characters")
	}
	if len(*password) > 72 {
		return fmt.Errorf("password must not exceed 72 characters")
	}
	resolvedName := strings.TrimSpace(*name)
	if resolvedName == "" {
		return fmt.Errorf("--name is required")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(*password), bcrypt.DefaultCost)
	if err != nil {
		return fmt.Errorf("hash password: %w", err)
	}
	db, err := open(ctx, path)
	if err != nil {
		return err
	}
	defer db.Close()
	now := database.Now()
	result, err := db.ExecContext(ctx, `INSERT INTO users(name,password_hash,created_at,updated_at) VALUES(?,?,?,?)`, resolvedName, string(hash), now, now)
	if err != nil {
		if *ifNotExists {
			var existing struct {
				ID        int64  `json:"id"`
				Name      string `json:"name"`
				CreatedAt string `json:"created_at"`
				UpdatedAt string `json:"updated_at"`
			}
			if queryErr := db.QueryRowContext(ctx, `SELECT id,name,created_at,updated_at FROM users WHERE name=?`, resolvedName).Scan(&existing.ID, &existing.Name, &existing.CreatedAt, &existing.UpdatedAt); queryErr == nil {
				return writeJSON(stdout, existing)
			}
		}
		return fmt.Errorf("create user: %w", err)
	}
	resolvedID, err := result.LastInsertId()
	if err != nil {
		return fmt.Errorf("read user id: %w", err)
	}
	return writeJSON(stdout, struct {
		ID        int64  `json:"id"`
		Name      string `json:"name"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	}{resolvedID, resolvedName, now, now})
}

func createOrganizationUser(ctx context.Context, path string, args []string, stdout, stderr io.Writer) error {
	set := flags("organization-users create", stderr)
	organizationID := set.Int64("organization-id", 0, "organization ID")
	userID := set.Int64("user-id", 0, "user ID")
	role := set.String("role", "user", "organization role: admin or user")
	ifNotExists := set.Bool("if-not-exists", false, "return the existing organization membership")
	if err := set.Parse(args); err != nil {
		return err
	}
	if set.NArg() != 0 {
		return fmt.Errorf("unexpected arguments: %s", strings.Join(set.Args(), " "))
	}
	if *organizationID <= 0 {
		return fmt.Errorf("--organization-id is required and must be a positive integer")
	}
	if *userID <= 0 {
		return fmt.Errorf("--user-id is required and must be a positive integer")
	}
	if *role != "admin" && *role != "user" {
		return fmt.Errorf("--role must be admin or user")
	}
	db, err := open(ctx, path)
	if err != nil {
		return err
	}
	defer db.Close()
	now := database.Now()
	result, err := db.ExecContext(ctx, `INSERT INTO organization_users(user_id,org_id,role,created_at,updated_at) VALUES(?,?,?,?,?)`, *userID, *organizationID, *role, now, now)
	if err != nil {
		if *ifNotExists {
			var existing struct {
				ID        int64  `json:"id"`
				UserID    int64  `json:"user_id"`
				OrgID     int64  `json:"org_id"`
				Role      string `json:"role"`
				CreatedAt string `json:"created_at"`
				UpdatedAt string `json:"updated_at"`
			}
			if queryErr := db.QueryRowContext(ctx, `SELECT id,user_id,org_id,role,created_at,updated_at FROM organization_users WHERE user_id=? AND org_id=?`, *userID, *organizationID).Scan(&existing.ID, &existing.UserID, &existing.OrgID, &existing.Role, &existing.CreatedAt, &existing.UpdatedAt); queryErr == nil {
				return writeJSON(stdout, existing)
			}
		}
		return fmt.Errorf("create organization user: %w", err)
	}
	resolvedID, err := result.LastInsertId()
	if err != nil {
		return fmt.Errorf("read organization user id: %w", err)
	}
	return writeJSON(stdout, struct {
		ID        int64  `json:"id"`
		UserID    int64  `json:"user_id"`
		OrgID     int64  `json:"org_id"`
		Role      string `json:"role"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	}{resolvedID, *userID, *organizationID, *role, now, now})
}

func createChannel(ctx context.Context, path string, args []string, stdout, stderr io.Writer) error {
	set := flags("channels create", stderr)
	organizationID := set.Int64("organization-id", 0, "owning organization ID")
	channelType := set.String("type", "", "channel type: normal or dm")
	name := set.String("name", "", "channel display name")
	isPublic := set.Bool("is-public", false, "make the channel public")
	ifNotExists := set.Bool("if-not-exists", false, "return the existing channel with this name")
	if err := set.Parse(args); err != nil {
		return err
	}
	if set.NArg() != 0 {
		return fmt.Errorf("unexpected arguments: %s", strings.Join(set.Args(), " "))
	}
	if *organizationID <= 0 {
		return fmt.Errorf("--organization-id is required and must be a positive integer")
	}
	if *channelType != "normal" && *channelType != "dm" {
		return fmt.Errorf("--type must be normal or dm")
	}
	resolvedName := strings.TrimSpace(*name)
	if resolvedName == "" {
		return fmt.Errorf("--name is required")
	}
	db, err := open(ctx, path)
	if err != nil {
		return err
	}
	defer db.Close()
	now := database.Now()
	result, err := db.ExecContext(ctx, `INSERT INTO channels(org_id,type,name,is_public,created_at,updated_at) VALUES(?,?,?,?,?,?)`, *organizationID, *channelType, resolvedName, *isPublic, now, now)
	if err != nil {
		if *ifNotExists {
			var existing struct {
				ID        int64  `json:"id"`
				OrgID     int64  `json:"org_id"`
				Type      string `json:"type"`
				Name      string `json:"name"`
				IsPublic  bool   `json:"is_public"`
				IRCName   string `json:"irc_name"`
				CreatedAt string `json:"created_at"`
				UpdatedAt string `json:"updated_at"`
			}
			if queryErr := db.QueryRowContext(ctx, `SELECT id,org_id,type,name,is_public,created_at,updated_at FROM channels WHERE org_id=? AND name=?`, *organizationID, resolvedName).Scan(&existing.ID, &existing.OrgID, &existing.Type, &existing.Name, &existing.IsPublic, &existing.CreatedAt, &existing.UpdatedAt); queryErr == nil {
				existing.IRCName = channels.IRCName(existing.OrgID, existing.Type, existing.ID)
				return writeJSON(stdout, existing)
			}
		}
		return fmt.Errorf("create channel: %w", err)
	}
	resolvedID, err := result.LastInsertId()
	if err != nil {
		return fmt.Errorf("read channel id: %w", err)
	}
	return writeJSON(stdout, struct {
		ID        int64  `json:"id"`
		OrgID     int64  `json:"org_id"`
		Type      string `json:"type"`
		Name      string `json:"name"`
		IsPublic  bool   `json:"is_public"`
		IRCName   string `json:"irc_name"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	}{resolvedID, *organizationID, *channelType, resolvedName, *isPublic, channels.IRCName(*organizationID, *channelType, resolvedID), now, now})
}
