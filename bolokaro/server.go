package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"cloud.google.com/go/firestore"
	"google.golang.org/genai"
	"google.golang.org/grpc/status"
)

type server struct {
	store        store
	demoUser     string
	demoPassword string
	mapsKey      string
	model        string
	voice        *genai.Client
	secure       bool
}

type access struct{ id, device, token string }

func (a access) valid(w workspace, now time.Time) bool {
	if w.Expires <= now.UnixMilli() {
		return false
	}
	if a.device == "phone" {
		return safeEqual(a.token, w.Phone)
	}
	return safeEqual(a.token, w.Owner)
}

func secret() string { return hex.EncodeToString(randBytes()) }

func randBytes() []byte {
	b := make([]byte, 24)
	rand.Read(b)
	return b
}

func safeEqual(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func (s *server) authenticate(r *http.Request) (access, workspace, error) {
	cookie, err := r.Cookie("bolokaro")
	if err != nil {
		return access{}, workspace{}, errMissing
	}
	id, token, ok := strings.Cut(cookie.Value, ".")
	if !ok || len(id) != 48 || len(token) != 48 {
		return access{}, workspace{}, errMissing
	}
	w, err := s.store.get(r.Context(), id)
	if err != nil {
		return access{}, workspace{}, err
	}
	if w.Expires <= time.Now().UnixMilli() {
		return access{}, workspace{}, errMissing
	}
	switch {
	case safeEqual(token, w.Owner):
		return access{id, "desktop", token}, w, nil
	case safeEqual(token, w.Phone):
		return access{id, "phone", token}, w, nil
	default:
		return access{}, workspace{}, errMissing
	}
}

func (s *server) cookie(w http.ResponseWriter, id, token string) {
	http.SetCookie(w, &http.Cookie{Name: "bolokaro", Value: id + "." + token, Path: "/", HttpOnly: true,
		Secure: s.secure, SameSite: http.SameSiteLaxMode, MaxAge: 86400})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write response: %v", err)
	}
}

func fail(w http.ResponseWriter, code int, message string) {
	writeJSON(w, code, map[string]string{"error": message})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		fail(w, 415, "Expected JSON")
		return false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(v); err != nil {
		fail(w, 400, "Invalid request")
		return false
	}
	return true
}

func (s *server) login(w http.ResponseWriter, r *http.Request) {
	var req struct{ Username, Password string }
	if !readJSON(w, r, &req) {
		return
	}
	if !safeEqual(req.Username, s.demoUser) || !safeEqual(req.Password, s.demoPassword) {
		fail(w, 401, "Check the demo username and password")
		return
	}
	id, token := secret(), secret()
	item := fresh(token, time.Now().Add(24*time.Hour).UnixMilli())
	if err := s.store.create(r.Context(), id, item); err != nil {
		log.Printf("create workspace: %v", err)
		fail(w, 503, "Workspace storage is unavailable")
		return
	}
	s.cookie(w, id, token)
	s.state(w, item, "desktop")
}

func (s *server) pair(w http.ResponseWriter, r *http.Request) {
	var req struct{ Code string }
	if !readJSON(w, r, &req) {
		return
	}
	id, code, ok := strings.Cut(req.Code, ".")
	if !ok || len(id) != 48 || len(code) != 48 {
		fail(w, 400, "Invalid pairing link")
		return
	}
	now, token := time.Now(), secret()
	item, err := s.store.update(r.Context(), id, func(item *workspace) error {
		if !safeEqual(code, item.PairCode) || now.UnixMilli() > item.PairUntil || now.UnixMilli() > item.Expires {
			return errMissing
		}
		item.PairCode, item.PairUntil = "", 0
		item.Phone, item.Paired = token, true
		item.VoiceDevice, item.VoiceLease, item.VoiceUntil = "", "", 0
		item.event("Phone paired", now)
		return nil
	})
	if err != nil {
		fail(w, 400, "Pairing link expired or already used")
		return
	}
	s.cookie(w, id, token)
	s.state(w, item, "phone")
}

