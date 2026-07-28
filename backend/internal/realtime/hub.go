package realtime

import (
	"sync"
	"time"
)

type Event struct {
	Type           string    `json:"type"`
	OrganizationID int64     `json:"organization_id"`
	ChannelID      int64     `json:"channel_id,omitempty"`
	UserID         int64     `json:"user_id,omitempty"`
	Sender         string    `json:"sender,omitempty"`
	Content        string    `json:"content,omitempty"`
	Resource       string    `json:"resource,omitempty"`
	Action         string    `json:"action,omitempty"`
	At             time.Time `json:"at"`
}

type subscription struct {
	orgID, userID int64
	events        chan Event
}
type Hub struct {
	mu            sync.RWMutex
	next          uint64
	subscriptions map[uint64]subscription
}

func NewHub() *Hub { return &Hub{subscriptions: make(map[uint64]subscription)} }
func (h *Hub) Subscribe(orgID, userID int64) (<-chan Event, func()) {
	h.mu.Lock()
	h.next++
	id := h.next
	events := make(chan Event, 64)
	h.subscriptions[id] = subscription{orgID: orgID, userID: userID, events: events}
	h.mu.Unlock()
	return events, func() {
		h.mu.Lock()
		if sub, ok := h.subscriptions[id]; ok {
			delete(h.subscriptions, id)
			close(sub.events)
		}
		h.mu.Unlock()
	}
}
func (h *Hub) Publish(event Event) {
	if event.At.IsZero() {
		event.At = time.Now().UTC()
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, sub := range h.subscriptions {
		if sub.orgID != event.OrganizationID {
			continue
		}
		select {
		case sub.events <- event:
		default:
		}
	}
}
