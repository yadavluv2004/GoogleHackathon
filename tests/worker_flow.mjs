import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {createInterface} from "node:readline";
import vm from "node:vm";

const [python, exportPath] = process.argv.slice(2);
const child = spawn(python, ["tests/serve_asgi.py"], {stdio: ["pipe", "pipe", "inherit"]});
const replies = createInterface({input: child.stdout})[Symbol.asyncIterator]();

async function request(path, {method = "GET", body} = {}) {
  child.stdin.write(JSON.stringify({path, method, body: body && JSON.parse(body)}) + "\n");
  const reply = await replies.next();
  if (reply.done) throw new Error("ASGI test server exited early");
  const data = JSON.parse(reply.value);
  return {ok: data.status < 400, text: () => data.text, json: () => JSON.parse(data.text),
    blob: () => new Blob([Buffer.from(data.audio, "base64")], {type: "audio/wav"})};
}

class Element {
  constructor() {
    const classes = new Set();
    this.classList = {
      add: (key) => classes.add(key), remove: (key) => classes.delete(key),
      toggle: (key, active) => active ? classes.add(key) : classes.delete(key),
    };
    this.children = [];
    this.style = {};
    this.listeners = {};
  }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  async play() { this.playing = true; }
  pause() { this.playing = false; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  get firstElementChild() { return this.children[0]; }
  makeChild() { const child = new Element(); this.append(child); return child; }
  createTHead() { return this.makeChild(); }
  createTBody() { return this.makeChild(); }
  insertRow() { return this.makeChild(); }
  insertCell() { return this.makeChild(); }
  getBoundingClientRect() { return {width: 0, height: 0}; }
}

function storage() {
  const entries = new Map();
  return {
    setItem: (key, value) => entries.set(key, value),
    getItem: (key) => entries.get(key),
    removeItem: (key) => entries.delete(key),
  };
}

const html = readFileSync("pahunch/static/index.html", "utf8");
const localStorage = storage();
const sessionStorage = storage();
const readModule = (name) => readFileSync(`pahunch/static/${name}`, "utf8");

async function page() {
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  elements["progress-rail"].append(new Element());
  const events = {};
  const navigator = {onLine: true, serviceWorker: {register: async (path) => assert.equal(path, "/sw.js")}};
  const context = vm.createContext({
    localStorage, sessionStorage, navigator, AbortSignal, URL, performance, console,
    fetch: (...args) => navigator.onLine ? request(...args) : Promise.reject(new Error("offline")),
    document: {getElementById: (id) => elements[id], createElement: () => new Element(), createTextNode: (text) => text},
    window: {addEventListener: (name, listener) => { events[name] = listener; }},
    ResizeObserver: class { observe() {} },
    setInterval() {},
  });
  const source = readModule("app.js") + "\nexport {simulate, rehearse}; export function getRoute() { return route; }";
  const main = new vm.SourceTextModule(source, {context});
  await main.link((path) => new vm.SourceTextModule(readModule(path), {context}));
  await main.evaluate();
  const deadline = Date.now() + 5000;
  while (!main.namespace.getRoute() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(main.namespace.getRoute(), elements.notice.textContent || "The worker route did not finish loading");
  return {elements, events, navigator, ...main.namespace};
}

async function workerFlow() {
  let current = await page();
  const click = (id) => current.elements[id].listeners.click();
  await current.simulate("delivery");
  await current.rehearse("Send OTP");
  await current.rehearse("OTP 4821, cash and ₹640 paid");
  await current.rehearse("Nahi, cash nahi, UPI se diya");
  assert.match(current.elements.pending.textContent, /₹640 by UPI/);
  await click("demo-offline");
  assert.equal(current.elements["queue-confirm"].hidden, false);
  assert.equal(current.elements["approve-preview"].hidden, true);
  await click("queue-confirm");
  assert.equal(current.elements["queue-status"].textContent, "1 pending · 0 synced · 0 need review");
  assert.equal((await (await request("/api/route")).json()).route.metrics.actions, 1);
  assert.equal(JSON.parse(localStorage.getItem("pahunch-route")).mock_customer_otp, undefined);

  current = await page();
  assert.equal(current.elements["demo-offline"].textContent, "Restore connection");
  assert.match(current.elements["queue-status"].textContent, /^1 pending/);
  await click("demo-offline");
  assert.match(current.elements["queue-status"].textContent, /1 synced/);
  assert.equal(current.getRoute().metrics.actions, 4);
  assert.equal(current.elements["enterprise-open"].href, "https://example.com/pahunch-dummy");

  await current.simulate("kirana");
  await current.rehearse("Do carton biscuit kam aaye, agle hafte 5 peti tel");
  await click("leave");
  assert.equal(current.elements["approve-preview"].hidden, true);
  await current.simulate("kirana");
  assert.equal(current.getRoute().preview, null);
  await current.rehearse("Do carton biscuit kam aaye, agle hafte 5 peti tel");
  await click("approve-preview");
  assert.equal(current.getRoute().stops[1].result.adjusted_invoice, 17550);

  await current.simulate("samples");
  await current.rehearse("Identity verify aachu. Fasting-la irukkaar. Barcode 7781 to 7783");
  current.navigator.onLine = false;
  current.events.offline();
  await click("queue-confirm");
  current.navigator.onLine = true;
  await current.events.online();
  await click("ops-tab");
  assert.equal(current.elements["ops-panel"].hidden, false);
  assert.equal(current.elements["enterprise-export"].hidden, false);
  assert.equal(current.getRoute().metrics.completed, 3);
  assert.equal(current.getRoute().metrics.actions, 8);

  const exported = await (await request("/api/supervisor/export")).text();
  const rows = exported.trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((row) => row.channel === "offline").length, 4);
  assert.equal(rows.find((row) => row.action === "upi.reported").amount, 640);
  assert.equal(rows.find((row) => row.action === "lims.updated").sample_count, 3);
  assert.equal(rows.some((row) => "otp" in row || "lat" in row || "barcodes" in row), false);
  if (exportPath) {
    mkdirSync(dirname(exportPath), {recursive: true});
    writeFileSync(exportPath, exported);
  }
  console.log("Client + ASGI: all three stops, location lock, outage and reload, replay, approval fallback and Enterprise export passed.");
}

async function voiceSampleFlow() {
  const current = await page();
  current.elements["voice-language"].value = "Tanglish";
  current.elements["voice-language"].listeners.change();
  assert.match(current.elements["sample-label"].textContent, /Tanglish/);
  await current.elements["sample-standard"].listeners.click();
  assert.equal(current.elements["sample-status"].textContent, "Original sample");
  assert.equal(current.elements["voice-sample"].playing, true);
  const firstUrl = current.elements["voice-sample"].src;
  await current.elements["sample-street"].listeners.click();
  assert.equal(current.elements["sample-status"].textContent, "Filtered sample");
  assert.notEqual(current.elements["voice-sample"].src, firstUrl);
  current.events.pagehide();
  assert.equal(current.elements["voice-sample"].playing, false);
  console.log("Voice comparison: language selection and original/filtered playback passed.");
}

async function shellCache() {
  const handlers = {};
  const cached = new Map();
  const context = {
    URL, Response,
    self: {
      location: {origin: "http://localhost:8000"},
      addEventListener: (name, handler) => { handlers[name] = handler; },
      skipWaiting: () => Promise.resolve(),
    },
    caches: {
      open: async () => ({ addAll: async (paths) => { for (const path of paths) cached.set(path, await request(path)); } }),
      match: async (path) => cached.get(path),
    },
    fetch: () => Promise.reject(new Error("offline")),
  };
  vm.runInNewContext(readModule("sw.js"), context);
  let result;
  handlers.install({waitUntil: (promise) => { result = promise; }});
  await result;
  for (const path of ["/", "/static/app.js", "/static/audio.js", "/static/capture.js", "/static/map.js", "/static/style.css"]) {
    result = null;
    handlers.fetch({request: {method: "GET", url: `http://localhost:8000${path}`}, respondWith: (response) => { result = response; }});
    assert.equal((await result).ok, true, path);
  }
  for (const [method, path] of [["GET", "/api/route"], ["POST", "/api/queue/replay"], ["GET", "/api/supervisor/export"]]) {
    handlers.fetch({request: {method, url: `http://localhost:8000${path}`}, respondWith: () => assert.fail("API request was intercepted")});
  }
  console.log("Service worker: offline shell loads all assets and leaves API requests on the network.");
}

async function audioFlow() {
  for (const sampleRate of [44100, 48000]) {
    let Recorder;
    const posted = [];
    vm.runInNewContext(readModule("capture.js"), {
      sampleRate,
      AudioWorkletProcessor: class { port = {postMessage: (frame) => posted.push(frame)}; },
      registerProcessor: (name, processor) => { assert.equal(name, "pcm-recorder"); Recorder = processor; },
    });
    const recorder = new Recorder();
    for (const amplitude of [.5, -.5]) {
      const input = new Float32Array(sampleRate * .02).fill(amplitude);
      for (let offset = 0; offset < input.length; offset += 128) {
        assert.equal(recorder.process([[input.subarray(offset, offset + 128)]]), true);
      }
    }
    assert.equal(posted.length, 2);
    for (const [index, frame] of posted.entries()) {
      assert.equal(frame.pcm.byteLength, 640);
      assert.equal(frame.rms, .5);
      assert.ok(new Int16Array(frame.pcm).every((sample) => sample === (index ? -16384 : 16384)));
    }
  }

  const sources = [];
  let trackStopped = false;
  let silences = 0;
  class AudioContext {
    currentTime = 1;
    state = "running";
    destination = {};
    audioWorklet = {addModule: async (path) => { assert.equal(path, "/static/capture.js"); }};
    async resume() {}
    async close() { this.state = "closed"; }
    createMediaStreamSource() { return {connect() {}, disconnect() {}}; }
    createBuffer(channels, length, rate) {
      assert.equal(channels, 1);
      assert.equal(rate, 24000);
      const data = new Float32Array(length);
      return {duration: length / rate, getChannelData: () => data};
    }
    createBufferSource() {
      const source = {connect() {}, disconnect() {}, start(time) { this.startedAt = time; }, stop() { this.stopped = true; }};
      sources.push(source);
      return source;
    }
  }
  const stream = {getTracks: () => [{stop: () => { trackStopped = true; }}]};
  const context = vm.createContext({AudioContext, window: {AudioContext},
    navigator: {mediaDevices: {getUserMedia: async () => stream}},
    AudioWorkletNode: class { port = {}; connect() {} disconnect() {} },
  });
  const module = new vm.SourceTextModule(readModule("audio.js"), {context});
  await module.link(() => assert.fail("Unexpected audio module import"));
  await module.evaluate();
  const pcm = new Int16Array(480).fill(16384).buffer;
  const audio = new module.namespace.LiveAudio({onLevel: (value) => assert.equal(value, .5),
    onSilence: () => { silences += 1; }});
  await audio.open((frame) => assert.equal(frame, pcm));
  audio.capture.port.onmessage({data: {pcm, rms: .5}});
  audio.play(pcm);
  audio.play(pcm);
  assert.ok(Math.abs(sources[1].startedAt - sources[0].startedAt - .02) < .0001);
  assert.equal(sources[0].buffer.getChannelData()[0], .5);
  assert.equal(audio.interrupt(), true);
  assert.ok(sources.every((source) => source.stopped));
  assert.equal(silences, 1);
  audio.close();
  assert.equal(trackStopped, true);
  assert.equal(audio.context.state, "closed");
  console.log("Audio client: 44.1/48 kHz input framing, 24 kHz playback, interruption and microphone release passed.");
}

try {
  assert.equal((await request("/")).ok, true, "ASGI worker shell is ready");
  await workerFlow();
  await voiceSampleFlow();
  await shellCache();
  await audioFlow();
} finally {
  child.stdin.end();
}
