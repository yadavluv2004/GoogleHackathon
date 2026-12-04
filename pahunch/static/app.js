import {LiveAudio} from "./audio.js";
import {drawMap, points} from "./map.js";

const byId = (id) => document.getElementById(id);
const currency = new Intl.NumberFormat("en-IN", {style: "currency", currency: "INR", maximumFractionDigits: 0});
const clock = new Intl.DateTimeFormat("en-IN", {hour: "2-digit", minute: "2-digit", second: "2-digit"});
const statusNames = {pending: "Pending", done: "Completed", exception: "Exception"};
const actionNames = {
  "otp.sent": "OTP sent",
  "otp.verified": "OTP verified",
  "cash.recorded": "Cash recorded",
  "upi.reported": "UPI reported",
  "order.delivered": "Delivery completed",
  "drop.completed": "Kirana drop completed",
  "invoice.adjusted": "Invoice adjusted",
  "future_order.created": "Follow-up order created",
  "lims.updated": "Lab record updated",
  "stop.exception_reported": "Exception reported",
};

let route;
let settings = {};
let examples = {};
let enterpriseUrl = null;
let voiceResults = null;
let sampleRequest = 0;
let sampleUrl = null;
let gpsWatcher = null;
let busy = false;
let live = null;
let rehearsalAudio = false;
let firstAudioSamples = [];
let interruptionSamples = [];
let lastLatency = null;
let lastLatencyKind = "";
let messages = [];
const demoOutageKey = "pahunch-demo-outage";
let demoOffline = false;
try {
  demoOffline = sessionStorage.getItem(demoOutageKey) === "on";
} catch {
  // The simulated outage can still run without session storage.
}
let connected = navigator.onLine && !demoOffline;
let deviceFix = null;
let sentDeviceFixAt = 0;
const routeCache = "pahunch-route";
const queueKey = () => `pahunch-queue:${route?.route_key}`;
const transcriptDraft = {worker: null, agent: null};

function element(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function showNotice(text = "") {
  byId("notice").textContent = text;
  byId("notice").hidden = !text;
}

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
  };
  let response;
  try {
    if (demoOffline) throw new Error("Simulated outage");
    response = await fetch(path, {...options, cache: "no-store", signal: AbortSignal.timeout(8000)});
    if (demoOffline) throw new Error("Simulated outage");
  } catch {
    connected = false;
    endLive();
    render();
    throw new Error("Offline. Approved updates can be queued for sync.");
  }
  connected = true;
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The backend could not process this request.");
  return data;
}

function activeStop() {
  if (!connected && !approvalPosition()) return undefined;
  return route?.stops.find((stop) => stop.id === route.active_stop);
}

function voiceLanguage(stop) {
  return byId("voice-language").value || stop?.language;
}

function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function readQueue() {
  return route?.route_key ? readStorage(queueKey(), []) : [];
}

function saveQueue(entries) {
  try {
    localStorage.setItem(queueKey(), JSON.stringify(entries));
  } catch {
    throw new Error("The browser could not save the offline queue. Enable local storage and try again.");
  }
}

function approvalPosition() {
  const stop = route?.stops.find((item) => item.id === route.active_stop);
  if (!stop) return null;
  if (route.position.source === "simulated") {
    return {...route.position, observed_at: Date.now() / 1000};
  }
  if (!deviceFix || Date.now() / 1000 - deviceFix.observed_at > route.gps_max_age_seconds) return null;
  const radians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = radians(deviceFix.lat - stop.lat);
  const deltaLon = radians(deviceFix.lon - stop.lon);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(radians(stop.lat)) *
    Math.cos(radians(deviceFix.lat)) * Math.sin(deltaLon / 2) ** 2;
  const distance = 6_371_000 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
  return distance + deviceFix.accuracy <= route.geofence_meters ? deviceFix : null;
}

function queueConfirmation() {
  const position = approvalPosition();
  if (connected || !route?.preview_id || !position || activeStop()?.state !== "pending") return;
  const entries = readQueue();
  if (entries.some((entry) => entry.confirmation_id === route.preview_id)) return;
  try {
    saveQueue([...entries, {
      route_key: route.route_key, stop_id: route.active_stop, confirmation_id: route.preview_id,
      position, queued_at: Date.now() / 1000, status: "queued", summary: route.preview,
    }]);
    showNotice("Approval queued on this device. It will sync when this stop is active again.");
    render();
  } catch (error) {
    showNotice(error.message);
  }
}