type workspaceView struct {
	workspace
	Key        string `json:"key"`
	Device     string `json:"device"`
	Briefing   string `json:"briefing"`
	VoiceOwner string `json:"voiceOwner"`
}

func workspaceState(item workspace, device string) workspaceView {
	now := time.Now()
	item.Eligible = item.Eligible && item.qualifies(now)
	if item.Preview != nil && (item.Preview.Expires < now.UnixMilli() || !item.Eligible) {
		item.Preview = nil
	}
	voiceOwner := item.VoiceDevice
	if item.VoiceUntil < now.UnixMilli() {
		voiceOwner = ""
	}
	key := sha256.Sum256([]byte(item.Owner))
	return workspaceView{item, hex.EncodeToString(key[:12]), device, briefing(item), voiceOwner}
}
func (s *server) state(w http.ResponseWriter, item workspace, device string) {
	writeJSON(w, 200, workspaceState(item, device))
}

func (s *server) current(w http.ResponseWriter, r *http.Request) {
	a, item, err := s.authenticate(r)
	if err != nil {
		if errors.Is(err, errMissing) {
			fail(w, 401, "Open a demo workspace")
			return
		}
		log.Printf("read workspace: %v", err)
		fail(w, 503, "Workspace storage is unavailable")
		return
	}
	s.state(w, item, a.device)
}

type changeRequest struct {
	Milliseconds int
	Position     position
	Zone         zone
	Action       action
	Epoch        int
	ID           string
	Text         string
	Owner        string
	Recipient    string
	Order        string
}

func inBounds(lat, lng float64) bool {
	return lat >= 28.623807 && lat <= 28.641793 && lng >= 77.209454 && lng <= 77.229946
}

func publish(item *workspace, zone zone, now time.Time) error {
	zone.Name = strings.TrimSpace(zone.Name)
	if zone.Radius < 25 || zone.Radius > 500 || zone.ActionRadius < 0 || zone.ActionRadius > zone.Radius ||
		!inBounds(zone.Lat, zone.Lng) || zone.Name == "" || len(zone.Name) > 80 {
		return errors.New("Enter a name and valid geofence dimensions inside the demo area")
	}
	for i, old := range item.Zones {
		if old.ID == zone.ID {
			zone.Kind = old.Kind
			if old.Kind == "Dispatch hub" {
				zone.ActionRadius = 0
			}
			item.Zones[i] = zone
			item.invalidate()
			item.switchContext(now)
			item.event("Published geofence for "+zone.Name, now)
			return nil
		}
	}
	return errMissing
}

