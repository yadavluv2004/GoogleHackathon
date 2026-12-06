package main

import (
	"context"
	"errors"
	"math"
	"sync"
	"time"

	"cloud.google.com/go/firestore"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type position struct {
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	Accuracy float64 `json:"accuracy"`
	Source   string  `json:"source"`
	Time     int64   `json:"time"`
}

type zone struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Kind         string  `json:"kind"`
	Lat          float64 `json:"lat"`
	Lng          float64 `json:"lng"`
	Radius       float64 `json:"radius"`
	ActionRadius float64 `json:"actionRadius"`
}

var zones = []zone{
	{"CP-01", "Handoff North-West", "Delivery", 28.634900, 77.217900, 250, 75},
	{"CP-02", "Printer Service East", "Printer service", 28.633000, 77.224300, 250, 75},
	{"CP-03", "Merchant South", "Merchant replenishment", 28.626500, 77.219600, 250, 75},
	{"CP-04", "Dispatch Hub West", "Dispatch hub", 28.630000, 77.213000, 250, 0},
}

type action struct {
	OTP       string `json:"otp,omitempty" firestore:"-"`
	Amount    int    `json:"amount,omitempty"`
	Asset     bool   `json:"asset,omitempty"`
	Toner     bool   `json:"toner,omitempty"`
	TestPrint bool   `json:"testPrint,omitempty"`
	Quantity  int    `json:"quantity,omitempty"`
	Date      string `json:"date,omitempty"`
}

type preview struct {
	ID      string `json:"id"`
	Zone    string `json:"zone"`
	Summary string `json:"summary"`
	Saved   string `json:"-"`
	Action  action `json:"action"`
	Epoch   int    `json:"epoch"`
	Expires int64  `json:"expires"`
	Created int64  `json:"created"`
}

type receipt struct {
	ID      string    `json:"id"`
	Zone    string    `json:"zone"`
	Summary string    `json:"summary"`
	At      time.Time `json:"at"`
	Source  string    `json:"source"`
	Details *action   `json:"details,omitempty" firestore:",omitempty"`
}

type audit struct {
	Text string    `json:"text"`
	At   time.Time `json:"at"`
}

type workspace struct {
	Version           int       `json:"version"`
	FirstAudioMS      int       `json:"firstAudioMs,omitempty"`
	Zones             []zone    `json:"zones"`
	Position          position  `json:"position"`
	Zone              string    `json:"zone"`
	Epoch             int       `json:"epoch"`
	Eligible          bool      `json:"eligible"`
	Samples           int       `json:"-"`
	FirstFix          int64     `json:"-"`
	Preview           *preview  `json:"preview"`
	Receipts          []receipt `json:"receipts"`
	Audit             []audit   `json:"audit"`
	Notes             []audit   `json:"notes"`
	Owner             string    `json:"-"`
	Phone             string    `json:"-"`
	Paired            bool      `json:"paired"`
	PairCode          string    `json:"-"`
	PairUntil         int64     `json:"-"`
	VoiceDevice       string    `json:"-"`
	VoiceLease        string    `json:"-"`
	VoiceUntil        int64     `json:"-"`
	LocationOwner     string    `json:"locationOwner"`
	Expires           int64     `json:"-"`
	OTPSentAt         int64     `json:"otpSentAt,omitempty"`
	RecipientVerified bool      `json:"recipientVerified,omitempty"`
}

func fresh(owner string, expires int64) workspace {
	hub := zones[3]
	return workspace{
		Owner: owner, Expires: expires, LocationOwner: "desktop",
		Zones: append([]zone(nil), zones...), Zone: hub.ID, Epoch: 1,
		Position: position{Lat: hub.Lat, Lng: hub.Lng, Accuracy: 5, Source: "simulated"},
		Receipts: []receipt{}, Audit: []audit{}, Notes: []audit{},
	}
}

func (w *workspace) event(message string, now time.Time) {
	w.Audit = append(w.Audit, audit{message, now})
	if len(w.Audit) > 60 {
		w.Audit = w.Audit[len(w.Audit)-60:]
	}
}

func distance(a position, z zone) float64 {
	rad := math.Pi / 180
	h := math.Pow(math.Sin((a.Lat-z.Lat)*rad/2), 2) +
		math.Cos(a.Lat*rad)*math.Cos(z.Lat*rad)*math.Pow(math.Sin((a.Lng-z.Lng)*rad/2), 2)
	return 12742000 * math.Asin(math.Sqrt(math.Min(1, h)))
}

func (w workspace) active() zone {
	for _, z := range w.Zones {
		if z.ID == w.Zone {
			return z
		}
	}
	return zone{}
}

