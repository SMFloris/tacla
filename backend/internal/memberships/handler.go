package memberships

import (
	"database/sql"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/authz"
	"github.com/tacla/backend/internal/database"
)

type Membership struct {
	ID        int64  `json:"id"`
	UserID    int64  `json:"user_id"`
	OrgID     int64  `json:"org_id"`
	Role      string `json:"role"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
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
func scan(row interface{ Scan(...any) error }) (Membership, error) {
	var v Membership
	err := row.Scan(&v.ID, &v.UserID, &v.OrgID, &v.Role, &v.CreatedAt, &v.UpdatedAt)
	if err == sql.ErrNoRows {
		return v, api.ErrNotFound
	}
	return v, err
}

const selectSQL = `SELECT id,user_id,org_id,role,created_at,updated_at FROM organization_users`

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	query := `SELECT m.id,m.user_id,m.org_id,m.role,m.created_at,m.updated_at FROM organization_users m JOIN organization_users viewer ON viewer.org_id=m.org_id WHERE viewer.user_id=?`
	args := []any{authz.UserID(r.Context())}
	if org := r.URL.Query().Get("org_id"); org != "" {
		orgID, ok := api.ParseID(org)
		if !ok {
			api.WriteError(w, 422, "org_id must be a positive integer")
			return
		}
		query += ` AND m.org_id=?`
		args = append(args, orgID)
	}
	query += ` ORDER BY m.created_at`
	rows, err := h.db.QueryContext(r.Context(), query, args...)
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer rows.Close()
	items := []Membership{}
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
	v, err := scan(h.db.QueryRowContext(r.Context(), `SELECT m.id,m.user_id,m.org_id,m.role,m.created_at,m.updated_at FROM organization_users m JOIN organization_users viewer ON viewer.org_id=m.org_id WHERE m.id=? AND viewer.user_id=?`, id, authz.UserID(r.Context())))
	if err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, 200, v)
}

type input struct {
	UserID int64  `json:"user_id"`
	OrgID  int64  `json:"org_id"`
	Role   string `json:"role"`
}

func valid(in input) string {
	if in.UserID <= 0 {
		return "user_id is invalid"
	}
	if in.OrgID <= 0 {
		return "org_id is invalid"
	}
	if in.Role != "admin" && in.Role != "user" {
		return "role must be admin or user"
	}
	return ""
}
func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var in input
	if !api.Decode(w, r, &in) {
		return
	}
	if msg := valid(in); msg != "" {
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
	result, err := h.db.ExecContext(r.Context(), `INSERT INTO organization_users(user_id,org_id,role,created_at,updated_at) VALUES(?,?,?,?,?)`, in.UserID, in.OrgID, in.Role, now, now)
	if err != nil {
		api.DBError(w, err)
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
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
	if msg := valid(in); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	var currentOrgID int64
	var currentRole string
	if err := h.db.QueryRowContext(r.Context(), `SELECT org_id,role FROM organization_users WHERE id=?`, id).Scan(&currentOrgID, &currentRole); err != nil {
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
	if currentRole == "admin" && (in.OrgID != currentOrgID || in.Role != "admin") {
		var otherAdmins int
		if err := h.db.QueryRowContext(r.Context(), `SELECT count(*) FROM organization_users WHERE org_id=? AND role='admin' AND id<>?`, currentOrgID, id).Scan(&otherAdmins); err != nil {
			api.DBError(w, err)
			return
		}
		if otherAdmins == 0 {
			api.WriteError(w, http.StatusUnprocessableEntity, "organization must retain at least one admin")
			return
		}
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE organization_users SET user_id=?,org_id=?,role=?,updated_at=? WHERE id=?`, in.UserID, in.OrgID, in.Role, database.Now(), id)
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
	var orgID int64
	var role string
	if err := h.db.QueryRowContext(r.Context(), `SELECT org_id,role FROM organization_users WHERE id=?`, id).Scan(&orgID, &role); err != nil {
		api.DBError(w, err)
		return
	}
	allowed, err := authz.IsOrganizationAdmin(r.Context(), h.db, orgID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	if role == "admin" {
		var otherAdmins int
		if err := h.db.QueryRowContext(r.Context(), `SELECT count(*) FROM organization_users WHERE org_id=? AND role='admin' AND id<>?`, orgID, id).Scan(&otherAdmins); err != nil {
			api.DBError(w, err)
			return
		}
		if otherAdmins == 0 {
			api.WriteError(w, http.StatusUnprocessableEntity, "organization must retain at least one admin")
			return
		}
	}
	res, err := h.db.ExecContext(r.Context(), `DELETE FROM organization_users WHERE id=?`, id)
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
