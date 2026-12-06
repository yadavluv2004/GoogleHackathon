# GoogleHackathon

**BoloKaro** is the Go and React implementation for the Connaught Place hackathon demo. [Run the prototype and follow the walkthrough](BOLOKARO.md).

# Pahunch

Pahunch is a location-aware voice agent for frontline stops in noisy streets. Workers can speak Hinglish or Tanglish, switch languages mid-sentence, and interrupt a read-back to correct a payment. When a worker enters a geofence, the agent loads the active order, invoice, or lab visit. Gemini Live interprets the request, calls the backend tools, and replies in native audio.

The prototype includes a worker console, a supervisor console, and three workflows with synthetic data. The browser can simulate arrival or use its device location. Mock SMS, payment records, ERP adjustments, and lab updates are stored in SQLite and visible in the supervisor console.

## Run locally

Requires Python 3.10 or newer and a modern browser.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn pahunch.server:app --host 127.0.0.1 --port 8000
```

Open [the worker console](http://127.0.0.1:8000). Choose **Simulate arrival** on a stop, then use its command chips or type a rehearsal command. Rehearsal mode runs without Google credentials. Its deterministic commands exercise the same transaction and geofence logic used by Gemini Live. Browser speech playback is optional and depends on installed voices.

## Two-minute judge walkthrough

1. Select **Hinglish** or **Tanglish** and play the original and filtered traffic samples. The same gateway filter cleans the microphone stream. Simulate arrival at the delivery stop, start Gemini Live, send the mock OTP, and stage ₹640 cash. Interrupt the read-back to correct it to UPI. The preview should change to ₹640 UPI.
2. Select **Simulate outage**, then **Approve and queue**. Show one pending approval in the **Supervisor console**. Select **Restore connection** and show the delivery finishing once, with the three delivery events marked **Offline sync**.
3. Complete the kirana and sample stops using the table below. Show three completed stops and eight ledger events. The kirana invoice should be ₹17,550, and the lab visit should have three linked tubes.
4. Open the provisioned Gemini Enterprise app and ask “Which deliveries were confirmed offline and what amount was recorded?” A previously published synthetic run can be used for this portion while the demonstrated run is indexed.

Command chips run the demos when voice connectivity drops. **Confirm preview** on the worker screen can finish a previously reviewed Live preview after a microphone or session failure. It uses the same geofence and transaction checks.

## Enable native Gemini Live audio

Copy `.env.example` to `.env`, set `GEMINI_API_KEY`, and start the app with that file. [Google AI Studio keys](https://aistudio.google.com/api-keys)

```bash
cp .env.example .env
# Set GEMINI_API_KEY in .env before starting the app.
.venv/bin/python -m uvicorn pahunch.server:app --env-file .env --host 127.0.0.1 --port 8000
```

For Vertex AI, leave the key blank and set `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION` in `.env`. Enable the Vertex AI API in that project and authenticate locally using Application Default Credentials. The prototype defaults to `gemini-4-live` with a Gemini API key and `gemini-3.8-live` with Vertex AI. Set `GEMINI_LIVE_MODEL` in `.env` if your account uses a different native-audio Live model. [Gemini Live API](https://aistudio.google.com/docs/live-api) · [Vertex AI Live sessions](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/live-api/start-manage-session)

Arrive at a simulated stop, click the microphone, and accept browser microphone permission. Use localhost on the same device as the server. To reach the console from another device, serve it over HTTPS for microphone and GPS access.

Once the credentials are in place, verify that the configured model actually returns audio for both stop briefings.

```bash
.venv/bin/python -m pahunch.benchmark --preflight --env-file .env
```

## Demo flow

| Stop | Say or rehearse | Saved outcome |
| --- | --- | --- |
| Doorstep delivery in Hinglish | “Customer ko OTP bhejo.” Then “OTP 4821, chhe sau chaalis rupaye cash mile.” Cut in with “Nahi, cash nahi, UPI se diya.” Confirm with “Haan, confirm kar do.” | Mock OTP sent and verified, ₹640 UPI receipt reported, delivery completed |
| Doorstep delivery in Tanglish | “Customer-ku OTP anuppunga.” Then “OTP 4821, aaru nootru naarpathu roobai cash kuduthaanga.” Cut in with “Illa, cash illa, UPI-la kuduthaanga.” Confirm with “Aama, confirm pannunga.” | Same workflow in Tanglish. The rehearsal chips use digits for the rupee amount. |
| Kirana distribution | “Do carton biscuit kam aaye, agle hafte 5 peti tel.” Confirm after the read-back. | Invoice adjusted to ₹17,550 and five oil cartons ordered for next week |
| Home sample collection | “Identity verify aachu. Fasting-la irukkaar. Barcode 7781 to 7783.” Confirm with “Aama, confirm pannunga.” | Three distinct barcodes linked to a mock lab visit |

Show **Supervisor console** after the stops. It displays saved actions with GPS source and time, completed stops, arrival-to-completion time, and the recorded outcomes. To show the location guard, prepare an update, choose **Leave geofence**, and return to the stop. The earlier preview has been cleared.

The **First audio estimate** measures from the last detected mic speech to scheduled playback. The supervisor console reports the median for turns with a worker transcript and estimates barge-in stop time when the client interrupts queued playback. Rehearsal shows HTTP response time in a separate readout. Use the field protocol below to validate the latency and accuracy targets.

## Noisy speech and payment checks

**Street noise filter** is the default microphone profile. The gateway high-passes low engine rumble and softly attenuates steady noise while keeping the stream continuous. The original and filtered samples use the same synthetic recording for each language. Browser microphone processing remains enabled with either gateway profile. Speech, horns, and nearby conversations can overlap in the same frequency band. The agent asks for a repeat when a detail is unclear, and the worker can finish a reviewed preview on screen if the spoken confirmation fails.

The initial delivery preview requires an exact received amount, one payment method, and a four-digit OTP. Saying only the amount due, reporting a pending payment, offering alternative methods, or reporting a split keeps the delivery open. A method-only correction can reuse the verified amount from the same session. A new amount, an unclear correction, or a contradictory transcript invalidates the old preview. The gateway requires an explicit finalized approval transcript for voice confirmation. On-screen and offline approvals still check the same preview and location.

## Offline approval demo

1. Open the worker console online on localhost or HTTPS so the browser can cache the app shell. Simulate arrival at the delivery stop, send the mock OTP, and stage the ₹640 payment preview. Leave the preview open.
2. Select **Simulate outage** with simulated GPS. Use the browser's **Offline** setting to test a real disconnect and service worker reload. Choose **Approve and queue**, then open **Supervisor console** to see the pending approval. Reload and confirm that the action ledger still shows only the OTP send.
3. Select **Restore connection** for the demo switch, or restore the actual network. The approval moves to **Synced**, and the three delivery events appear in the ledger with an **Offline sync** label. Repeating the same replay returns the existing result.

Offline mode accepts explicit approval of an existing server preview. Voice, new previews, and OTP sending require connectivity. On device GPS, keep the location watcher on or re-enable it after reloading so replay receives a fresh in-geofence fix. Leaving the stop through the server clears its preview. A queued approval then waits for the original stop and shows **Needs review** if that preview is gone.

## Gemini Enterprise supervisor demo

The local **Supervisor console** offers **Download JSONL** for the current demo route. The export contains committed synthetic events with stable IDs, stop references, outcomes, the GPS source, and sync channel. It omits OTP values, raw coordinates, names, raw barcodes, and transcripts.

For direct publishing, set `PAHUNCH_ENTERPRISE_DATA_STORE` in `.env` to the resource name of a structured data store linked to your Gemini Enterprise app. Configure Application Default Credentials with Discovery Engine document update access. Set `PAHUNCH_ENTERPRISE_APP_URL` to show the app link in the supervisor console. [Connect apps and data stores](https://docs.cloud.google.com/gemini/enterprise/docs/apps-data-stores) · [Discovery Engine document API](https://docs.cloud.google.com/gemini/enterprise/docs/reference/rest/v1/projects.locations.collections.dataStores.branches.documents/patch)

```bash
.venv/bin/python -m pahunch.supervisor /path/to/pahunch-supervisor.jsonl --env-file .env --dry-run
.venv/bin/python -m pahunch.supervisor /path/to/pahunch-supervisor.jsonl --env-file .env
```

The second command upserts the synthetic events by document ID. After indexing, ask “Which deliveries were confirmed offline and what amount was recorded?” The delivery demo should return Order #4417 and ₹640 with the source record. You can also upload the JSONL to Cloud Storage for a one-time structured import and map `title` as the display title and `id` as the document identity. [Import from Cloud Storage](https://docs.cloud.google.com/gemini/enterprise/docs/connectors/connect-cloud-storage)

## Dummy audio smoke test

The generator uses the optional eSpeak NG shared library and voice data. It creates 16 labelled WAVs across Hinglish and Tanglish. The fixtures cover local number words, leading-zero OTPs, horns and rumble, a competing speaker, missing amounts and digits, pending and split payments, and noise without a request. `--check-inputs` validates them without credentials. `--smoke` checks extraction, clarification and reply audio through the configured Live gateway.

```bash
.venv/bin/python -m pahunch.dummy_audio
.venv/bin/python -m pahunch.benchmark instance/dummy-voice/dummy-manifest.jsonl --check-inputs
.venv/bin/python -m pahunch.benchmark instance/dummy-voice/dummy-manifest.jsonl --smoke --env-file .env
```

The manifest labels these samples as synthetic and the field target excludes them.

## Street-noise voice validation

Record native Hinglish and Tanglish speakers using the field handset in live street traffic. Include horns, engines and overlapping conversations, and use different speakers and locations. Use invented four-digit codes, including leading zeros, and vary what workers say for OTP, rupee amount and payment method. Include amounts other than the ₹640 due shown in the stop context to catch guesses based on the route context. Balance speakers, methods and traffic conditions across at least 100 independent extraction recordings per language. Add challenge cases with missing digits, pending or split payments, and noise without a payment request. Retain at least two seconds of ambient audio after each utterance.

Export the clips as 16 kHz mono PCM16 WAV. Label the end of the worker's speech in milliseconds from the start of the file and the exact spoken fields. For a clarification case, specify `expected: "clarify"` and a `reason` from `otp_unclear`, `amount_unclear`, `payment_unclear`, `payment_not_received` or `split_payment`. For a background-only recording, use `expected: "ignore"` and set `speech_end_ms` to the time when the observation window starts.

```json
{"id":"ta-001","language":"Tanglish","speaker":"S04","noise":"busy junction","wav":"clips/ta-001.wav","speech_end_ms":2100,"otp":"0372","amount":615,"payment":"upi"}
```

```bash
.venv/bin/python -m pahunch.benchmark field/manifest.jsonl --check-inputs
.venv/bin/python -m pahunch.benchmark field/manifest.jsonl --audio-profile standard --env-file .env > field/results-standard.json
.venv/bin/python -m pahunch.benchmark field/manifest.jsonl --audio-profile street --env-file .env > field/results-street.json
```

The runner streams the same recordings at real-time speed through the gateway under each microphone profile. It reports exact OTP, amount and method extraction, joint accuracy by language and noise condition, and the separate clarification and ignore checks. It also shows how often eligible payments produced a usable preview and how many ineligible payments were held. A missing extraction counts against accuracy. The 95% target requires all three payment fields to match on the same turn for each language. The gateway p95 must also be below 1,000 ms, with missing and early audio counted against that threshold. Set `PAHUNCH_FIELD_REPORT=field/results-street.json` before starting the app to show recorded field results in the supervisor console.

The benchmark clock ends at the first PCM frame at the gateway. To validate the handset's sub-second target, repeat on the deployed worker console over the field network and use a synchronized recording of the worker utterance and handset output to mark speech end and audible response onset. Calculate p95 for each language across the same protocol, counting a missing or early reply as a latency failure. The local fixture checks validate the measurement code. No credentialed street-noise scores or handset latency measurements are available in this workspace.

## How it works

- The browser streams 16 kHz PCM to the FastAPI WebSocket. Gemini Live returns 24 kHz PCM and sends interruption events that clear queued playback.
- The gateway binds each Live session to one stop. The server checks the active geofence against fresh device coordinates and GPS accuracy before executing any action. Simulated coordinates are labelled in the ledger.
- Tools verify OTPs or validate invoice and lab data before staging a preview. Confirmation uses the latest preview and a later turn. SQLite commits stop state and ledger events together and deduplicates matching writes.
- The data and schematic route are for demonstration. Device GPS is a proximity check. The mock OTP represents handoff confirmation, and UPI recording represents a worker report.

## Checks

Run the server and client verification on dummy data with Python and Node.js 20+. It uses a temporary database and the actual application modules with test browser APIs, including capture, playback, service worker caching, and JSONL export.

```bash
.venv/bin/python tests/verify.py --export instance/demo-evidence/pahunch-supervisor.jsonl
```

The verification file contains eight synthetic events. It can seed the Gemini Enterprise demo before presenting. The verification includes a controlled Gemini provider and mocked Discovery Engine requests. The live preflight, field benchmark, and an Enterprise query verify the configured Google services.
# GoogleHackathon
