package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/config"
	"github.com/tacla/backend/internal/database"
	"github.com/tacla/backend/internal/httpserver"
	"github.com/tacla/backend/internal/irc"
	"github.com/tacla/backend/internal/messages"
	"github.com/tacla/backend/internal/realtime"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := config.Load()
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	db, err := database.Open(ctx, cfg.DatabasePath)
	if err != nil {
		logger.Error("database startup failed", "error", err)
		os.Exit(1)
	}
	defer db.Close()
	authManager := auth.New(db, cfg.AuthSessionTTL, cfg.AuthCookieSecure)
	go authManager.RunCleanup(ctx)
	hub := realtime.NewHub()
	ircManager := irc.NewManager(db, hub, irc.Config{Address: cfg.IRCAddress, Password: cfg.IRCPassword, TLS: cfg.IRCTLS, TLSInsecure: cfg.IRCTLSInsecure, SyncEvery: cfg.IRCSyncEvery}, logger)
	go ircManager.Run(ctx)
	ws := realtime.NewWebSocketHandler(db, hub, ircManager)
	messageHistory := messages.New(db, cfg.VictoriaLogsURL, &http.Client{Timeout: 10 * time.Second})
	// Long-lived WebSockets cannot use server-wide read/write deadlines. REST
	// requests have a router deadline and request bodies are size-limited.
	server := &http.Server{Addr: cfg.HTTPAddr, Handler: httpserver.New(db, authManager, ws, messageHistory, logger), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 0, WriteTimeout: 0, IdleTimeout: 60 * time.Second}
	go func() {
		logger.Info("HTTP server listening", "address", cfg.HTTPAddr)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("HTTP server failed", "error", err)
			stop()
		}
	}()
	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		logger.Error("HTTP shutdown failed", "error", err)
	}
}
