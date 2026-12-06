package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"
)

func (s *server) changes(w http.ResponseWriter, r *http.Request) {
	auth, current, err := s.authenticate(r)
	if err != nil {
		fail(w, http.StatusUnauthorized, "Open a demo workspace")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		fail(w, http.StatusServiceUnavailable, "Workspace stream is unavailable")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	var updates <-chan workspace
	if firestore, ok := s.store.(firestoreStore); ok {
		ch := make(chan workspace, 1)
		updates = ch
		go firestore.watch(ctx, auth.id, ch)
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	tick := time.NewTicker(2500 * time.Millisecond)
	defer tick.Stop()
	var previous []byte
	render := func() bool {
		if !auth.valid(current, time.Now()) {
			_, _ = fmt.Fprint(w, "event: expired\ndata: {}\n\n")
			flusher.Flush()
			return false
		}
		payload, err := json.Marshal(workspaceState(current, auth.device))
		if err != nil {
			return false
		}
		if !bytes.Equal(previous, payload) {
			previous = payload
			if _, err = fmt.Fprintf(w, "data: %s\n\n", payload); err != nil {
				return false
			}
			flusher.Flush()
		}
		return true
	}
	if !render() {
		return
	}
	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			if _, err := fmt.Fprint(w, ": heartbeat\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case next, ok := <-updates:
			if !ok {
				return
			}
			current = next
		case <-tick.C:
			if updates == nil {
				current, err = s.store.get(ctx, auth.id)
				if err != nil {
					return
				}
			}
		}
		if !render() {
			return
		}
	}
}

func (s firestoreStore) watch(ctx context.Context, id string, out chan<- workspace) {
	defer close(out)
	iter := s.ref(id).Snapshots(ctx)
	defer iter.Stop()
	for {
		item, err := readWorkspace(iter.Next())
		if err != nil {
			return
		}
		select {
		case out <- item:
		case <-ctx.Done():
			return
		}
	}
}
