package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/genai"
)

func verifyAt(w *workspace, z zone, start time.Time) time.Time {
	for _, offset := range []time.Duration{0, 3 * time.Second, 6 * time.Second} {
		now := start.Add(offset)
		w.updatePosition(position{Lat: z.Lat, Lng: z.Lng, Accuracy: 5, Source: "simulated", Time: now.UnixMilli()}, now)
	}
	return start.Add(6 * time.Second)
}

func TestDeliveryValidationAndConcurrentConfirmation(t *testing.T) {
	ctx := context.Background()
	start := time.Now()
	w := fresh("owner", start.Add(time.Hour).UnixMilli())
	now := verifyAt(&w, zones[0], start)
	if !w.Eligible {
		t.Fatal("delivery location should qualify")
	}
	if stage(&w, action{OTP: "162", Amount: 45000}, "bad", w.Epoch, now) == nil {
		t.Fatal("OTP without its leading zero was accepted")
	}
	if stage(&w, action{OTP: "0162", Amount: 43000}, "bad", w.Epoch, now) == nil {
		t.Fatal("incorrect amount was accepted")
	}
	if err := stage(&w, action{OTP: "0162", Amount: 45000}, "receipt", w.Epoch, now); err != nil {
		t.Fatal(err)
	}
	if w.Preview.Action.OTP != "" {
		t.Fatal("preview retained verifier OTP")
	}
	s := &memoryStore{items: map[string]workspace{"delivery": w}}
	var workers sync.WaitGroup
	for range 5 {
		workers.Go(func() {
			_, err := s.update(ctx, "delivery", func(w *workspace) error { return commit(w, "receipt", now) })
			if err != nil {
				t.Error(err)
			}
		})
	}
	workers.Wait()
	item, err := s.get(ctx, "delivery")
	if err != nil || len(item.Receipts) != 1 || item.Preview != nil {
		t.Fatalf("expected one committed receipt, got %+v (%v)", item.Receipts, err)
	}
}

func TestContextSwitchInvalidatesPreview(t *testing.T) {
	start := time.Now()
	w := fresh("owner", start.Add(time.Hour).UnixMilli())
	now := verifyAt(&w, zones[0], start)
	epoch := w.Epoch
	if err := stage(&w, action{OTP: "0162", Amount: 45000}, "delivery", epoch, now); err != nil {
		t.Fatal(err)
	}
	now = verifyAt(&w, zones[1], now.Add(time.Second))
	if w.Zone != zones[1].ID || w.Epoch == epoch || w.Preview != nil {
		t.Fatal("old context survived the switch")
	}
	if commit(&w, "delivery", now) == nil {
		t.Fatal("cross-zone confirmation succeeded")
	}
	if stage(&w, action{Asset: true, Toner: true, TestPrint: true}, "printer", epoch, now) == nil {
		t.Fatal("old call epoch prepared an action")
	}
	if err := stage(&w, action{Asset: true, Toner: true, TestPrint: true}, "printer", w.Epoch, now); err != nil {
		t.Fatal(err)
	}
	if commit(&w, "printer", now.Add(11*time.Second)) == nil {
		t.Fatal("stale location was accepted")
	}
}

func TestVoiceConfirmationAfterReplacingCall(t *testing.T) {
	ctx := context.Background()
	now := time.Now()
	w := fresh("owner", now.Add(time.Hour).UnixMilli())
	verifyAt(&w, zones[0], now.Add(-6*time.Second))
	if err := stage(&w, action{OTP: "0162", Amount: 45000}, "reviewed", w.Epoch, now); err != nil {
		t.Fatal(err)
	}
	w.VoiceLease = "reconnected"
	s := &server{store: &memoryStore{items: map[string]workspace{"delivery": w}}}
	result := s.voiceTool(ctx, "delivery", "reconnected", w.Epoch, &genai.FunctionCall{Name: "get_current_context"}, false)
	if result["preview_id"] != "reviewed" {
		t.Fatalf("replacement call did not see the pending delivery: %v", result)
	}
	call := &genai.FunctionCall{Name: "confirm_delivery", Args: map[string]any{"preview_id": "reviewed"}}
	for _, phrase := range []string{"", "Don't confirm", "Confirm?", "Confirm the address", "Yes"} {
		if s.voiceTool(ctx, "delivery", "reconnected", w.Epoch, call, deliveryConfirmation(phrase))["saved"] == true {
			t.Fatalf("accepted ambiguous or missing consent: %q", phrase)
		}
	}
	if s.voiceTool(ctx, "delivery", "previous", w.Epoch, call, true)["saved"] == true {
		t.Fatal("a replaced call could confirm")
	}
	for _, phrase := range []string{" Confirm. ", "कन्फर्म।"} {
		if result := s.voiceTool(ctx, "delivery", "reconnected", w.Epoch, call, deliveryConfirmation(phrase)); result["saved"] != true {
			t.Fatalf("confirmation or retry failed: %v", result)
		}
	}
	saved, err := s.store.get(ctx, "delivery")
	if err != nil || len(saved.Receipts) != 1 || saved.Preview != nil {
		t.Fatalf("expected one saved receipt, got %+v (%v)", saved.Receipts, err)
	}
}