func (s *server) change(w http.ResponseWriter, r *http.Request) {
	a, _, err := s.authenticate(r)
	if err != nil {
		fail(w, 401, "Open a demo workspace")
		return
	}
	op := r.PathValue("operation")
	var req changeRequest
	if !readJSON(w, r, &req) {
		return
	}
	now := time.Now()
	id := secret()
	item, err := s.store.update(r.Context(), a.id, func(item *workspace) error {
		if !a.valid(*item, now) {
			return errMissing
		}
		switch op {
		case "first-audio":
			if item.VoiceDevice != a.device || item.VoiceUntil < now.UnixMilli() || item.Epoch != req.Epoch {
				return errors.New("The call changed before the timing arrived")
			}
			if req.Milliseconds < 1 || req.Milliseconds > 60000 {
				return errors.New("Invalid first audio timing")
			}
			item.FirstAudioMS = req.Milliseconds
		case "location":
			if item.LocationOwner != a.device {
				return errors.New("The other device controls location")
			}
			p := req.Position
			if p.Lat < -90 || p.Lat > 90 || p.Lng < -180 || p.Lng > 180 || p.Accuracy < 0 {
				return errors.New("Invalid position")
			}
			switch p.Source {
			case "simulated":
				if !inBounds(p.Lat, p.Lng) {
					return errors.New("Choose a simulated point inside the demo map")
				}
				p.Time, p.Accuracy = now.UnixMilli(), 5
			case "gps":
				if p.Time <= item.Position.Time && item.Position.Source == "gps" {
					return nil
				}
			default:
				return errors.New("Unknown location source")
			}
			item.updatePosition(p, now)
		case "publish", "pair-code", "unpair", "reset", "location-owner":
			if a.device != "desktop" {
				return errors.New("Use the main workspace for this control")
			}
			switch op {
			case "publish":
				return publish(item, req.Zone, now)
			case "pair-code":
				item.PairCode, item.PairUntil = id, now.Add(3*time.Minute).UnixMilli()
			case "unpair":
				item.Phone, item.Paired, item.PairCode = "", false, ""
				item.PairUntil = 0
				if item.VoiceDevice == "phone" {
					item.VoiceDevice, item.VoiceLease, item.VoiceUntil = "", "", 0
				}
				item.LocationOwner = "desktop"
				item.invalidate()
				item.event("Phone disconnected", now)
			case "reset":
				reset := fresh(item.Owner, item.Expires)
				reset.Phone, reset.Paired, reset.Epoch = item.Phone, item.Paired, item.Epoch+1
				*item = reset
			case "location-owner":
				if req.Owner != "desktop" && (req.Owner != "phone" || !item.Paired) {
					return errors.New("Pair a phone first")
				}
				if item.LocationOwner != req.Owner {
					item.LocationOwner = req.Owner
					item.invalidate()
				}
			}
		case "resend-otp", "verify-recipient":
			if item.VoiceDevice != "" && item.VoiceDevice != a.device && item.VoiceUntil > now.UnixMilli() {
				return errors.New("Use the active call device for this delivery check")
			}
			if op == "resend-otp" {
				return resendOTP(item, now)
			}
			return verifyRecipient(item, req.Recipient, req.Order, now)
		case "preview":
			if item.VoiceDevice != "" && item.VoiceDevice != a.device && item.VoiceUntil > now.UnixMilli() {
				return errors.New("Use the active call device to review this action")
			}
			return stage(item, req.Action, id, req.Epoch, now)
		case "confirm", "discard":
			if item.VoiceDevice != "" && item.VoiceDevice != a.device && item.VoiceUntil > now.UnixMilli() {
				return errors.New("Use the active call device to review this action")
			}
			if op == "confirm" {
				return commit(item, req.ID, now)
			}
			if item.Preview != nil && item.Preview.ID == req.ID {
				item.Preview = nil
			}
		case "note":
			content := strings.TrimSpace(req.Text)
			if content == "" || len(content) > 500 {
				return errors.New("Enter a note of up to 500 characters")
			}
			key := "Note " + req.ID
			for _, entry := range item.Notes {
				if entry.Text == key+" · "+content {
					return nil
				}
			}
			if len(item.Notes) >= 40 {
				return errors.New("This demo workspace already has 40 notes")
			}
			item.Notes = append(item.Notes, audit{key + " · " + content, now})
			item.event("Field note synced", now)
		default:
			return errors.New("Unknown operation")
		}
		return nil
	})
	if err != nil {
		if statusText := businessError(err); statusText != "" {
			fail(w, 409, statusText)
			return
		}
		log.Printf("update workspace: %v", err)
		fail(w, 503, "Workspace storage is unavailable")
		return
	}
	if op == "pair-code" {
		writeJSON(w, 200, map[string]string{"code": a.id + "." + id})
		return
	}
	s.state(w, item, a.device)
}

// Firestore RPC failures can include infrastructure details, so only expose local policy errors.
func businessError(err error) string {
	var rpc interface{ GRPCStatus() *status.Status }
	if errors.As(err, &rpc) {
		return ""
	}
	return err.Error()
}

