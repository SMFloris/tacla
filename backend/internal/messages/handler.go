package messages

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/tacla/backend/internal/api"
	"github.com/tacla/backend/internal/auth"
	"github.com/tacla/backend/internal/channels"
	"github.com/tacla/backend/internal/irc"
)

const resultLimit = 200

type Message struct {
	Timestamp         string `json:"timestamp"`
	OrganizationID    int64  `json:"org_id"`
	ChannelID         int64  `json:"channel_id"`
	ChannelType       string `json:"channel_type"`
	SenderUUID        any    `json:"sender_uuid,omitempty"`
	SenderNick        string `json:"sender_nick,omitempty"`
	SenderIdent       string `json:"sender_ident,omitempty"`
	SenderAccountID   string `json:"sender_account_id,omitempty"`
	SenderAccountName string `json:"sender_account_name,omitempty"`
	Message           string `json:"message"`
	IsAction          bool   `json:"is_action"`
	StatusTarget      string `json:"status_target,omitempty"`
}

type Handler struct {
	db      *sql.DB
	baseURL string
	client  *http.Client
}

func New(db *sql.DB, baseURL string, client *http.Client) *Handler {
	return &Handler{db: db, baseURL: strings.TrimRight(baseURL, "/"), client: client}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	organizationID, ok := api.ParseID(r.URL.Query().Get("org_id"))
	if !ok {
		api.WriteError(w, http.StatusUnprocessableEntity, "org_id is required and must be a positive integer")
		return
	}
	channelID, ok := api.ParseID(r.URL.Query().Get("channel_id"))
	if !ok {
		api.WriteError(w, http.StatusUnprocessableEntity, "channel_id is required and must be a positive integer")
		return
	}

	timestamp := r.URL.Query().Get("timestamp")
	if timestamp != "" {
		parsed, err := time.Parse(time.RFC3339Nano, timestamp)
		if err != nil {
			api.WriteError(w, http.StatusUnprocessableEntity, "timestamp must be RFC3339")
			return
		}
		timestamp = parsed.UTC().Format(time.RFC3339Nano)
	}
	search := strings.TrimSpace(r.URL.Query().Get("search"))
	if len(search) > 512 {
		api.WriteError(w, http.StatusUnprocessableEntity, "search must not exceed 512 characters")
		return
	}

	identity, ok := auth.IdentityFromContext(r.Context())
	if !ok {
		api.WriteError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var channelType string
	err := h.db.QueryRowContext(r.Context(), `
SELECT c.type FROM channels c
JOIN organization_users ou ON ou.org_id=c.org_id AND ou.user_id=?
LEFT JOIN channel_users cu ON cu.channel_id=c.id AND cu.user_id=?
WHERE c.id=? AND c.org_id=? AND (c.is_public=1 OR cu.id IS NOT NULL)`, identity.UserID, identity.UserID, channelID, organizationID).Scan(&channelType)
	if err == sql.ErrNoRows {
		api.WriteError(w, http.StatusNotFound, "channel not found in organization")
		return
	}
	if err != nil {
		api.DBError(w, err)
		return
	}

	// The exact IRC channel is organization-scoped and remains compatible with
	// events written before org_id became a VictoriaLogs stream field.
	query := `{app="tacla-irc",event="irc.channel_message"} channel:=` + strconv.Quote(channels.IRCName(organizationID, channelType, channelID))
	if search != "" {
		// LogsQL recommends a case-insensitive RE2 filter for case-insensitive
		// substring matching. Escape the input first so it remains literal text.
		query += ` ~` + strconv.Quote(`(?i)`+regexp.QuoteMeta(search))
	}
	query += ` | sort by (_time) | fields _time,org_id,channel_type,sender_uuid,sender_nick,sender_ident,sender_account_id,sender_account_name,_msg,is_action,status_target`

	endpoint, err := url.Parse(h.baseURL + "/select/logsql/query")
	if err != nil {
		api.WriteError(w, http.StatusInternalServerError, "invalid VictoriaLogs URL")
		return
	}
	parameters := endpoint.Query()
	parameters.Set("query", query)
	parameters.Set("limit", strconv.Itoa(resultLimit))
	if timestamp != "" {
		parameters.Set("start", timestamp)
	}
	endpoint.RawQuery = parameters.Encode()

	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint.String(), nil)
	if err != nil {
		api.WriteError(w, http.StatusInternalServerError, "build VictoriaLogs request")
		return
	}
	response, err := h.client.Do(request)
	if err != nil {
		api.WriteError(w, http.StatusBadGateway, "VictoriaLogs is unavailable")
		return
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		api.WriteError(w, http.StatusBadGateway, fmt.Sprintf("VictoriaLogs returned status %d", response.StatusCode))
		return
	}

	items := make([]Message, 0)
	type knownUser struct {
		id   int64
		name string
	}
	knownUsers := make(map[string]knownUser)
	userRows, err := h.db.QueryContext(r.Context(), `SELECT u.id,u.name FROM users u JOIN organization_users ou ON ou.user_id=u.id WHERE ou.org_id=?`, organizationID)
	if err != nil {
		api.DBError(w, err)
		return
	}
	for userRows.Next() {
		var user knownUser
		if err := userRows.Scan(&user.id, &user.name); err != nil {
			userRows.Close()
			api.DBError(w, err)
			return
		}
		knownUsers[irc.UserNick(organizationID, user.id)] = user
	}
	if err := userRows.Close(); err != nil {
		api.DBError(w, err)
		return
	}
	scanner := bufio.NewScanner(response.Body)
	scanner.Buffer(make([]byte, 4096), 1024*1024)
	for scanner.Scan() {
		fields := map[string]string{}
		if err := json.Unmarshal(scanner.Bytes(), &fields); err != nil {
			api.WriteError(w, http.StatusBadGateway, "VictoriaLogs returned an invalid response")
			return
		}
		isAction, _ := strconv.ParseBool(fields["is_action"])
		loggedChannelType := fields["channel_type"]
		if loggedChannelType == "" {
			loggedChannelType = channelType
		}
		var senderUUID any = fields["sender_uuid"]
		senderNick := fields["sender_nick"]
		if user, ok := knownUsers[senderNick]; ok {
			senderUUID = user.id
			senderNick = user.name
		}
		items = append(items, Message{
			Timestamp:         fields["_time"],
			OrganizationID:    organizationID,
			ChannelID:         channelID,
			ChannelType:       loggedChannelType,
			SenderUUID:        senderUUID,
			SenderNick:        senderNick,
			SenderIdent:       fields["sender_ident"],
			SenderAccountID:   fields["sender_account_id"],
			SenderAccountName: fields["sender_account_name"],
			Message:           fields["_msg"],
			IsAction:          isAction,
			StatusTarget:      fields["status_target"],
		})
	}
	if err := scanner.Err(); err != nil {
		api.WriteError(w, http.StatusBadGateway, "failed to read VictoriaLogs response")
		return
	}
	api.Write(w, http.StatusOK, items)
}