func TestGeofenceDwellUsesFreshDistinctFixes(t *testing.T) {
	start := time.Now()
	w := fresh("owner", start.Add(time.Hour).UnixMilli())
	z := zones[2]
	fix := position{Lat: z.Lat, Lng: z.Lng, Accuracy: 5, Source: "gps", Time: start.UnixMilli()}
	for i := range 3 {
		w.updatePosition(fix, start.Add(time.Duration(i)*3*time.Second))
	}
	if w.Eligible {
		t.Fatal("identical GPS fixes qualified")
	}
	now := verifyAt(&w, z, start.Add(7*time.Second))
	if !w.Eligible {
		t.Fatal("fresh and distinct fixes did not qualify")
	}
	now = now.Add(time.Second)
	w.updatePosition(position{Lat: z.Lat, Lng: z.Lng, Accuracy: 30, Source: "gps", Time: now.UnixMilli()}, now)
	if w.Eligible || w.Samples != 0 {
		t.Fatal("inaccurate position did not clear eligibility")
	}
}

func TestRoutesRegister(t *testing.T) {
	s := &server{}
	handler := s.routes()
	request := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("health status = %d", response.Code)
	}
}

func TestEmptyWorkspaceListsEncodeAsArrays(t *testing.T) {
	s := &server{}
	response := httptest.NewRecorder()
	s.state(response, clone(workspace{}), "desktop")
	for _, expected := range []string{`"zones":[]`, `"receipts":[]`, `"audit":[]`, `"notes":[]`} {
		if !strings.Contains(response.Body.String(), expected) {
			t.Errorf("workspace JSON should contain %s", expected)
		}
	}
}

func TestPublicProjectPagesServeApp(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WEB_DIST", dir)
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<main>BoloKaro</main>"), 0600); err != nil {
		t.Fatal(err)
	}
	handler := (&server{}).routes()
	for _, url := range []string{"/specs", "/industries"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, url, nil))
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "BoloKaro") {
			t.Errorf("%s did not serve the application: %d", url, response.Code)
		}
	}
}

func TestDemoRecipientAndOTP(t *testing.T) {
	start := time.Now()
	w := fresh("owner", start.Add(time.Hour).UnixMilli())
	now := verifyAt(&w, zones[0], start)
	if err := verifyRecipient(&w, "Wrong recipient", "DLV-450", now); err == nil {
		t.Fatal("unexpected recipient accepted")
	}
	if err := verifyRecipient(&w, "demo recipient a", "dlv-450", now); err != nil || !w.RecipientVerified {
		t.Fatalf("valid recipient not verified: %v", err)
	}
	if err := stage(&w, action{OTP: demoOTP, Amount: 45000}, "pending", w.Epoch, now); err != nil {
		t.Fatal(err)
	}
	if err := resendOTP(&w, now); err != nil || w.OTPSentAt != now.UnixMilli() || w.Preview != nil {
		t.Fatalf("demo resend did not update inbox and invalidate preview: %v", err)
	}
	if err := resendOTP(&w, now.Add(time.Second)); err == nil {
		t.Fatal("immediate resend accepted")
	}
}

func TestWorkspaceScopeExamples(t *testing.T) {
	if !unrelatedQuestion.MatchString("Can you explain binary search?") {
		t.Fatal("reported unrelated prompt missed")
	}
	if unrelatedQuestion.MatchString("How do I verify the delivery at this stop?") {
		t.Fatal("delivery question blocked")
	}
	if text := redacted("The OTP is 0162"); strings.Contains(text, "0162") {
		t.Fatal("OTP was retained")
	}
}
