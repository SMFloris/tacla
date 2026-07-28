package httpserver

import (
	"database/sql"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/channelmembers"
	"github.com/tacla/backend/internal/channels"
	"github.com/tacla/backend/internal/memberships"
	"github.com/tacla/backend/internal/organizations"
	"github.com/tacla/backend/internal/users"
)

func New(db *sql.DB, authManager *auth.Manager, ws, messageHistory http.Handler, logger *slog.Logger) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.RealIP)
	r.Use(accessLog(logger))
	r.Use(recoverer(logger))
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := db.PingContext(r.Context()); err != nil {
			api.WriteError(w, 503, "database unavailable")
			return
		}
		api.Write(w, 200, map[string]string{"status": "ok"})
	})
	r.Mount("/api/v1/auth", authManager.Routes())
	r.Group(func(r chi.Router) {
		r.Use(middleware.Timeout(30 * time.Second))
		r.Use(authManager.Require)
		r.Mount("/api/v1/organizations", organizations.New(db).Routes())
		r.Mount("/api/v1/users", users.New(db).Routes())
		r.Mount("/api/v1/organization-users", memberships.New(db).Routes())
		r.Mount("/api/v1/channels", channels.New(db).Routes())
		channelUsers := channelmembers.New(db)
		r.Mount("/api/v1/channel-users", channelUsers.Routes())
		r.Mount("/channel-users", channelUsers.Routes())
		r.Get("/api/v1/messages", messageHistory.ServeHTTP)
		r.Get("/messages", messageHistory.ServeHTTP)
	})
	r.With(authManager.Require).Handle("/api/v1/ws", ws)
	return r
}
func accessLog(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			start := time.Now()
			next.ServeHTTP(ww, r)
			logger.Info("HTTP request", "method", r.Method, "path", r.URL.Path, "status", ww.Status(), "duration", time.Since(start), "request_id", middleware.GetReqID(r.Context()))
		})
	}
}
func recoverer(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if value := recover(); value != nil {
					logger.Error("HTTP panic", "error", value, "stack", string(debug.Stack()))
					api.WriteError(w, 500, "internal server error")
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}