func (w *workspace) switchContext(now time.Time) {
	var selected string
	nearest := math.Inf(1)
	for _, z := range w.Zones {
		d := distance(w.Position, z)
		if d <= z.Radius && d < nearest {
			selected, nearest = z.ID, d
		}
	}
	if selected != w.Zone {
		w.Zone = selected
		w.invalidate()
		name := w.active().Name
		if name == "" {
			name = "Outside all zones"
		}
		w.event("Context switched to "+name, now)
	}
}

func (w *workspace) invalidate() {
	w.Epoch++
	w.Preview = nil
	w.resetFixes()
}

func (w *workspace) resetFixes() {
	w.Eligible, w.Samples, w.FirstFix = false, 0, 0
}

func (w workspace) qualifies(now time.Time) bool {
	z := w.active()
	age := now.UnixMilli() - w.Position.Time
	return z.ActionRadius > 0 && age >= -1000 && age <= 10000 &&
		w.Position.Accuracy >= 0 && w.Position.Accuracy <= 25 &&
		distance(w.Position, z)+w.Position.Accuracy <= z.ActionRadius
}

func (w *workspace) updatePosition(p position, now time.Time) {
	last := w.Position
	w.Position = p
	w.switchContext(now)
	if !w.qualifies(now) {
		w.resetFixes()
		w.Preview = nil
		return
	}
	if p.Source != last.Source || p.Time-last.Time > 10000 {
		w.resetFixes()
		w.Preview = nil
	}
	if p.Time <= last.Time && w.Samples != 0 {
		return
	}
	if w.Samples == 0 {
		w.FirstFix = p.Time
	}
	w.Samples++
	w.Eligible = w.Samples >= 3 && p.Time-w.FirstFix >= 5000
}

type store interface {
	get(context.Context, string) (workspace, error)
	create(context.Context, string, workspace) error
	update(context.Context, string, func(*workspace) error) (workspace, error)
}

var errMissing = errors.New("workspace not found")

type memoryStore struct {
	mu    sync.Mutex
	items map[string]workspace
}

func clone(w workspace) workspace {
	w.Zones = append([]zone{}, w.Zones...)
	w.Receipts = append([]receipt{}, w.Receipts...)
	w.Audit = append([]audit{}, w.Audit...)
	w.Notes = append([]audit{}, w.Notes...)
	return w
}

func (m *memoryStore) get(_ context.Context, id string) (workspace, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	w, ok := m.items[id]
	if !ok {
		return workspace{}, errMissing
	}
	return clone(w), nil
}

func (m *memoryStore) create(_ context.Context, id string, w workspace) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, item := range m.items {
		if item.Expires < time.Now().UnixMilli() {
			delete(m.items, key)
		}
	}
	m.items[id] = w
	return nil
}

func (m *memoryStore) update(_ context.Context, id string, fn func(*workspace) error) (workspace, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	w, ok := m.items[id]
	if !ok {
		return workspace{}, errMissing
	}
	w = clone(w)
	nextVersion := w.Version + 1
	if err := fn(&w); err != nil {
		return workspace{}, err
	}
	w.Version = nextVersion
	m.items[id] = w
	return clone(w), nil
}

type firestoreStore struct{ client *firestore.Client }

func (s firestoreStore) ref(id string) *firestore.DocumentRef {
	return s.client.Collection("bolokaro_workspaces").Doc(id)
}

func readWorkspace(snap *firestore.DocumentSnapshot, err error) (workspace, error) {
	var w workspace
	if status.Code(err) == codes.NotFound {
		return w, errMissing
	}
	if err != nil {
		return w, err
	}
	if err := snap.DataTo(&w); err != nil {
		return workspace{}, err
	}
	return clone(w), nil
}

func (s firestoreStore) get(ctx context.Context, id string) (workspace, error) {
	return readWorkspace(s.ref(id).Get(ctx))
}

func (s firestoreStore) create(ctx context.Context, id string, w workspace) error {
	_, err := s.ref(id).Create(ctx, w)
	return err
}

func (s firestoreStore) update(ctx context.Context, id string, fn func(*workspace) error) (workspace, error) {
	var updated workspace
	ref := s.ref(id)
	err := s.client.RunTransaction(ctx, func(_ context.Context, tx *firestore.Transaction) error {
		w, err := readWorkspace(tx.Get(ref))
		if err != nil {
			return err
		}
		nextVersion := w.Version + 1
		if err = fn(&w); err != nil {
			return err
		}
		w.Version = nextVersion
		updated = w
		return tx.Set(ref, w)
	})
	return updated, err
}
