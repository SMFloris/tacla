package channels

import (
	"database/sql"
	"fmt"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/authz"
	"github.com/tacla/backend/internal/database"
)

type Channel struct {
	ID        int64  `json:"id"`
	OrgID     int64  `json:"org_id"`
	Type      string `json:"type"`
	Name      string `json:"name"`
	IsPublic  bool   `json:"is_public"`
	IRCName   string `json:"irc_name"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

func IRCName(orgID int64, typ string, id int64) string {
	return fmt.Sprintf("#org-%d-chan-%s-%d", orgID, typ, id)
}

type Handler struct{ db *sql.DB }

func New(db *sql.DB) *Handler { return &Handler{db: db} }
func (h *Handler) Routes() http.Handler {
	r := chi.NewRouter()
	r.Get("/", h.list)
	r.Post("/", h.create)
	r.Route("/{id}", func(r chi.Router) { r.Get("/", h.get); r.Put("/", h.update); r.Delete("/", h.delete) })
	return r
}

const selectSQL = `SELECT id,org_id,type,name,is_public,created_at,updated_at FROM channels`

func scan(row interface{ Scan(...any) error }) (Channel, error) {
	var v Channel
	err := row.Scan(&v.ID, &v.OrgID, &v.Type, &v.Name, &v.IsPublic, &v.CreatedAt, &v.UpdatedAt)
	if err == sql.ErrNoRows {
		return v, api.ErrNotFound
	}
	v.IRCName = IRCName(v.OrgID, v.Type, v.ID)
	return v, err
}
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	query := `SELECT DISTINCT c.id,c.org_id,c.type,c.name,c.is_public,c.created_at,c.updated_at FROM channels c JOIN organization_users ou ON ou.org_id=c.org_id LEFT JOIN channel_users cu ON cu.channel_id=c.id AND cu.user_id=ou.user_id WHERE ou.user_id=? AND (ou.role='admin' OR c.is_public=1 OR cu.id IS NOT NULL)`
	args := []any{authz.UserID(r.Context())}
	if org := r.URL.Query().Get("org_id"); org != "" {
		query += ` AND c.org_id=?`
		args = append(args, org)
	}
	query += ` ORDER BY name`
	rows, err := h.db.QueryContext(r.Context(), query, args...)
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer rows.Close()
	items := []Channel{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			api.DBError(w, err)
			return
		}
		items = append(items, v)
	}
	if err := rows.Err(); err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, 200, items)
}
func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	accessible, err := authz.CanAccessChannel(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !accessible {
		accessible, err = authz.CanAdministerChannel(r.Context(), h.db, id)
		if err != nil {
			api.DBError(w, err)
			return
		}
	}
	if !accessible {
		api.WriteError(w, http.StatusForbidden, "channel access required")
		return
	}
	v, err := scan(h.db.QueryRowContext(r.Context(), selectSQL+` WHERE id=?`, id))
	if err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, 200, v)
}

type input struct {
	OrgID    int64   `json:"org_id"`
	Type     string  `json:"type"`
	Name     string  `json:"name"`
	IsPublic bool    `json:"is_public"`
	UserIDs  []int64 `json:"user_ids"`
}

func valid(in *input) string {
	in.Name = strings.TrimSpace(in.Name)
	if in.OrgID <= 0 {
		return "org_id is invalid"
	}
	if in.Type != "normal" && in.Type != "dm" {
		return "type must be normal or dm"
	}
	if in.Name == "" {
		return "name is required"
	}
	if in.IsPublic && len(in.UserIDs) != 0 {
		return "user_ids may only be set for private channels"
	}
	for _, userID := range in.UserIDs {
		if userID <= 0 {
			return "user_ids must contain positive integers"
		}
	}
	return ""
}
func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var in input
	if !api.Decode(w, r, &in) {
		return
	}
	if msg := valid(&in); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	allowed, err := authz.IsOrganizationAdmin(r.Context(), h.db, in.OrgID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	now := database.Now()
	tx, err := h.db.BeginTx(r.Context(), nil)
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(r.Context(), `INSERT INTO channels(org_id,type,name,is_public,created_at,updated_at) VALUES(?,?,?,?,?,?)`, in.OrgID, in.Type, in.Name, in.IsPublic, now, now)
	if err != nil {
		api.DBError(w, err)
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
		api.DBError(w, err)
		return
	}
	assigned := make(map[int64]struct{}, len(in.UserIDs))
	for _, userID := range in.UserIDs {
		if _, exists := assigned[userID]; exists {
			continue
		}
		assigned[userID] = struct{}{}
		assignment, insertErr := tx.ExecContext(r.Context(), `
INSERT INTO channel_users(user_id,channel_id,created_at)
SELECT ?,?,? WHERE EXISTS (
  SELECT 1 FROM organization_users WHERE user_id=? AND org_id=?
)`, userID, id, now, userID, in.OrgID)
		if insertErr != nil {
			api.DBError(w, insertErr)
			return
		}
		rows, rowsErr := assignment.RowsAffected()
		if rowsErr != nil {
			api.DBError(w, rowsErr)
			return
		}
		if rows == 0 {
			api.WriteError(w, http.StatusUnprocessableEntity, "every channel user must belong to the organization")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		api.DBError(w, err)
		return
	}
	v, _ := scan(h.db.QueryRowContext(r.Context(), selectSQL+` WHERE id=?`, id))
	api.Write(w, 201, v)
}
func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	var in input
	if !api.Decode(w, r, &in) {
		return
	}
	if msg := valid(&in); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	var currentOrgID int64
	if err := h.db.QueryRowContext(r.Context(), `SELECT org_id FROM channels WHERE id=?`, id).Scan(&currentOrgID); err != nil {
		api.DBError(w, err)
		return
	}
	allowedCurrent, err := authz.IsOrganizationAdmin(r.Context(), h.db, currentOrgID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	allowedNew, err := authz.IsOrganizationAdmin(r.Context(), h.db, in.OrgID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowedCurrent || !allowedNew {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE channels SET org_id=?,type=?,name=?,is_public=?,updated_at=? WHERE id=?`, in.OrgID, in.Type, in.Name, in.IsPublic, database.Now(), id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	v, _ := scan(h.db.QueryRowContext(r.Context(), selectSQL+` WHERE id=?`, id))
	api.Write(w, 200, v)
}
func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	allowed, err := authz.CanAdministerChannel(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	res, err := h.db.ExecContext(r.Context(), `DELETE FROM channels WHERE id=?`, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	w.WriteHeader(204)
}