async function approvePreview() {
  if (!connected || !activeStop() || !route?.preview_id) return;
  await withBusy(async () => {
    endLive();
    const {result, route: next} = await api("/api/approve", {
      route_key: route.route_key, stop_id: route.active_stop, confirmation_id: route.preview_id,
    });
    addMessage("system", result.message);
    applyRoute(next);
    showNotice(result.message);
  });
}

async function toggleDemoOutage() {
  if (busy || !route || (!connected && !demoOffline) || route.position.source !== "simulated") return;
  demoOffline = !demoOffline;
  try {
    if (demoOffline) sessionStorage.setItem(demoOutageKey, "on");
    else sessionStorage.removeItem(demoOutageKey);
  } catch {
    // The current tab still tracks the outage.
  }
  if (demoOffline) enterOffline();
  else await withBusy(refreshAndSync);
}

function enterOffline() {
  connected = false;
  endLive();
  showNotice(demoOffline ? "Simulated outage. Queue a reviewed preview, then restore the connection."
    : "Offline. A reviewed preview can be approved and queued here.");
  render();
}

async function syncQueue() {
  for (const entry of readQueue().filter((item) => ["queued", "waiting"].includes(item.status))) {
    const {route_key, stop_id, confirmation_id, position, queued_at} = entry;
    if (position.source === "device" && (sentDeviceFixAt <= queued_at || Date.now() / 1000 - sentDeviceFixAt > 30)) continue;
    const {result, route: next} = await api("/api/queue/replay", {route_key, stop_id, confirmation_id, position, queued_at});
    saveQueue(readQueue().map((item) => item.confirmation_id === confirmation_id ? {...item, ...result} : item));
    applyRoute(next);
    if (result.status === "synced") showNotice(result.message);
  }
}

async function refreshAndSync() {
  const loaded = await api("/api/route");
  settings = loaded.live;
  examples = loaded.commands;
  enterpriseUrl = loaded.enterprise_url;
  voiceResults = loaded.voice_results;
  applyRoute(loaded.route, {newRun: route?.route_key !== loaded.route.route_key});
  if (deviceFix && deviceFix.observed_at > sentDeviceFixAt && route.position.source === "device" &&
      Date.now() / 1000 - deviceFix.observed_at <= 30) {
    await sendDeviceFix(deviceFix);
  }
  await syncQueue();
}

function addMessage(party, text) {
  const message = {party, text};
  messages.push(message);
  if (messages.length > 60) messages.shift();
  renderTranscript();
  return message;
}

function clearTranscript() {
  messages = [];
  transcriptDraft.worker = transcriptDraft.agent = null;
}

function renderTranscript() {
  const log = byId("transcript");
  if (!messages.length) {
    log.replaceChildren(element("p", "message system", "Choose Simulate arrival on any stop to begin."));
    return;
  }
  const labels = {worker: "You", agent: "Pahunch", system: "Route"};
  log.replaceChildren(...messages.map(({party, text}) => {
    const row = element("div", `message ${party}`);
    row.append(element("strong", "", labels[party]), element("span", "", text));
    return row;
  }));
  log.scrollTop = log.scrollHeight;
}

