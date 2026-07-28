package channelmembers

import (
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/authz"
	"github.com/tacla/backend/internal/database"
)

type ChannelMember struct {
	ID                int64   `json:"id"`
	UserID            int64   `json:"user_id"`
	ChannelID         int64   `json:"channel_id"`
	LastReadTimestamp *string `json:"last_read_timestamp"`
	CreatedAt         string  `json:"created_at"`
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

const selectSQL = `SELECT id,user_id,channel_id,last_read_timestamp,created_at FROM channel_users`

func scan(row interface{ Scan(...any) error }) (ChannelMember, error) {
	var v ChannelMember
	err := row.Scan(&v.ID, &v.UserID, &v.ChannelID, &v.LastReadTimestamp, &v.CreatedAt)
	if err == sql.ErrNoRows {
		return v, api.ErrNotFound
	}
	return v, err
}
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	query := `SELECT cu.id,cu.user_id,cu.channel_id,cu.last_read_timestamp,cu.created_at FROM channel_users cu JOIN channels c ON c.id=cu.channel_id JOIN organization_users viewer ON viewer.org_id=c.org_id LEFT JOIN channel_users access ON access.channel_id=c.id AND access.user_id=viewer.user_id WHERE viewer.user_id=? AND (viewer.role='admin' OR c.is_public=1 OR access.id IS NOT NULL)`
	args := []any{authz.UserID(r.Context())}
	if channel := r.URL.Query().Get("channel_id"); channel != "" {
		channelID, ok := api.ParseID(channel)
		if !ok {
			api.WriteError(w, 422, "channel_id must be a positive integer")
			return
		}
		query += ` AND cu.channel_id=?`
		args = append(args, channelID)
	}
	query += ` ORDER BY cu.created_at`
	rows, err := h.db.QueryContext(r.Context(), query, args...)
	if err != nil {
		api.DBError(w, err)
		return
	}
	defer rows.Close()
	items := []ChannelMember{}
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
	v, err := scan(h.db.QueryRowContext(r.Context(), `SELECT cu.id,cu.user_id,cu.channel_id,cu.last_read_timestamp,cu.created_at FROM channel_users cu JOIN channels c ON c.id=cu.channel_id JOIN organization_users viewer ON viewer.org_id=c.org_id LEFT JOIN channel_users access ON access.channel_id=c.id AND access.user_id=viewer.user_id WHERE cu.id=? AND viewer.user_id=? AND (viewer.role='admin' OR c.is_public=1 OR access.id IS NOT NULL)`, id, authz.UserID(r.Context())))
	if err != nil {
		api.DBError(w, err)
		return
	}
	api.Write(w, 200, v)
}

type input struct {
	UserID            int64   `json:"user_id"`
	ChannelID         int64   `json:"channel_id"`
	LastReadTimestamp *string `json:"last_read_timestamp"`
}

func valid(in *input) string {
	if in.UserID <= 0 {
		return "user_id is invalid"
	}
	if in.ChannelID <= 0 {
		return "channel_id is invalid"
	}
	if in.LastReadTimestamp != nil {
		parsed, err := time.Parse(time.RFC3339Nano, *in.LastReadTimestamp)
		if err != nil {
			return "last_read_timestamp must be RFC3339"
		}
		normalized := parsed.UTC().Format(time.RFC3339Nano)
		in.LastReadTimestamp = &normalized
	}
	return ""
}
func (h *Handler) eligible(r *http.Request, userID, channelID int64) error {
	var exists int
	err := h.db.QueryRowContext(r.Context(), `SELECT 1 FROM channels c JOIN organization_users ou ON ou.org_id=c.org_id AND ou.user_id=? WHERE c.id=?`, userID, channelID).Scan(&exists)
	if err == sql.ErrNoRows {
		return errors.New("user must belong to the channel organization")
	}
	return err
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
	allowed, err := authz.CanAdministerChannel(r.Context(), h.db, in.ChannelID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed && in.UserID == authz.UserID(r.Context()) {
		var isPublic bool
		err = h.db.QueryRowContext(r.Context(), `SELECT is_public FROM channels WHERE id=?`, in.ChannelID).Scan(&isPublic)
		if err != nil {
			api.DBError(w, err)
			return
		}
		if !isPublic {
			api.WriteError(w, http.StatusForbidden, "private channels require an invitation")
			return
		}
		allowed = true
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "channel admin role required")
		return
	}
	if err := h.eligible(r, in.UserID, in.ChannelID); err != nil {
		if err.Error() == "user must belong to the channel organization" {
			api.WriteError(w, 422, err.Error())
		} else {
			api.DBError(w, err)
		}
		return
	}
	result, err := h.db.ExecContext(r.Context(), `INSERT INTO channel_users(user_id,channel_id,last_read_timestamp,created_at) VALUES(?,?,?,?)`, in.UserID, in.ChannelID, in.LastReadTimestamp, database.Now())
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
	if msg := valid(&in); msg != "" {
		api.WriteError(w, 422, msg)
		return
	}
	var existingUserID, existingChannelID int64
	if err := h.db.QueryRowContext(r.Context(), `SELECT user_id,channel_id FROM channel_users WHERE id=?`, id).Scan(&existingUserID, &existingChannelID); err != nil {
		api.DBError(w, err)
		return
	}
	allowed, err := authz.CanAdministerChannel(r.Context(), h.db, existingChannelID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed {
		allowed = existingUserID == authz.UserID(r.Context()) && in.UserID == existingUserID && in.ChannelID == existingChannelID
	}
	if !allowed {
		api.WriteError(w, http.StatusForbidden, "not allowed to update this channel membership")
		return
	}
	if err := h.eligible(r, in.UserID, in.ChannelID); err != nil {
		if err.Error() == "user must belong to the channel organization" {
			api.WriteError(w, 422, err.Error())
		} else {
			api.DBError(w, err)
		}
		return
	}
	res, err := h.db.ExecContext(r.Context(), `UPDATE channel_users SET user_id=?,channel_id=?,last_read_timestamp=? WHERE id=?`, in.UserID, in.ChannelID, in.LastReadTimestamp, id)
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
	var userID, channelID int64
	if err := h.db.QueryRowContext(r.Context(), `SELECT user_id,channel_id FROM channel_users WHERE id=?`, id).Scan(&userID, &channelID); err != nil {
		api.DBError(w, err)
		return
	}
	allowed, err := authz.CanAdministerChannel(r.Context(), h.db, channelID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	if !allowed && userID != authz.UserID(r.Context()) {
		api.WriteError(w, http.StatusForbidden, "not allowed to remove this channel membership")
		return
	}
	res, err := h.db.ExecContext(r.Context(), `DELETE FROM channel_users WHERE id=?`, id)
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
