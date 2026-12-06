package main

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

var india = time.FixedZone("Asia/Kolkata", 19800)

func alreadySaved(w workspace, zone string) bool {
	for _, r := range w.Receipts {
		if r.Zone == zone {
			return true
		}
	}
	return false
}

func briefing(w workspace) string {
	if alreadySaved(w, w.Zone) {
		for _, r := range w.Receipts {
			if r.Zone == w.Zone {
				return r.Summary
			}
		}
	}
	switch w.Zone {
	case "CP-01":
		return "Deliver order DLV-450 to Demo Recipient A. Verify the four-digit OTP and record ₹450 cash collected."
	case "CP-02":
		return "Service printer PRN-07 at Demo Office East. Confirm the asset, replace one black toner and check the test print. Two toner units are available."
	case "CP-03":
		return "Demo Kirana South has 8 kg of sugar on hand, below the 10 kg reorder threshold. Order in 5 kg packs from the demo supplier."
	case "CP-04":
		return "You are at the dispatch hub. Select a job pin to load a delivery, printer service or merchant replenishment task."
	default:
		return "No job is active here. Select a demo pin or move into one of the assigned areas."
	}
}

func stage(w *workspace, a action, id string, epoch int, now time.Time) error {
	if w.Epoch != epoch || !w.Eligible || !w.qualifies(now) {
		return errors.New("Wait for location verification inside the current action area")
	}
	if alreadySaved(*w, w.Zone) {
		return errors.New("This job already has a receipt")
	}
	var summary, saved string
	switch w.Zone {
	case "CP-01":
		if a.OTP != demoOTP {
			return errors.New("Delivery OTP did not match")
		}
		if a.Amount != 45000 {
			return errors.New("The declared cash must match ₹450")
		}
		summary = "Record ₹450 cash and complete delivery DLV-450."
		saved = "Recorded ₹450 cash and completed delivery DLV-450."
	case "CP-02":
		if !a.Asset || !a.Toner || !a.TestPrint {
			return errors.New("Confirm all three service checks")
		}
		summary = "Close service SRV-204 and use one TONER-BK unit, leaving one in stock."
		saved = "Closed service SRV-204 and used one TONER-BK unit. One unit remains."
	case "CP-03":
		if a.Quantity < 5 || a.Quantity > 100 || a.Quantity%5 != 0 {
			return errors.New("Choose 5–100 kg in multiples of 5")
		}
		date, err := time.ParseInLocation("2006-01-02", a.Date, india)
		today := now.In(india).Format("2006-01-02")
		if err != nil || a.Date < today || date.After(now.AddDate(0, 0, 30)) {
			return errors.New("Choose a delivery date within the next 30 days")
		}
		details := fmt.Sprintf("a demo purchase order for %d kg of sugar for %s. On-hand stock remains 8 kg.", a.Quantity, date.Format("2 January 2006"))
		summary, saved = "Submit "+details, "Submitted "+details
	default:
		return errors.New("This location has no write actions")
	}
	a.OTP = ""
	w.Preview = &preview{ID: id, Zone: w.Zone, Summary: summary, Saved: saved, Action: a, Epoch: epoch, Expires: now.Add(2 * time.Minute).UnixMilli(), Created: now.UnixMilli()}
	return nil
}

func commit(w *workspace, id string, now time.Time) error {
	for _, r := range w.Receipts {
		if r.ID == id {
			return nil
		}
	}
	p := w.Preview
	if p == nil || p.ID != id || p.Epoch != w.Epoch || p.Zone != w.Zone || p.Expires < now.UnixMilli() ||
		!w.Eligible || !w.qualifies(now) {
		return errors.New("Review a fresh preview while location verification is active")
	}
	if alreadySaved(*w, p.Zone) {
		return errors.New("This job already has a receipt")
	}
	w.Receipts = append(w.Receipts, receipt{ID: p.ID, Zone: p.Zone, Summary: p.Saved, At: now, Source: w.Position.Source, Details: &p.Action})
	w.event(p.Saved, now)
	w.Preview = nil
	return nil
}

const demoOTP = "0162"

func resendOTP(w *workspace, now time.Time) error {
	if w.Zone != "CP-01" || !w.Eligible || !w.qualifies(now) || alreadySaved(*w, "CP-01") {
		return errors.New("Enter the verified delivery zone before resending the demo code")
	}
	if now.UnixMilli()-w.OTPSentAt < 5000 {
		return errors.New("Wait a few seconds before sending the code again")
	}
	w.OTPSentAt = now.UnixMilli()
	w.Preview = nil
	w.event("Delivery code sent to the demo recipient inbox", now)
	return nil
}

func verifyRecipient(w *workspace, recipient, order string, now time.Time) error {
	if w.Zone != "CP-01" || !w.Eligible || !w.qualifies(now) || alreadySaved(*w, "CP-01") {
		return errors.New("Enter the verified delivery zone before checking recipient details")
	}
	if !strings.EqualFold(strings.TrimSpace(recipient), "Demo Recipient A") || !strings.EqualFold(strings.TrimSpace(order), "DLV-450") {
		return errors.New("Recipient details do not match order DLV-450")
	}
	if !w.RecipientVerified {
		w.event("Verified the demo recipient for DLV-450", now)
	}
	w.RecipientVerified = true
	return nil
}
