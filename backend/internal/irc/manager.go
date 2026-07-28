package irc

import (
	"bufio"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"net"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/tacla/backend/internal/channels"
	"github.com/tacla/backend/internal/realtime"
)

type Config struct {
	Address, Password string
	TLS, TLSInsecure  bool
	SyncEvery         time.Duration
}
type channelInfo struct {
	id, orgID int64
	name      string
}
type client struct {
	conn    net.Conn
	scanner *bufio.Scanner
	writeMu sync.Mutex
	stateMu sync.RWMutex
	alive   atomic.Bool
	joined  map[string]channelInfo
	nick    string
}
type Manager struct {
	db      *sql.DB
	hub     *realtime.Hub
	cfg     Config
	logger  *slog.Logger
	mu      sync.RWMutex
	clients map[int64]*client
}

func NewManager(db *sql.DB, hub *realtime.Hub, cfg Config, logger *slog.Logger) *Manager {
	return &Manager{db: db, hub: hub, cfg: cfg, logger: logger, clients: make(map[int64]*client)}
}

func (m *Manager) Run(ctx context.Context) {
	m.sync(ctx)
	ticker := time.NewTicker(m.cfg.SyncEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			m.closeAll()
			return
		case <-ticker.C:
			m.sync(ctx)
		}
	}
}
func (m *Manager) sync(ctx context.Context) {
	rows, err := m.db.QueryContext(ctx, `SELECT o.id,c.id,c.type FROM organizations o LEFT JOIN channels c ON c.org_id=o.id ORDER BY o.id`)
	if err != nil {
		m.logger.Error("IRC sync query failed", "error", err)
		return
	}
	defer rows.Close()
	wanted := map[int64][]channelInfo{}
	for rows.Next() {
		var orgID int64
		var channelID sql.NullInt64
		var typ sql.NullString
		if err := rows.Scan(&orgID, &channelID, &typ); err != nil {
			m.logger.Error("IRC sync scan failed", "error", err)
			return
		}
		if _, ok := wanted[orgID]; !ok {
			wanted[orgID] = nil
		}
		if channelID.Valid {
			wanted[orgID] = append(wanted[orgID], channelInfo{id: channelID.Int64, orgID: orgID, name: channels.IRCName(orgID, typ.String, channelID.Int64)})
		}
	}
	if err := rows.Err(); err != nil {
		m.logger.Error("IRC sync rows failed", "error", err)
		return
	}
	m.mu.Lock()
	for orgID, c := range m.clients {
		if _, ok := wanted[orgID]; !ok || !c.alive.Load() {
			c.conn.Close()
			delete(m.clients, orgID)
		}
	}
	m.mu.Unlock()
	for orgID, list := range wanted {
		c := m.get(orgID)
		if c == nil {
			c, err = m.connect(ctx, orgID)
			if err != nil {
				m.logger.Warn("IRC connection failed", "organization_id", orgID, "error", err)
				continue
			}
			m.mu.Lock()
			m.clients[orgID] = c
			m.mu.Unlock()
			go m.read(orgID, c)
		}
		m.syncChannels(c, list)
	}
}
func (m *Manager) get(orgID int64) *client {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.clients[orgID]
}
func (m *Manager) connect(ctx context.Context, orgID int64) (*client, error) {
	dialer := net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	var err error
	if m.cfg.TLS {
		conn, err = tls.DialWithDialer(&dialer, "tcp", m.cfg.Address, &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: m.cfg.TLSInsecure})
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", m.cfg.Address)
	}
	if err != nil {
		return nil, err
	}
	nick := "tacla_" + strconv.FormatInt(orgID, 10)
	if len(nick) > 15 {
		nick = nick[:15]
	}
	c := &client{conn: conn, joined: make(map[string]channelInfo), nick: nick}
	if err = register(c, nick, m.cfg.Password); err != nil {
		conn.Close()
		return nil, err
	}
	c.alive.Store(true)
	m.logger.Info("IRC registered", "organization_id", orgID, "address", m.cfg.Address)
	return c, nil
}

func register(c *client, nick, password string) error {
	if password != "" {
		if err := c.write("PASS " + password); err != nil {
			return err
		}
	}
	if err := c.write("NICK " + nick); err != nil {
		return err
	}
	if err := c.write(fmt.Sprintf("USER %s 0 * :Tacla organization bridge", nick)); err != nil {
		return err
	}

	_ = c.conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	c.scanner = bufio.NewScanner(c.conn)
	c.scanner.Buffer(make([]byte, 4096), 64*1024)
	for c.scanner.Scan() {
		line := c.scanner.Text()
		if strings.HasPrefix(line, "PING ") {
			if err := c.write("PONG " + strings.TrimPrefix(line, "PING ")); err != nil {
				return err
			}
			continue
		}
		command := commandFromLine(line)
		if command == "001" {
			_ = c.conn.SetReadDeadline(time.Time{})
			return nil
		}
		if command == "ERROR" || (len(command) == 3 && (command[0] == '4' || command[0] == '5')) {
			return fmt.Errorf("IRC registration rejected: %s", line)
		}
	}
	if err := c.scanner.Err(); err != nil {
		return fmt.Errorf("IRC registration failed: %w", err)
	}
	return io.ErrUnexpectedEOF
}

