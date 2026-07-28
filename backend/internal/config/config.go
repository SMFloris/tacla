package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

type Config struct {
	HTTPAddr         string
	DatabasePath     string
	VictoriaLogsURL  string
	AuthCookieSecure bool
	AuthSessionTTL   time.Duration
	IRCAddress       string
	IRCPassword      string
	IRCTLS           bool
	IRCTLSInsecure   bool
	IRCSyncEvery     time.Duration
}

func Load() (Config, error) {
	cfg := Config{
		HTTPAddr:        env("HTTP_ADDR", ":8080"),
		DatabasePath:    env("DATABASE_PATH", "data/tacla.db"),
		VictoriaLogsURL: env("VICTORIALOGS_URL", "http://127.0.0.1:9428"),
		AuthSessionTTL:  7 * 24 * time.Hour,
		IRCAddress:      env("IRC_ADDRESS", "127.0.0.1:6667"),
		IRCPassword:     os.Getenv("IRC_PASSWORD"),
		IRCSyncEvery:    15 * time.Second,
	}
	var err error
	if cfg.IRCTLS, err = envBool("IRC_TLS", false); err != nil {
		return Config{}, err
	}
	if cfg.IRCTLSInsecure, err = envBool("IRC_TLS_INSECURE", false); err != nil {
		return Config{}, err
	}
	if cfg.AuthCookieSecure, err = envBool("AUTH_COOKIE_SECURE", false); err != nil {
		return Config{}, err
	}
	if raw := os.Getenv("AUTH_SESSION_TTL"); raw != "" {
		cfg.AuthSessionTTL, err = time.ParseDuration(raw)
		if err != nil {
			return Config{}, fmt.Errorf("AUTH_SESSION_TTL: %w", err)
		}
	}
	if cfg.AuthSessionTTL <= 0 {
		return Config{}, fmt.Errorf("AUTH_SESSION_TTL must be positive")
	}
	if raw := os.Getenv("IRC_SYNC_INTERVAL"); raw != "" {
		cfg.IRCSyncEvery, err = time.ParseDuration(raw)
		if err != nil {
			return Config{}, fmt.Errorf("IRC_SYNC_INTERVAL: %w", err)
		}
	}
	if cfg.IRCSyncEvery <= 0 {
		return Config{}, fmt.Errorf("IRC_SYNC_INTERVAL must be positive")
	}
	return cfg, nil
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func envBool(key string, fallback bool) (bool, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback, nil
	}
	value, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s: %w", key, err)
	}
	return value, nil
}
