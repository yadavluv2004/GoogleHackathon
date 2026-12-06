# Pahunch

**Team Megatron · Build with Google Gemini**

Pahunch is a location-aware voice workspace for frontline operations. Move to a job location, ask what needs to be done, and review a proposed action before committing it. The same question can surface a delivery order, a printer checklist, or a merchant inventory record.

[Live demo](https://bolokaro-273825441125.asia-south1.run.app) · [Specs and architecture](https://bolokaro-273825441125.asia-south1.run.app/specs) · [18 industry use cases](https://bolokaro-273825441125.asia-south1.run.app/industries) · [Demo access](BOLOKARO_DEMO_ACCESS.txt)

## Try it

1. Select **Use demo login**, then **Enter workspace**. Choose a case at the top to unlock the map, voice controls and presenter guide.
2. Choose **Delivery handoff** at CP-01. Ask “Yahan mujhe kya karna hai?” in a call, or click the question for a text rehearsal.
3. After location verification, use the optional recipient verification or demo OTP resend in Delivery. Choose **Load example** to fill the rehearsal form. Select **Prepare preview**, then **Confirm and save** after checking the readback. The sample verifies OTP `0162` and records ₹450.
4. Repeat at **Printer service** (CP-02) and **Merchant replenishment** (CP-03). Open **Admin portal** to review all receipts and zone settings.
5. Optionally scan **Pair phone** to use the phone microphone while the desktop presenter controls the map. The scenario bar shows the exact next line to say. The Presenter Guide and Job Action show the synthetic values in **Demo Info Only**.

The three workflows use synthetic customers, cash declarations, inventory and supplier orders.

## Run locally

Requires Go 1.26 and Node.js 24.

```sh
npm --prefix web ci
npm --prefix web run build
go run ./bolokaro
```

Open [http://localhost:8080](http://localhost:8080). Local mode supports the guide and typed rehearsal with a schematic map and in-memory state. For hot reload with the Go server running, use `npm --prefix web run dev`. See the [demo and deployment guide](BOLOKARO.md) for Google Cloud configuration and the hosted microphone and GPS flow.

## Design highlights

| Problem | Pahunch design |
| --- | --- |
| Switching jobs requires hunting for a record | The outer geofence selects the context and allowed Gemini tools. The inner geofence gates actions. |
| A judge needs to show the map while someone speaks | A short-lived QR invitation links the phone to the same workspace. Location and microphone ownership are separate. |
| A spoken mistake could save the wrong information | Go validates the proposed update. The worker checks a preview and confirms it. Firestore commits once and returns a receipt. |
| Extra calls add overhead | Native bidirectional Gemini audio avoids separate transcription and speech synthesis services in the response path. Go checks geofences in process. The browser sends binary PCM over one WebSocket. |

The hosted prototype was checked with five concurrent synthetic voice calls, location-specific responses, a spoken delivery preview, and persistent receipts. The console shows a browser estimate for first audio and a separate HTTP location round trip. These measurements do not establish real-world handset, vernacular, or noisy-street latency.

## Project layout

| Path | Responsibility |
| --- | --- |
| `web/` | React, TypeScript, Ant Design, Maps, narration, guide and AudioWorklet |
| `bolokaro/` | Go API, Gemini Live bridge, workspace state, location policy and receipts |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System diagram, contracts, performance choices and coverage |
| [`BOLOKARO.md`](BOLOKARO.md) | Demo fixtures and Google Cloud deployment |
| [`pahunch/`](docs/PAHUNCH.md) | Earlier Python prototype and its original runbook |

## Contributing

Use synthetic fixtures when filing a bug. Include the portal, job, location source, steps and expected result. For a voice issue, include the language and whether the session ran in Gemini or rehearsal mode. Keep credentials, real locations and voice recordings out of changes and issues.

Before opening a pull request:

```sh
go test -race ./...
npm --prefix web run build
```

Smoke-test the guide from Dispatch Hub to a confirmed receipt. Changes to pair links, context switching or writes should also be checked in two independent browser sessions.


## Google Cloud stack

The [architecture diagram](web/public/architecture/pahunch-architecture.svg) ([editable draw.io source](web/public/architecture/pahunch-architecture.drawio)) shows Cloud Run, Vertex AI with `gemini-3.8-live`, Firestore, Maps JavaScript API, Secret Manager, Cloud Build and Artifact Registry. The browser shows a live call indicator and plays a short connection chime. It preserves the live transcript on voice changes and receives state updates over SSE. The app displays the most recent transcription language estimate and distinguishes actual GPS from simulated coordinates.

Animated scenario avatars come from [Libraries.dev Bot Avatars](https://libraries.dev/bots).
