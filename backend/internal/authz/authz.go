package authz

import (
	"context"
	"database/sql"

	"github.com/tacla/backend/internal/auth"
)

func UserID(ctx context.Context) int64 {
	identity, _ := auth.IdentityFromContext(ctx)
	return identity.UserID
}

func IsOrganizationMember(ctx context.Context, db *sql.DB, organizationID int64) (bool, error) {
	var exists int
	err := db.QueryRowContext(ctx, `SELECT 1 FROM organization_users WHERE org_id=? AND user_id=?`, organizationID, UserID(ctx)).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func IsOrganizationAdmin(ctx context.Context, db *sql.DB, organizationID int64) (bool, error) {
	var exists int
	err := db.QueryRowContext(ctx, `SELECT 1 FROM organization_users WHERE org_id=? AND user_id=? AND role='admin'`, organizationID, UserID(ctx)).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func CanAccessChannel(ctx context.Context, db *sql.DB, channelID int64) (bool, error) {
	var exists int
	err := db.QueryRowContext(ctx, `
SELECT 1 FROM channels c
JOIN organization_users ou ON ou.org_id=c.org_id AND ou.user_id=?
LEFT JOIN channel_users cu ON cu.channel_id=c.id AND cu.user_id=?
WHERE c.id=? AND (c.is_public=1 OR cu.id IS NOT NULL)`, UserID(ctx), UserID(ctx), channelID).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func CanAdministerChannel(ctx context.Context, db *sql.DB, channelID int64) (bool, error) {
	var exists int
	err := db.QueryRowContext(ctx, `
SELECT 1 FROM channels c
JOIN organization_users ou ON ou.org_id=c.org_id
WHERE c.id=? AND ou.user_id=? AND ou.role='admin'`, channelID, UserID(ctx)).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func CanViewUser(ctx context.Context, db *sql.DB, targetUserID int64) (bool, error) {
	if targetUserID == UserID(ctx) {
		return true, nil
	}
	var exists int
	err := db.QueryRowContext(ctx, `
SELECT 1 FROM organization_users viewer
JOIN organization_users target ON target.org_id=viewer.org_id
WHERE viewer.user_id=? AND target.user_id=? LIMIT 1`, UserID(ctx), targetUserID).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func CanManageUser(ctx context.Context, db *sql.DB, targetUserID int64) (bool, error) {
	if targetUserID == UserID(ctx) {
		return true, nil
	}
	var exists int
	err := db.QueryRowContext(ctx, `
SELECT 1 FROM organization_users admin
JOIN organization_users target ON target.org_id=admin.org_id
WHERE admin.user_id=? AND admin.role='admin' AND target.user_id=? LIMIT 1`, UserID(ctx), targetUserID).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func IsAnyOrganizationAdmin(ctx context.Context, db *sql.DB) (bool, error) {
	var exists int
	err := db.QueryRowContext(ctx, `SELECT 1 FROM organization_users WHERE user_id=? AND role='admin' LIMIT 1`, UserID(ctx)).Scan(&exists)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

func ChannelOrganization(ctx context.Context, db *sql.DB, channelID int64) (int64, error) {
	var organizationID int64
	err := db.QueryRowContext(ctx, `SELECT org_id FROM channels WHERE id=?`, channelID).Scan(&organizationID)
	return organizationID, err
}
