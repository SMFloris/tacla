package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
)

type Error struct {
	Error string `json:"error"`
}

func Decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		WriteError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		WriteError(w, http.StatusBadRequest, "request body must contain one JSON object")
		return false
	}
	return true
}

func Write(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func WriteError(w http.ResponseWriter, status int, message string) {
	Write(w, status, Error{Error: message})
}

func DBError(w http.ResponseWriter, err error) {
	if err == nil {
		return
	}
	message := err.Error()
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, sql.ErrNoRows):
		WriteError(w, http.StatusNotFound, "resource not found")
	case contains(message, "UNIQUE constraint failed"):
		WriteError(w, http.StatusConflict, "resource already exists")
	case contains(message, "FOREIGN KEY constraint failed"):
		WriteError(w, http.StatusUnprocessableEntity, "referenced resource does not exist")
	case contains(message, "CHECK constraint failed"):
		WriteError(w, http.StatusUnprocessableEntity, "invalid field value")
	default:
		WriteError(w, http.StatusInternalServerError, "internal server error")
	}
}

func contains(value, fragment string) bool {
	for i := 0; i+len(fragment) <= len(value); i++ {
		if value[i:i+len(fragment)] == fragment {
			return true
		}
	}
	return false
}

var ErrNotFound = errors.New("not found")

func ParseID(value string) (int64, bool) {
	id, err := strconv.ParseInt(value, 10, 64)
	return id, err == nil && id > 0
}

func PathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, ok := ParseID(chi.URLParam(r, "id"))
	if !ok {
		WriteError(w, http.StatusUnprocessableEntity, "id must be a positive integer")
	}
	return id, ok
}