func commandFromLine(line string) string {
	fields := strings.Fields(line)
	if len(fields) == 0 {
		return ""
	}
	if strings.HasPrefix(fields[0], ":") {
		if len(fields) < 2 {
			return ""
		}
		return fields[1]
	}
	return fields[0]
}
func (c *client) write(line string) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	_, err := io.WriteString(c.conn, line+"\r\n")
	return err
}

func (c *client) sendAs(nick, target, content string) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if c.nick != nick {
		if _, err := io.WriteString(c.conn, "NICK "+nick+"\r\n"); err != nil {
			return err
		}
		c.nick = nick
	}
	_, err := io.WriteString(c.conn, "PRIVMSG "+target+" :"+sanitize(content)+"\r\n")
	return err
}
func (m *Manager) syncChannels(c *client, wanted []channelInfo) {
	c.stateMu.Lock()
	defer c.stateMu.Unlock()
	next := make(map[string]channelInfo, len(wanted))
	for _, info := range wanted {
		next[info.name] = info
		if _, ok := c.joined[info.name]; !ok {
			if err := c.write("JOIN " + info.name); err != nil {
				c.alive.Store(false)
				return
			}
		}
	}
	for name := range c.joined {
		if _, ok := next[name]; !ok {
			_ = c.write("PART " + name)
		}
	}
	c.joined = next
}
func (m *Manager) read(orgID int64, c *client) {
	defer c.alive.Store(false)
	scanner := c.scanner
	if scanner == nil {
		scanner = bufio.NewScanner(c.conn)
		scanner.Buffer(make([]byte, 4096), 64*1024)
	}
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "PING ") {
			_ = c.write("PONG " + strings.TrimPrefix(line, "PING "))
			continue
		}
		sender, target, content, ok := parsePrivmsg(line)
		if !ok {
			continue
		}
		c.stateMu.RLock()
		info, ok := c.joined[target]
		c.stateMu.RUnlock()
		if !ok {
			continue
		}
		m.hub.Publish(realtime.Event{Type: "message", OrganizationID: orgID, ChannelID: info.id, Sender: sender, Content: content})
	}
	if err := scanner.Err(); err != nil {
		m.logger.Warn("IRC connection closed", "organization_id", orgID, "error", err)
	}
}
func parsePrivmsg(line string) (string, string, string, bool) {
	if !strings.HasPrefix(line, ":") {
		return "", "", "", false
	}
	prefixRest := strings.SplitN(line[1:], " ", 2)
	if len(prefixRest) != 2 {
		return "", "", "", false
	}
	parts := strings.SplitN(prefixRest[1], " :", 2)
	if len(parts) != 2 {
		return "", "", "", false
	}
	command := strings.Fields(parts[0])
	if len(command) != 2 || command[0] != "PRIVMSG" {
		return "", "", "", false
	}
	sender := strings.SplitN(prefixRest[0], "!", 2)[0]
	return sender, command[1], parts[1], true
}
func (m *Manager) Send(orgID, userID, channelID int64, content string) error {
	m.mu.RLock()
	c := m.clients[orgID]
	m.mu.RUnlock()
	if c == nil || !c.alive.Load() {
		return fmt.Errorf("IRC connection is unavailable")
	}
	c.stateMu.RLock()
	defer c.stateMu.RUnlock()
	for _, info := range c.joined {
		if info.id == channelID {
			return c.sendAs(UserNick(orgID, userID), info.name, content)
		}
	}
	return fmt.Errorf("IRC channel is not joined")
}

// UserNick returns a stable, valid IRC nickname for a Tacla user in an
// organization. The hash suffix prevents collisions after truncation and when
// one user is connected to multiple organizations.
func UserNick(orgID, userID int64) string {
	userIDText := strconv.FormatInt(userID, 10)
	var base strings.Builder
	for _, char := range userIDText {
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9') || char == '_' {
			base.WriteRune(char)
		} else {
			base.WriteByte('_')
		}
		if base.Len() == 18 {
			break
		}
	}
	if base.Len() == 0 {
		base.WriteByte('u')
	}
	digest := sha256.Sum256([]byte(strconv.FormatInt(orgID, 10) + "\x00" + userIDText))
	return "tu_" + base.String() + "_" + hex.EncodeToString(digest[:3])
}
func sanitize(s string) string {
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	if len(s) > 400 {
		s = s[:400]
	}
	return s
}
func (m *Manager) closeAll() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for orgID, c := range m.clients {
		_ = c.write("QUIT :Tacla shutting down")
		_ = c.conn.Close()
		delete(m.clients, orgID)
	}
}