func envOr(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && strings.EqualFold(u.Host, r.Host)
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"mapsKey": s.mapsKey, "live": s.voice != nil, "model": s.model})
	})
	mux.HandleFunc("POST /api/login", s.login)
	mux.HandleFunc("POST /api/pair", s.pair)
	mux.HandleFunc("GET /api/state", s.current)
	mux.HandleFunc("GET /api/state/stream", s.changes)
	mux.HandleFunc("POST /api/workspace/{operation}", s.change)
	mux.HandleFunc("GET /api/live", s.live)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) { fail(w, 404, "Unknown endpoint") })
	dist := envOr("WEB_DIST", "web/dist")
	files := http.FileServer(http.Dir(dist))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			fail(w, 405, "Method not allowed")
			return
		}
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		if r.URL.Path == "/field" || r.URL.Path == "/admin" || r.URL.Path == "/pair" || r.URL.Path == "/specs" || r.URL.Path == "/industries" {
			http.ServeFile(w, r, filepath.Join(dist, "index.html"))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") && !strings.HasSuffix(r.URL.Path, ".gz") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			if serveCompressed(w, r, dist) {
				return
			}
		}
		files.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method == http.MethodPost && !sameOrigin(r) {
			fail(w, 403, "Origin not allowed")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func run(ctx context.Context) error {
	project := os.Getenv("GOOGLE_CLOUD_PROJECT")
	s := server{
		store:    &memoryStore{items: make(map[string]workspace)},
		demoUser: envOr("DEMO_USERNAME", "judge"), demoPassword: envOr("DEMO_PASSWORD", "BoloKaroDemo2026!"),
		mapsKey: os.Getenv("GOOGLE_MAPS_BROWSER_KEY"), model: envOr("GEMINI_LIVE_MODEL", "gemini-3.8-live"),
		secure: os.Getenv("K_SERVICE") != "",
	}
	if project != "" {
		db, err := firestore.NewClient(ctx, project)
		if err != nil {
			return fmt.Errorf("initialize Firestore: %w", err)
		}
		defer db.Close()
		s.store = firestoreStore{db}
		s.voice, err = genai.NewClient(ctx, &genai.ClientConfig{
			Backend: genai.BackendVertexAI, Project: project, Location: envOr("GOOGLE_CLOUD_LOCATION", "asia-south1"),
			HTTPOptions: genai.HTTPOptions{APIVersion: "v1"},
		})
		if err != nil {
			return fmt.Errorf("initialize Gemini Live: %w", err)
		}
	}
	httpServer := http.Server{Addr: ":" + envOr("PORT", "8080"), Handler: s.routes(), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 90 * time.Second}
	log.Printf("Pahunch listening on %s", httpServer.Addr)
	return httpServer.ListenAndServe()
}

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

func serveCompressed(w http.ResponseWriter, r *http.Request, dist string) bool {
	ext := path.Ext(r.URL.Path)
	if ext != ".js" && ext != ".css" {
		return false
	}
	w.Header().Set("Vary", "Accept-Encoding")
	acceptsGzip := false
	for _, encoding := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		kind, options, _ := strings.Cut(strings.TrimSpace(encoding), ";")
		if !strings.EqualFold(strings.TrimSpace(kind), "gzip") {
			continue
		}
		key, value, hasQuality := strings.Cut(strings.TrimSpace(options), "=")
		if !hasQuality || key != "q" {
			acceptsGzip = true
			continue
		}
		if q, err := strconv.ParseFloat(value, 64); err == nil && q > 0 {
			acceptsGzip = true
		}
	}
	if !acceptsGzip || r.Header.Get("Range") != "" {
		return false
	}
	file, err := os.Open(filepath.Join(dist, path.Clean(r.URL.Path)+".gz"))
	if err != nil {
		return false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return false
	}
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Type", mime.TypeByExtension(ext))
	http.ServeContent(w, r, path.Base(r.URL.Path), info.ModTime(), file)
	return true
}
