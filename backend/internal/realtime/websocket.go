package realtime

import (
	"context"
	"database/sql"
	"net/http"
	"strings"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/auth"
)

type Sender interface {
	Send(orgID, userID, channelID int64, content string) error
}
type WebSocketHandler struct {
	db     *sql.DB
	hub    *Hub
	sender Sender
}

func NewWebSocketHandler(db *sql.DB, hub *Hub, sender Sender) *WebSocketHandler {
	return &WebSocketHandler{db: db, hub: hub, sender: sender}
}

type clientCommand struct {
	Type      string `json:"type"`
	ChannelID int64  `json:"channel_id"`
	Content   string `json:"content"`
}

func (h *WebSocketHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	orgID, validOrgID := api.ParseID(r.URL.Query().Get("organization_id"))
	identity, ok := auth.IdentityFromContext(r.Context())
	if !ok {
		api.WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	userID := identity.UserID
	if !validOrgID {
		api.WriteError(w, 422, "organization_id must be a positive integer")
		return
	}
	var exists int
	if err := h.db.QueryRowContext(r.Context(), `SELECT 1 FROM organization_users WHERE org_id=? AND user_id=?`, orgID, userID).Scan(&exists); err != nil {
		if err == sql.ErrNoRows {
			api.WriteError(w, 403, "user does not belong to organization")
		} else {
			api.DBError(w, err)
		}
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	events, unsubscribe := h.hub.Subscribe(orgID, userID)
	defer unsubscribe()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	writeErr := make(chan error, 1)
	go func() {
		for {
			select {
			case <-ctx.Done():
				writeErr <- ctx.Err()
				return
			case event, ok := <-events:
				if !ok {
					writeErr <- nil
					return
				}
				if err := wsjson.Write(ctx, conn, event); err != nil {
					writeErr <- err
					return
				}
			}
		}
	}()
	for {
		var command clientCommand
		if err := wsjson.Read(ctx, conn, &command); err != nil {
			return
		}
		if command.Type != "send_message" {
			_ = wsjson.Write(ctx, conn, api.Error{Error: "unsupported event type"})
			continue
		}
		command.Content = strings.TrimSpace(command.Content)
		if command.Content == "" {
			_ = wsjson.Write(ctx, conn, api.Error{Error: "content is required"})
			continue
		}
		var allowed int
		err := h.db.QueryRowContext(ctx, `SELECT 1 FROM channels c LEFT JOIN channel_users cu ON cu.channel_id=c.id AND cu.user_id=? WHERE c.id=? AND c.org_id=? AND (c.is_public=1 OR cu.id IS NOT NULL)`, userID, command.ChannelID, orgID).Scan(&allowed)
		if err != nil {
			_ = wsjson.Write(ctx, conn, api.Error{Error: "channel is not accessible"})
			continue
		}
		if err := h.sender.Send(orgID, userID, command.ChannelID, command.Content); err != nil {
			_ = wsjson.Write(ctx, conn, api.Error{Error: err.Error()})
			continue
		}
		h.hub.Publish(Event{Type: "message_sent", OrganizationID: orgID, ChannelID: command.ChannelID, UserID: userID, Content: command.Content})
		select {
		case err := <-writeErr:
			if err != nil {
				return
			}
		default:
		}
	}
}
