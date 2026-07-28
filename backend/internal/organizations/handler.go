package organizations

import (
	"database/sql"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/authz"
	"github.com/tacla/backend/internal/database"
)

type Organization struct {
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
	r.Route("/{id}", func(r chi.Router) {
		r.Get("/", h.get)
		r.Put("/", h.update)
		r.Delete("/", h.delete)
	})
	return r
}

func scan(row interface{ Scan(...any) error }) (Organization, error) {
	var value Organization
	err := row.Scan(&value.ID, &value.Name, &value.CreatedAt, &value.UpdatedAt)
	if err == sql.ErrNoRows {
		return value, api.ErrNotFound
	}
	return value, err
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(r.Context(), `SELECT o.id,o.name,o.created_at,o.updated_at FROM organizations o JOIN organization_users ou ON ou.org_id=o.id WHERE ou.user_id=? ORDER BY o.name`, authz.UserID(r.Context()))
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer rows.Close()
	items := []Organization{}
	for rows.Next() {
		item, err := scan(rows)
		if err != nil {
			api.DBError(w, err)
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, http.StatusOK, items)
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	item, err := scan(h.db.QueryRowContext(r.Context(), `SELECT o.id,o.name,o.created_at,o.updated_at FROM organizations o JOIN organization_users ou ON ou.org_id=o.id WHERE o.id=? AND ou.user_id=?`, id, authz.UserID(r.Context())))
	if err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, http.StatusOK, item)
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Name string `json:"name"`
	}
	if !api.Decode(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" {
		api.WriteError(w, 422, "name is required")
		return
	}
	now := database.Now()
	tx, err := h.db.BeginTx(r.Context(), nil)
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer tx.Rollback()
	var organizationID int64
	if result, insertErr := tx.ExecContext(r.Context(), `INSERT INTO organizations(name,created_at,updated_at) VALUES(?,?,?)`, input.Name, now, now); insertErr != nil {
		err = insertErr
	} else if organizationID, err = result.LastInsertId(); err == nil {
		_, err = tx.ExecContext(r.Context(), `INSERT INTO organization_users(user_id,org_id,role,created_at,updated_at) VALUES(?,?,?,?,?)`, authz.UserID(r.Context()), organizationID, "admin", now, now)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		api.DBError(w, err)
		return
	}
	item, _ := scan(h.db.QueryRowContext(r.Context(), `SELECT id,name,created_at,updated_at FROM organizations WHERE id=?`, organizationID))
	api.Write(w, http.StatusCreated, item)
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	allowed, err := authz.IsOrganizationAdmin(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	var input struct {
		Name string `json:"name"`
	}
	if !api.Decode(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" {
		api.WriteError(w, 422, "name is required")
		return
	}
	result, err := h.db.ExecContext(r.Context(), `UPDATE organizations SET name=?,updated_at=? WHERE id=?`, input.Name, database.Now(), id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	item, _ := scan(h.db.QueryRowContext(r.Context(), `SELECT id,name,created_at,updated_at FROM organizations WHERE id=?`, id))
	api.Write(w, http.StatusOK, item)
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	id, ok := api.PathID(w, r)
	if !ok {
		return
	}
	allowed, err := authz.IsOrganizationAdmin(r.Context(), h.db, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "organization admin role required")
		return
	}
	result, err := h.db.ExecContext(r.Context(), `DELETE FROM organizations WHERE id=?`, id)
	if err != nil {
		api.DBError(w, err)
		return
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		api.DBError(w, api.ErrNotFound)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
