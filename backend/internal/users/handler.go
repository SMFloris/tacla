package users

import (
	"database/sql"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/authz"
	"github.com/tacla/backend/internal/database"
	"golang.org/x/crypto/bcrypt"
)

type User struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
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
func scan(row interface{ Scan(...any) error }) (User, error) {
	var v User
	err := row.Scan(&v.ID, &v.Name, &v.CreatedAt, &v.UpdatedAt)
	if err == sql.ErrNoRows {
		return v, api.ErrNotFound
	}
	return v, err
}
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(r.Context(), `SELECT DISTINCT u.id,u.name,u.created_at,u.updated_at FROM users u JOIN organization_users target ON target.user_id=u.id JOIN organization_users viewer ON viewer.org_id=target.org_id WHERE viewer.user_id=? UNION SELECT id,name,created_at,updated_at FROM users WHERE id=? ORDER BY name`, authz.UserID(r.Context()), authz.UserID(r.Context()))
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer rows.Close()
	items := []User{}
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
	allowed, err := authz.CanViewUser(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "user is outside your organizations")
		return
	}
	v, err := scan(h.db.QueryRowContext(r.Context(), `SELECT id,name,created_at,updated_at FROM users WHERE id=?`, id))
	if err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, 200, v)
}

type input struct {
	Name     string `json:"name"`
	Password string `json:"password"`
}

func validate(in *input, requirePassword bool) string {
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		return "name is required"
	}
	if requirePassword && len(in.Password) < 8 {
		return "password must contain at least 8 characters"
	}
	if in.Password != "" && len(in.Password) < 8 {
		return "password must contain at least 8 characters"
	}
	if len(in.Password) > 72 {
		return "password must not exceed 72 characters"
	}
	return ""
}
func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	allowed, err := authz.IsAnyOrganizationAdmin(r.Context(), h.db)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	var in input
	if !api.Decode(w, r, &in) {
		return
	}
	if msg := validate(&in, true); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		api.DBError(w, err)
		return
	}
	now := database.Now()
	result, err := h.db.ExecContext(r.Context(), `INSERT INTO users(name,password_hash,created_at,updated_at) VALUES(?,?,?,?)`, in.Name, string(hash), now, now)
	if err != nil {
		api.DBError(w, err)
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
		api.DBError(w, err)
		return
	}
	v, _ := scan(h.db.QueryRowContext(r.Context(), `SELECT id,name,created_at,updated_at FROM users WHERE id=?`, id))
	api.Write(w, 201, v)
}
func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	allowed, err := authz.CanManageUser(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "not allowed to manage this user")
		return
	}
	var in input
	if !api.Decode(w, r, &in) {
		return
	}
	if msg := validate(&in, false); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	var result sql.Result
	if in.Password == "" {
		result, err = h.db.ExecContext(r.Context(), `UPDATE users SET name=?,updated_at=? WHERE id=?`, in.Name, database.Now(), id)
	} else {
		var hash []byte
		hash, err = bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		if err == nil {
			result, err = h.db.ExecContext(r.Context(), `UPDATE users SET name=?,password_hash=?,updated_at=? WHERE id=?`, in.Name, string(hash), database.Now(), id)
		}
	}
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	if in.Password != "" {
		if _, err := h.db.ExecContext(r.Context(), `DELETE FROM auth_sessions WHERE user_id=?`, id); err != nil {
			api.DBError(w, err)
			return
		}
	}
	v, _ := scan(h.db.QueryRowContext(r.Context(), `SELECT id,name,created_at,updated_at FROM users WHERE id=?`, id))
	api.Write(w, 200, v)
}
func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	allowed, err := authz.CanManageUser(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "not allowed to manage this user")
		return
	}
	var soleAdmin int
	err = h.db.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM organization_users target WHERE target.user_id=? AND target.role='admin' AND NOT EXISTS (SELECT 1 FROM organization_users other WHERE other.org_id=target.org_id AND other.role='admin' AND other.user_id<>target.user_id))`, id).Scan(&soleAdmin)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if soleAdmin != 0 {
		api.WriteError(w, http.StatusUnprocessableEntity, "user is the only admin of an organization")
		return
	}
	result, err := h.db.ExecContext(r.Context(), `DELETE FROM users WHERE id=?`, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	w.WriteHeader(204)
}