function speakReply(text, language) {
  if (!rehearsalAudio || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language === "Tanglish" ? "ta-IN" : "en-IN";
  utterance.onstart = () => byId("voice-hero").classList.add("speaking");
  utterance.onend = utterance.onerror = () => byId("voice-hero").classList.remove("speaking");
  speechSynthesis.speak(utterance);
}

function applyRoute(next, {newRun = false} = {}) {
  const changed = newRun || route?.active_stop !== next.active_stop;
  route = next;
  try {
    const {mock_customer_otp, ...cached} = next;
    localStorage.setItem(routeCache, JSON.stringify(cached));
  } catch {
    // Online use does not require local storage.
  }
  if (changed) {
    endLive();
    clearVoiceSample();
    window.speechSynthesis?.cancel();
    clearTranscript();
    lastLatency = null;
    lastLatencyKind = "";
    const stop = activeStop();
    if (stop) addMessage("system", `${stop.ref} loaded at ${stop.address}.`);
    if (stop?.state === "pending") addMessage("agent", stop.briefing);
  }
  render();
}

async function withBusy(work) {
  if (busy) return;
  busy = true;
  renderControls();
  showNotice();
  try {
    await work();
  } catch (error) {
    showNotice(error.message);
  } finally {
    busy = false;
    renderControls();
  }
}

function stopGPS() {
  if (gpsWatcher !== null) navigator.geolocation.clearWatch(gpsWatcher);
  gpsWatcher = null;
  deviceFix = null;
  sentDeviceFixAt = 0;
}

async function simulate(id) {
  if (!connected) return;
  await withBusy(async () => {
    stopGPS();
    applyRoute(await api(`/api/simulate/${id}`, {}));
    await syncQueue();
  });
}

async function reset() {
  await withBusy(async () => {
    stopGPS();
    endLive();
    firstAudioSamples = [];
    interruptionSamples = [];
    lastLatency = null;
    lastLatencyKind = "";
    applyRoute(await api("/api/reset", {}), {newRun: true});
  });
}

async function sendDeviceFix({lat, lon, accuracy, observed_at}) {
  const next = await api("/api/location", {lat, lon, accuracy});
  sentDeviceFixAt = observed_at;
  applyRoute(next);
  if (!next.active_stop && accuracy > next.geofence_meters) showNotice("GPS accuracy is too low to activate a stop.");
}

function toggleGPS() {
  if (gpsWatcher !== null) {
    if (connected) simulate("outside");
    else {
      stopGPS();
      render();
    }
    return;
  }
  if (!navigator.geolocation) {
    showNotice("This browser cannot read device location.");
    return;
  }
  showNotice("Waiting for a device GPS fix.");
  gpsWatcher = navigator.geolocation.watchPosition(({coords, timestamp}) => {
    if (Date.now() - timestamp > 30000) return;
    deviceFix = {lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy,
      source: "device", observed_at: timestamp / 1000};
    if (!connected) {
      render();
      return;
    }
    withBusy(async () => {
      await sendDeviceFix(deviceFix);
      await syncQueue();
    });
  }, (error) => {
    stopGPS();
    showNotice(error.message || "Could not read device location.");
    renderControls();
  }, {enableHighAccuracy: true, timeout: 12000, maximumAge: 0});
  renderControls();
}

async function rehearse(text) {
  const stop = activeStop();
  if (!connected || !text.trim() || !stop || stop.state !== "pending" || live) return;
  await withBusy(async () => {
    window.speechSynthesis?.cancel();
    byId("voice-hero").classList.remove("speaking");
    addMessage("worker", text);
    const started = performance.now();
    const response = await api("/api/rehearse", {stop_id: stop.id, text});
    lastLatency = Math.round(performance.now() - started);
    lastLatencyKind = "Rehearsal reply";
    addMessage("agent", response.result.message);
    applyRoute(response.route);
    speakReply(response.result.message, voiceLanguage(stop));
  });
}

function renderMap() {
  const active = activeStop()?.id;
  const map = byId("map-pins");
  map.replaceChildren();
  route?.stops.forEach((stop, index) => {
    const pin = element("button", `map-pin ${stop.state}`, stop.state === "done" ? "✓" : String(index + 1));
    const [x, y] = points[stop.id];
    pin.style.left = `${x * 100}%`;
    pin.style.top = `${y * 100}%`;
    if (stop.id === active) pin.classList.add("active");
    pin.type = "button";
    pin.disabled = !connected;
    pin.setAttribute("aria-label", `Simulate arrival at ${stop.name}`);
    pin.addEventListener("click", () => simulate(stop.id));
    map.append(pin);
  });
  drawMap(byId("route-map"), route && {...route, active_stop: active});
}

function renderRoute() {
  if (!route) return;
  const activeId = activeStop()?.id;
  const list = byId("stops");
  list.replaceChildren();
  route.stops.forEach((stop, index) => {
    const active = stop.id === activeId;
    const item = element("li", `stop-row${active ? " current" : ""}`);
    const marker = element("span", `stop-index ${stop.state}`, stop.state === "done" ? "✓" : String(index + 1));
    const description = element("div");
    description.append(element("strong", "", stop.name), element("small", "", stop.kind));
    const button = active
      ? element("span", "stop-status", stop.state === "pending" ? "On site" : statusNames[stop.state])
      : element("button", "button secondary", "Simulate arrival");
    if (!active) {
      button.type = "button";
      button.disabled = !connected;
      button.setAttribute("aria-label", `Simulate arrival at ${stop.name}`);
      button.addEventListener("click", () => simulate(stop.id));
    }
    item.append(marker, description, button);
    list.append(item);
  });
  const closed = route.metrics.completed + route.metrics.exceptions;
  byId("progress-text").textContent = `${closed} / ${route.stops.length} stops closed`;
  byId("progress-rail").firstElementChild.style.width = `${100 * closed / route.stops.length}%`;
  byId("gps-tag").textContent = route.position.source === "simulated" ? "GPS simulation" : "Device GPS";
  renderMap();
}

function renderContext() {
  const container = byId("context");
  const stop = activeStop();
  container.replaceChildren();
  byId("language").textContent = stop ? voiceLanguage(stop) : "Awaiting stop";
  if (!stop) {
    container.append(element("p", "context-empty", "Location gate closed. Order, invoice and visit details appear on arrival."));
    return;
  }
  const title = element("div", "context-title");
  title.append(element("strong", "", stop.ref), element("span", "", stop.address),
    element("span", "", `${route.distances[stop.id]} m · Inside geofence`));
  const facts = element("div", "context-fields");
  for (const fact of stop.facts) {
    const value = fact.label === "Handoff" && stop.otp_sent ? "OTP sent" : fact.value;
    facts.append(element("span", "", `${fact.label} · ${value}`));
  }
  if (route.mock_customer_otp) facts.append(element("span", "", `Mock customer OTP · ${route.mock_customer_otp}`));
  if (stop.state !== "pending") facts.append(element("span", "", statusNames[stop.state]));
  container.append(title, facts, element("p", "context-note", stop.note));
}

function renderControls() {
  const stop = activeStop();
  const stopped = stop?.state !== "pending";
  const voice = byId("voice-hero");
  const ready = live?.ready;
  const phase = live?.phase;
  const service = byId("service");
  const serviceDot = element("i");
  service.replaceChildren(serviceDot, document.createTextNode(
    demoOffline ? "Simulated outage" : !connected ? "Offline" : ready ? "Gemini connected"
      : settings.available ? "Gemini configured" : "Rehearsal mode"));
  service.classList.toggle("is-live", !!ready);
  voice.classList.toggle("connected", !!ready);
  voice.classList.toggle("listening", !!ready && phase === "listening");
  voice.classList.toggle("speaking", phase === "speaking" || !!window.speechSynthesis?.speaking);
  byId("mic").disabled = busy || !connected || (!live && (stopped || !settings.available));
  byId("mic").setAttribute("aria-label", live ? "End Gemini Live" : "Start Gemini Live");
  byId("voice-label").textContent = live
    ? (ready ? (phase === "speaking" ? "SPEAKING" : "LIVE LISTENING") : "CONNECTING")
    : !stop ? "AWAITING ARRIVAL" : stopped ? "STOP CLOSED" : settings.available ? "AT STOP" : "REHEARSAL";
  byId("voice-title").textContent = live
    ? (ready ? (phase === "speaking" ? "Pahunch is speaking" : "Go ahead, I'm listening") : "Opening Gemini Live")
    : !stop ? "Ready when you arrive" : stop.state === "done" ? "Stop completed" : stop.state === "exception"
      ? "Exception logged" : settings.available ? "Start a voice conversation" : "Rehearse this stop";
  byId("voice-help").textContent = !connected ? "Reconnect to use voice or enter new updates." : live
    ? (ready ? "Speak naturally. You can interrupt a reply." : "Allow microphone access when prompted.")
    : !stop ? "Simulate an arrival to activate the agent." : stopped ? "Open the supervisor console to see what was saved."
      : settings.available ? "Enable your microphone to speak with Gemini." : "Try a sample command or enter your own.";
  byId("latency").textContent = lastLatency === null ? "First audio · —" : `${lastLatencyKind} · ${lastLatency} ms`;
  byId("voice-language").disabled = !!live;
  byId("audio-profile").disabled = !!live;
  renderAudioCondition();
  byId("sample-label").textContent = `${voiceLanguage(stop) || "Hinglish"} synthetic traffic sample`;
  byId("sample-standard").disabled = byId("sample-street").disabled = !!live || !connected;
  byId("reset").disabled = busy || !connected || !route;
  const demoOutage = byId("demo-offline");
  demoOutage.disabled = busy || route?.position.source !== "simulated" || (!connected && !demoOffline);
  demoOutage.textContent = demoOffline ? "Restore connection" : "Simulate outage";
  demoOutage.setAttribute("aria-pressed", String(demoOffline));
  byId("leave").disabled = busy || !connected || !stop;
  byId("device-gps").disabled = busy || !route;
  byId("device-gps").textContent = gpsWatcher === null ? "Use device GPS" : "Stop device GPS";

  const pending = byId("pending");
  pending.hidden = !stop || !route?.preview;
  pending.textContent = stop ? route?.preview || "" : "";
  const queued = readQueue().find((entry) => entry.confirmation_id === route?.preview_id);
  const approve = byId("approve-preview");
  approve.hidden = !connected || stopped || !route?.preview_id || !!queued;
  approve.disabled = busy;
  const queueButton = byId("queue-confirm");
  queueButton.hidden = connected || stopped || !route?.preview_id || !!queued;
  const queueHelp = byId("queue-help");
  queueHelp.hidden = connected || !route?.preview_id;
  queueHelp.textContent = queued ? "Approved on this device. Check Offline sync for progress."
    : stop ? "Approve the preview to save it on this device." : "A fresh fix inside this stop is required to queue the approval.";
  byId("command").disabled = byId("send").disabled = busy || !connected || stopped || !!live;
  byId("command").placeholder = !connected ? "Offline" : live ? "Microphone is active" : "Rehearse a command…";
  byId("audio-toggle").hidden = !window.speechSynthesis;
  byId("audio-toggle").disabled = !!live;
  byId("audio-toggle").setAttribute("aria-pressed", String(rehearsalAudio));
  byId("audio-toggle").textContent = rehearsalAudio ? "Mute rehearsal replies" : "Play rehearsal replies";
  const commands = byId("commands");
  commands.replaceChildren();
  if (connected && !stopped && !live) {
    const commandPack = stop.id === "delivery" && voiceLanguage(stop) === "Tanglish" ? "delivery_tanglish" : stop.id;
    const options = [...(examples[commandPack] || [])];
    if (route.preview) {
      options.push({label: "Cancel", text: "Cancel"});
    }
    for (const option of options) {
      const chip = element("button", "chip", option.label);
      chip.type = "button";
      chip.disabled = busy;
      chip.addEventListener("click", () => rehearse(option.text));
      commands.append(chip);
    }
  }
  if (route) renderQueue();
}

function detailsText(details) {
  if (!details) return "Awaiting an update.";
  if (details.payment) return `${currency.format(details.amount)} ${details.payment.toUpperCase()} · OTP verified`;
  if (details.adjusted_invoice !== undefined) {
    return `${details.missing_biscuit_cartons} biscuit cartons short · ${currency.format(details.adjusted_invoice)} invoice · ${details.next_oil_cartons} oil cartons for next week`;
  }
  if (details.barcodes) return `Tubes ${details.barcodes.join(", ")} · Mock lab manifest`;
  return details.reason || (details.recipient ? `Mock SMS for ${details.recipient}` : "");
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return Math.round((sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2);
}

function renderOps() {
  renderVoiceValidation();
  if (!route) return;
  const firstAudio = median(firstAudioSamples);
  const interrupt = median(interruptionSamples);
  const visit = median(route.metrics.stop_seconds);
  const metrics = [
    ["Stops completed", `${route.metrics.completed} / ${route.stops.length}`, `${route.metrics.exceptions} flagged for dispatch`],
    ["Backend actions", route.metrics.actions, "Timestamped and location-checked"],
    ["First audio estimate · median", firstAudio === null ? "—" : `${firstAudio} ms`,
      interrupt === null ? `${firstAudioSamples.length} measured voice turns` : `Barge-in estimate ${interrupt} ms`],
    ["At-stop time · median", visit === null ? "—" : `${visit} s`, "Arrival to saved completion"],
  ];
  byId("metric-grid").replaceChildren(...metrics.map(([title, value, subtitle]) => {
    const card = element("article", "panel metric");
    card.append(element("span", "", title), element("strong", "", value), element("p", "", subtitle));
    return card;
  }));
  const ledger = byId("ledger");
  ledger.replaceChildren();
  if (!route.events.length) {
    ledger.append(element("p", "ledger-empty", "Saved actions will appear here with their stop, GPS source and timestamp."));
  } else {
    const wrap = element("div", "ledger-wrap");
    const table = element("table");
    const head = table.createTHead().insertRow();
    ["Action", "Stop", "Location", "Time"].forEach((title) => {
      const header = element("th", "", title);
      header.scope = "col";
      head.append(header);
    });
    const body = table.createTBody();
    for (const event of route.events) {
      const stop = route.stops.find((item) => item.id === event.stop_id);
      const row = body.insertRow();
      const action = row.insertCell();
      action.textContent = actionNames[event.action] || event.action;
      const channelNames = {gemini: "Gemini Live", offline: "Offline sync", simulation: "Rehearsal", manual: "On-screen approval"};
      action.append(element("span", "", channelNames[event.channel] || event.channel));
      row.insertCell().textContent = stop.ref;
      const place = row.insertCell();
      place.textContent = `${event.source === "simulated" ? "Simulated" : "Device GPS"} · ${event.distance} m`;
      place.append(element("span", "", `${event.lat.toFixed(5)}, ${event.lon.toFixed(5)}`));
      row.insertCell().textContent = clock.format(new Date(event.created_at));
    }
    wrap.append(table);
    ledger.append(wrap);
  }
  byId("outcomes").replaceChildren(...route.stops.map((stop) => {
    const card = element("article", "outcome");
    const header = element("header");
    header.append(element("strong", "", `${stop.name} · ${stop.ref}`), element("span", "tag", statusNames[stop.state]));
    card.append(header, element("p", "", detailsText(stop.result)));
    return card;
  }));
}

function renderVoiceValidation() {
  const output = byId("voice-validation-results");
  const status = byId("voice-validation-status");
  output.hidden = !voiceResults?.length;
  status.textContent = !voiceResults?.length ? "Field results pending" :
    voiceResults.every((row) => row.target_met) ? "Recorded audio met the accuracy target for both languages."
      : "Recorded audio results are below the target or need more samples.";
  output.replaceChildren();
  if (!voiceResults?.length) return;
  const table = element("table");
  const header = table.createTHead().insertRow();
  for (const label of ["Language", "Turns", "OTP", "Amount", "Method", "All three"]) {
    const cell = element("th", "", label);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  for (const result of voiceResults) {
    const row = body.insertRow();
    row.insertCell().textContent = result.language;
    row.insertCell().textContent = result.cases;
    for (const field of ["otp_accuracy_pct", "amount_accuracy_pct", "payment_accuracy_pct", "joint_accuracy_pct"]) {
      row.insertCell().textContent = `${result[field]}%`;
    }
  }
  output.append(table);
}

function renderQueue() {
  const entries = readQueue();
  const pending = entries.filter((item) => ["queued", "waiting"].includes(item.status));
  const synced = entries.filter((item) => item.status === "synced").length;
  const rejected = entries.filter((item) => item.status === "rejected").length;
  const list = byId("queue-list");
  byId("queue-status").textContent = entries.length
    ? `${pending.length} pending · ${synced} synced · ${rejected} need review` : "No offline approvals";
  byId("retry-queue").hidden = !pending.length;
  byId("retry-queue").disabled = demoOffline || !navigator.onLine || busy;
  byId("enterprise-export").hidden = !connected || !route.events.length;
  const enterprise = byId("enterprise-open");
  enterprise.hidden = !connected || !enterpriseUrl;
  if (enterpriseUrl) enterprise.href = enterpriseUrl;
  list.hidden = !entries.length;
  const labels = {queued: "Queued", waiting: "Waiting for location", synced: "Synced", rejected: "Needs review"};
  list.replaceChildren(...entries.map((entry) => {
    const row = element("li", "queue-row");
    const stop = route.stops.find((item) => item.id === entry.stop_id);
    const detail = element("div");
    detail.append(element("strong", "", stop.ref), element("p", "", entry.summary));
    if (entry.message) detail.append(element("small", "", entry.message));
    else if (entry.position.source === "device") detail.append(element("small", "", "Keep device GPS on to sync here."));
    row.append(detail, element("span", "tag", labels[entry.status]));
    return row;
  }));
}

function render() {
  renderRoute();
  renderContext();
  renderControls();
  renderTranscript();
  renderOps();
}

function switchView(ops) {
  byId("worker-panel").hidden = ops;
  byId("ops-panel").hidden = !ops;
  byId("worker-tab").setAttribute("aria-pressed", String(!ops));
  byId("ops-tab").setAttribute("aria-pressed", String(ops));
  byId("page-kicker").textContent = ops ? "DISPATCH" : "FIELD OPERATIONS";
  byId("page-title").textContent = ops ? "Supervisor console" : "Every stop, in reach.";
  byId("page-subtitle").textContent = ops ? "Review saved actions, offline approvals and voice timings." : "Arrive at a stop to load its context. Speak to act on it.";
  if (ops) renderOps();
  else renderMap();
}

function endLive() {
  if (!live) return;
  const previous = live;
  live = null;
  previous.socket?.close();
  previous.audio?.close();
  transcriptDraft.worker = transcriptDraft.agent = null;
  renderControls();
}

function recordVoiceLevel(session, rms) {
  if (!session.ready || !Number.isFinite(rms) || rms < .018) return;
  const now = performance.now();
  if (now - session.lastVoiceAt > 240) session.voiceStart = now;
  session.lastVoiceAt = now;
}

function renderAudioCondition() {
  const status = byId("filter-status");
  const street = (byId("audio-profile").value || "street") === "street";
  if (!street) status.textContent = "Uses the browser’s microphone processing.";
  else if (live?.audioCondition?.clipping) status.textContent = "Microphone signal is clipping. Move it slightly farther away.";
  else if (live?.audioCondition?.reduction_db >= 1) {
    status.textContent = `Street filter active · ${live.audioCondition.reduction_db.toFixed(1)} dB signal attenuation`;
  } else if (live?.ready) status.textContent = "Street filter active · processing microphone audio";
  else status.textContent = "Reduces engine rumble and steady background noise during Live audio.";
}

function clearVoiceSample() {
  sampleRequest += 1;
  const player = byId("voice-sample");
  player.pause();
  if (sampleUrl) URL.revokeObjectURL(sampleUrl);
  sampleUrl = null;
  player.removeAttribute("src");
  player.hidden = true;
  byId("sample-status").textContent = "";
}

async function playVoiceSample(profile) {
  if (live || !connected) return;
  clearVoiceSample();
  const request = sampleRequest;
  const status = byId("sample-status");
  const language = voiceLanguage(activeStop()) || "Hinglish";
  status.textContent = "Loading audio sample…";
  try {
    const response = await fetch(`/api/voice-sample/${language}?audio_profile=${profile}`);
    if (!response.ok) throw new Error("Sample unavailable");
    const audio = await response.blob();
    if (request !== sampleRequest || live) return;
    sampleUrl = URL.createObjectURL(audio);
    const player = byId("voice-sample");
    player.src = sampleUrl;
    player.hidden = false;
    status.textContent = profile === "street" ? "Filtered sample" : "Original sample";
    await player.play().catch(() => {});
  } catch {
    if (request === sampleRequest) status.textContent = "Could not load the audio sample.";
  }
}

async function startLive() {
  if (live) {
    endLive();
    return;
  }
  const stop = activeStop();
  if (!connected || !settings.available || !stop || stop.state !== "pending" || busy) return;
  clearVoiceSample();
  showNotice();
  window.speechSynthesis?.cancel();
  const session = {ready: false, phase: "connecting", lastVoiceAt: -Infinity, voiceStart: -Infinity,
    firstAudioEstimate: null, heardWorker: false};
  live = session;
  const audio = new LiveAudio({
    onLevel: (rms) => recordVoiceLevel(session, rms),
    onSilence: () => {
      if (live === session && session.ready) {
        session.phase = "listening";
        renderControls();
      }
    },
  });
  session.audio = audio;
  renderControls();
  try {
    await audio.open((pcm) => {
      if (session.ready && session.socket?.readyState === WebSocket.OPEN && session.socket.bufferedAmount < 32_000) {
        session.socket.send(pcm);
      }
    });
    if (live !== session) return;
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const options = new URLSearchParams({language: voiceLanguage(stop), audio_profile: byId("audio-profile").value || "street"});
    const socket = new WebSocket(`${scheme}//${location.host}/api/live/${stop.id}?${options}`);
    session.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event) => {
      if (live !== session) return;
      if (typeof event.data === "string") {
        handleLiveEvent(session, JSON.parse(event.data));
        return;
      }
      const delay = audio.play(event.data);
      if (session.firstAudioEstimate === null) {
        const elapsed = performance.now() - session.lastVoiceAt;
        session.firstAudioEstimate = elapsed + delay;
      }
      if (session.phase !== "speaking") {
        session.phase = "speaking";
        renderControls();
      }
    };
    socket.onclose = () => {
      if (live === session) {
        endLive();
        showNotice("Gemini Live session ended. You can reconnect at this stop.");
      }
    };
    socket.onerror = () => {
      if (live === session) {
        endLive();
        showNotice("Could not open the voice connection to the backend.");
      }
    };
  } catch (error) {
    if (live === session) {
      endLive();
      showNotice(error.message);
    }
  }
}

function handleLiveEvent(session, event) {
  if (event.type === "ready") {
    session.ready = true;
    session.phase = "listening";
    addMessage("system", `Connected to ${event.model}.`);
    renderControls();
  } else if (event.type === "error") {
    endLive();
    showNotice(event.message);
  } else if (event.type === "notice") {
    showNotice(event.message);
  } else if (event.type === "audio_condition") {
    session.audioCondition = event;
    renderAudioCondition();
  } else if (event.type === "tool") {
    if (!event.ok || event.committed) addMessage("system", event.message);
    api("/api/route").then((data) => {
      if (live === session) applyRoute(data.route);
    }).catch((error) => showNotice(error.message));
  } else if (event.type === "interrupted") {
    const stopped = session.audio.interrupt();
    const elapsed = performance.now() - session.voiceStart;
    if (stopped && Number.isFinite(elapsed) && elapsed <= 3000) interruptionSamples.push(Math.round(elapsed));
    transcriptDraft.agent = null;
    session.firstAudioEstimate = null;
    addMessage("system", "Playback interrupted.");
    renderOps();
  } else if (event.type === "turn_complete") {
    if (session.heardWorker && Number.isFinite(session.firstAudioEstimate) && session.firstAudioEstimate <= 15000) {
      lastLatency = Math.round(session.firstAudioEstimate);
      lastLatencyKind = "First audio estimate";
      firstAudioSamples.push(lastLatency);
      renderControls();
      renderOps();
    }
    session.firstAudioEstimate = null;
    session.heardWorker = false;
    session.lastVoiceAt = -Infinity;
    transcriptDraft.worker = transcriptDraft.agent = null;
  } else if (event.type === "transcript") {
    if (event.party === "worker") session.heardWorker = true;
    const part = transcriptDraft[event.party];
    if (part) {
      part.text = event.text.startsWith(part.text) ? event.text : part.text + event.text;
      renderTranscript();
    } else transcriptDraft[event.party] = addMessage(event.party, event.text);
    if (event.finished) transcriptDraft[event.party] = null;
  }
}

byId("reset").addEventListener("click", reset);
byId("demo-offline").addEventListener("click", toggleDemoOutage);
byId("leave").addEventListener("click", () => simulate("outside"));
byId("device-gps").addEventListener("click", toggleGPS);
byId("worker-tab").addEventListener("click", () => switchView(false));
byId("ops-tab").addEventListener("click", () => switchView(true));
byId("mic").addEventListener("click", startLive);
byId("voice-language").addEventListener("change", () => { clearVoiceSample(); renderContext(); renderControls(); });
byId("audio-profile").addEventListener("change", renderAudioCondition);
byId("sample-standard").addEventListener("click", () => playVoiceSample("standard"));
byId("sample-street").addEventListener("click", () => playVoiceSample("street"));
byId("approve-preview").addEventListener("click", approvePreview);
byId("queue-confirm").addEventListener("click", queueConfirmation);
byId("retry-queue").addEventListener("click", () => withBusy(refreshAndSync));
byId("audio-toggle").addEventListener("click", () => {
  rehearsalAudio = !rehearsalAudio;
  if (!rehearsalAudio) window.speechSynthesis?.cancel();
  renderControls();
});
byId("command-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId("command");
  const text = input.value;
  input.value = "";
  rehearse(text);
});
new ResizeObserver(renderMap).observe(byId("map"));
window.addEventListener("pagehide", () => { clearVoiceSample(); endLive(); stopGPS(); });
window.addEventListener("offline", enterOffline);
window.addEventListener("online", () => { if (!demoOffline) return withBusy(refreshAndSync); });
setInterval(() => {
  if (!navigator.onLine || demoOffline) {
    if (route?.position.source === "device") render();
    return;
  }
  if (!connected || route?.position.source === "device" ||
      readQueue().some((entry) => entry.status === "queued" || entry.status === "waiting")) {
    withBusy(refreshAndSync);
  }
}, 12000);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
if (!connected) {
  const cached = readStorage(routeCache, null);
  if (cached) applyRoute(cached, {newRun: true});
  if (demoOffline && !cached) {
    demoOffline = false;
    sessionStorage.removeItem(demoOutageKey);
    if (navigator.onLine) withBusy(refreshAndSync);
    else enterOffline();
  } else if (demoOffline) enterOffline();
  else showNotice("Offline. Connect to load or sync the route.");
} else {
  refreshAndSync().catch((error) => {
    const cached = readStorage(routeCache, null);
    if (!route && cached) applyRoute(cached, {newRun: true});
    showNotice(error.message);
  });
}
