# Pahunch field operations

Pahunch serves the Field and Admin portals from a single Cloud Run service. This implementation lives in `bolokaro/` (Go) and `web/` (React, TypeScript, Ant Design and native browser controls). Demo login details are in [BOLOKARO_DEMO_ACCESS.txt](BOLOKARO_DEMO_ACCESS.txt).

[Open the hosted hackathon prototype](https://bolokaro-273825441125.asia-south1.run.app).

## Run locally

Requires Go 1.26 and Node.js 24.

```sh
npm --prefix web ci
npm --prefix web run build
go run ./bolokaro
```

Open [the local workspace](http://localhost:8080). Local mode uses an in-memory workspace, the schematic map and deterministic rehearsal. To test a phone's microphone and GPS, use the HTTPS Cloud Run URL. Hot reload during development uses `npm --prefix web run dev` with the Go server running on port 8080.

## Demo the workflows

1. Sign in and start at the dispatch hub. Optionally pair a phone by QR. Desktop controls simulated location by default. Use the phone for voice and confirmation after starting the call there.
2. Select Delivery, Printer service and Merchant replenishment in turn. At each stop, ask “Yahan mujhe kya karna hai?” to get the current job briefing.
3. At Delivery, use code `0162` and first say or enter ₹430. The amount fails validation. Correct it to ₹450. On a live call, listen to the readback and say **Confirm** to save the receipt. In a silent rehearsal, select **Confirm and save**.
4. At Printer service, report asset PRN-07, one black toner replacement and a passing test print.
5. At Merchant replenishment, order 30 kg for tomorrow. Check the absolute date and confirm. The purchase order leaves the simulated on-hand stock at 8 kg.
6. Choose **Outside zones** and open the Admin portal to see receipts, zone editing and workspace activity.

Start a real call with **Start call** and allow microphone access. Gemini can prepare changes through tools. Live delivery confirmation is spoken. The action card handles printer service, replenishment, and silent rehearsal confirmations. When an idle or dropped voice connection reconnects, the call keeps recent dialogue from the same location and checks the current workspace for any pending preview or saved receipt. An expired preview must be prepared again.

## Google Cloud

| Setting | Value |
| --- | --- |
| Project | `hackathon-516815` |
| Cloud Run service | `bolokaro` |
| Run and Firestore region | `asia-south1` |
| Runtime identity | `bolokaro-runtime@hackathon-516815.iam.gserviceaccount.com` |
| Gemini Live model | `gemini-3.8-live` |
| Browser Maps key | `bolokaro-maps-key` in Secret Manager, restricted to the Maps JavaScript API and hosted origin |
| Firestore collection | `bolokaro_workspaces` |

The runtime uses its service identity for Firestore and Gemini. Workspace updates use Firestore transactions so paired devices share committed location and receipts. Geofences are evaluated in Go. A call is bound to one device and one context version. Moving to another context reopens the voice connection with the new tools. The WebSocket accepts 16 kHz PCM and plays 24 kHz PCM returned by Gemini. The first-audio estimate is a browser measurement. It does not represent a controlled multilingual, noise or handset benchmark.

From the repository directory, deploy a revision with the configured runtime identity and Maps secret.

```sh
gcloud run deploy bolokaro --source . --project hackathon-516815 \
  --region asia-south1 --no-invoker-iam-check --timeout 900 \
  --concurrency 40 --max-instances 2 --memory 512Mi \
  --service-account bolokaro-runtime@hackathon-516815.iam.gserviceaccount.com \
  --set-env-vars GOOGLE_CLOUD_PROJECT=hackathon-516815,GOOGLE_CLOUD_LOCATION=asia-south1,GEMINI_LIVE_MODEL=gemini-3.8-live \
  --set-secrets GOOGLE_MAPS_BROWSER_KEY=bolokaro-maps-key:1
```

## Checks

```sh
go test -race ./...
npm --prefix web run build
```

The earlier Python prototype and its tests retain their original entry points. Pahunch's synthetic fixtures are defined independently for the Connaught Place scenarios.
