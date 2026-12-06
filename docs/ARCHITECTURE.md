# Pahunch system architecture

Pahunch is a same-origin web application for location-aware voice work. The demo runs on Cloud Run in the `hackathon-516815` project with Vertex AI and Firestore in `asia-south1`. All job data is synthetic.

## Components and data flow

![Pahunch Google Cloud architecture](../web/public/architecture/pahunch-architecture.svg)

[Editable draw.io source](../web/public/architecture/pahunch-architecture.drawio) · [Official Google Cloud service icons](https://cloud.google.com/icons)

```mermaid
flowchart LR
    Desktop["Desktop field and admin portals"]
    Phone["Paired phone and microphone"]
    Maps["Google Maps JS API"]
    Gateway["Cloud Run · Go gateway"]
    Policy["Geofence and context policy"]
    Gemini["Vertex AI · Gemini 3.8 Live"]
    Store["Cloud Firestore"]
    Secrets["Google Cloud Secret Manager"]
    Build["Google Cloud Build"]
    Registry["Artifact Registry"]
    Desktop -->|Map rendering| Maps
    Desktop <-->|HTTPS and SSE · location and receipts| Gateway
    Phone <-->|WSS · microphone and playback| Gateway
    Phone <-->|HTTPS · pairing and confirmation| Gateway
    Gateway --> Policy
    Gateway <-->|Audio and typed tool calls| Gemini
    Gateway <-->|Snapshot stream and transactional writes| Store
    Secrets -->|Restricted Maps key| Gateway
    Build -->|Container image| Registry
    Registry --> Gateway
```

React and Ant Design render the map, narrator, guide, confirmation and receipt views. The guide derives its next step from the current workspace, the active job, and the presenter's progress. It highlights the relevant control. Example inputs stay in the visible form until the user prepares and confirms the update. The guide shows a timed text prompt and synthetic demo values. The active call shows elapsed time, and the latest published first-audio estimate is available in Admin.

The phone exchanges a one-time QR capability for a workspace session. By default the desktop controls location and either device can claim a voice connection. A context change invalidates stale previews and switches the voice session to the new job. The admin portal can change zone geometry, transfer location authority and review the audit and receipt history.

## Location and write policy

- An outer geofence selects the job and available tools.
- An inner geofence requires a fresh, accurate position with a brief dwell. Read-only context remains useful during this check.
- A Gemini tool call or typed form produces a staged preview after job-specific validation.
- The worker reviews the preview. For live delivery, the worker says “Confirm” after the agent reads the update back. Go checks the current microphone turn, voice lease, preview, and location before Firestore saves the action and receipt in one transaction. Silent rehearsals and the other scenarios use the action card. Retrying a completed confirmation returns the original outcome.
- Hub and outside-zone contexts offer read-only orientation. The map shows when coordinates are simulated.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/login` | Start a judge workspace and issue the session cookie |
| `POST /api/pair` | Exchange a one-time QR capability for a paired session |
| `GET /api/state` | Read current job, location, preview and receipts |
| `GET /api/state/stream` | Stream Firestore-backed workspace changes to desktop and phone |
| `POST /api/workspace/location` | Update the position for the device with location authority |
| `POST /api/workspace/preview` | Validate and stage an action |
| `POST /api/workspace/confirm` | Commit the reviewed preview |
| `POST /api/workspace/publish` | Publish revised zone geometry |
| `GET /api/live` | Upgrade to the bidirectional audio WebSocket |

## Speed and measurement

- **Native audio round trip.** The browser AudioWorklet produces 16 kHz mono PCM and streams binary frames to Go. Gemini Live returns 24 kHz audio for incremental playback. The pipeline has no separate speech-to-text or text-to-speech call on the response path.
- **Small local policy check.** In-process distance calculations evaluate four zones without a spatial index or a Maps request in the action path.
- **Regional deployment.** Cloud Run, Vertex AI and Firestore share the Mumbai region. This design avoids adding another service hop for the workspace policy.
- **Bounded streaming.** The browser limits queued outgoing audio. The gateway uses bounded queues and a lease for the active call. Model interruption clears queued playback in the browser. Context changes prevent stale calls from mutating the next job.
- **Separate observations.** First audio is a browser estimate. The location metric is an HTTP round trip. Five concurrent synthetic calls returned answers for three locations. These checks do not measure fair-weather versus street-noise performance, speech accuracy on physical phones, or sustained load.

The [deployment guide](../BOLOKARO.md) documents runtime identity, location, model and local rehearsal. The [industry library](https://bolokaro-273825441125.asia-south1.run.app/industries) lists potential applications beyond the three implemented demo scenarios.

The browser loads the map and public project views on demand. Workspace updates reuse unchanged zone geometry so state changes do not recreate map overlays. The client sends new GPS fixes and refreshes simulated fixes only for active unfinished jobs. The landing and four scenario photographs are bundled as WebP. Cloud Run serves precompressed gzip JavaScript and CSS when accepted.


## Conversation and language

Pahunch limits the system prompt to the current field workspace and redirects common unrelated requests. Gemini input and output transcription create a live transcript. The interface prefers Gemini’s language tag and estimates the language from text when the tag is missing. If the upstream session closes or the worker switches voices, the browser opens a replacement connection with recent dialogue from the same location. The transcript and call timer stay visible during recovery. The workspace remains authoritative for pending previews and receipts. Replayed dialogue cannot authorize a confirmation.

Delivery includes synthetic recipient and order checks and a demo resend inbox. It exercises the workflow without sending real SMS. The three completed tasks produce durable receipts. The fourth case is a read-only dispatch briefing.
