DEMO_OUTSIDE = (12.93375, 77.62352)
GEOFENCE_METERS = 65
GPS_MAX_AGE = 60
DEMO_OTP = "4821"

STOPS = {
    "delivery": {
        "id": "delivery",
        "name": "Priya Jain",
        "kind": "Doorstep delivery",
        "ref": "Order #4417",
        "address": "Flat 302 · Lakeview Residency",
        "lat": 12.93521,
        "lon": 77.62450,
        "language": "Hinglish",
        "note": "Use Gate 2. Take the lift to the third floor.",
        "facts": [
            {"label": "Amount due", "value": "₹640"},
            {"label": "Handoff", "value": "OTP required"},
        ],
        "amount": 640,
        "briefing": "Flat 302, Priya ji. ₹640 due hai. Gate 2 se aana.",
    },
    "kirana": {
        "id": "kirana",
        "name": "Sharma Kirana",
        "kind": "Kirana distribution",
        "ref": "Invoice #1892",
        "address": "Shop 12 · 6th Block Main Road",
        "lat": 12.93688,
        "lon": 77.62652,
        "language": "Hinglish",
        "note": "Unload at the lane behind the shop.",
        "facts": [
            {"label": "Invoice", "value": "₹18,450"},
            {"label": "Credit due", "value": "₹6,000"},
        ],
        "amount": 18450,
        "biscuit_cartons": 12,
        "biscuit_carton_price": 450,
        "briefing": "Sharma Kirana aa gaya. ₹18,450 ka invoice hai. Unloading peeche wali lane mein hai.",
    },
    "samples": {
        "id": "samples",
        "name": "Mr. Rao",
        "kind": "Home sample collection",
        "ref": "Visit #2206",
        "address": "Villa 8 · Palm Grove Lane",
        "lat": 12.93877,
        "lon": 77.62609,
        "language": "Tanglish",
        "note": "Synthetic visit. Confirm identity, fasting status and three tube barcodes.",
        "facts": [
            {"label": "Test panel", "value": "CBC, HbA1c, lipids"},
            {"label": "Payment", "value": "Prepaid"},
        ],
        "tube_count": 3,
        "briefing": "Mr. Rao veedu vandhachu. Three tubes venum. Fasting-um identity-um confirm pannunga.",
    },
}
