# BoloKaro system architecture

BoloKaro is a same-origin web application for location-aware voice work. The demo runs on Cloud Run in the `hackathon-516815` project with Vertex AI and Firestore in `asia-south1`. All job data is synthetic.

## Components and data flow

```mermaid
flowchart LR
    Desktop["Desktop field and admin portals"]
    Phone["Paired phone and microphone"]
    Maps["Google Maps JS API"]
    Gateway["Cloud Run · Go gateway"]
    Policy["Geofence and context policy"]
    Gemini["Vertex AI · Gemini 3.8 Live"]
    Store["Cloud Firestore"]
    Desktop -->|Map rendering| Maps
    Desktop <-->|HTTPS · location and receipts| Gateway
    Phone <-->|WSS · microphone and playback| Gateway
    Phone <-->|HTTPS · pairing and confirmation| Gateway
    Gateway --> Policy
    Gateway <-->|Audio and typed tool calls| Gemini
    Gateway <-->|Transactional workspace updates| Store
```

React and Ant Design render the map, narrator, guide, confirmation and receipt views. The guide derives its next step from the current workspace, the active job, and the presenter's progress. It highlights the relevant control. Example inputs stay in the visible form until the user prepares and confirms the update. The optional guide voice uses browser speech synthesis. It is separate from Gemini field calls.

The phone exchanges a one-time QR capability for a workspace session. By default the desktop controls location and either device can claim a voice connection. A context change invalidates stale previews and switches the voice session to the new job. The admin portal can change zone geometry, transfer location authority and review the audit and receipt history.

## Location and write policy

- An outer geofence selects the job and available tools.
- An inner geofence requires a fresh, accurate position with a brief dwell. Read-only context remains useful during this check.
- A Gemini tool call or typed form produces a staged preview after job-specific validation.
- The person checks the preview and confirms it in the workspace. Go checks the current context and location again. Firestore writes the structured action and receipt in the same transaction. Retrying a completed confirmation returns the original outcome.
- Hub and outside-zone contexts offer read-only orientation. The map shows when coordinates are simulated.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/login` | Start a judge workspace and issue the session cookie |
| `POST /api/pair` | Exchange a one-time QR capability for a paired session |
| `GET /api/state` | Read current job, location, preview and receipts |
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

The browser loads the map and public project views on demand. Workspace updates reuse unchanged zone geometry so polling and GPS refreshes do not recreate map overlays. The landing photograph is bundled as WebP.
