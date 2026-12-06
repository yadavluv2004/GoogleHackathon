import { useEffect, useState } from 'react'
import { ArrowRightOutlined, CodeOutlined, DeploymentUnitOutlined, SearchOutlined } from '@ant-design/icons'
import { Button, Input, Tag } from 'antd'
import { Brand, ProjectFooter, source, SourceLink, team, ThemeButton } from './Branding'

const applications = [
  ['Parcel delivery', 'Logistics', 'Verify a handoff and capture cash at the assigned stop.', 'Fewer wrong-address updates and clearer proof of delivery.'],
  ['Field IT service', 'Services', 'Identify equipment at an office, attest replacement and log a test.', 'Better ticket detail with less end-of-shift data entry.'],
  ['Grocery retail', 'Commerce', 'Check shelf stock at a store and review a replenishment order.', 'Earlier restocking with a record of who confirmed the order.'],
  ['Utilities', 'Infrastructure', 'Open the assigned meter record and read back its value before saving.', 'Fewer readings filed against the wrong service point.'],
  ['Telecommunications', 'Infrastructure', 'Retrieve the assigned cabinet checklist and note a connector replacement.', 'More complete maintenance records for the next crew.'],
  ['Construction', 'Infrastructure', 'Record a materials delivery and shortage at the assigned site gate.', 'Earlier shortage reporting and fewer duplicate deliveries.'],
  ['Agriculture', 'Commerce', 'Log crate counts and receipt conditions at a collection centre.', 'Quicker reconciliation between growers and pickup crews.'],
  ['Dairy collection', 'Commerce', 'Read the assigned collection route and read back the volume received.', 'Fewer transcription errors during busy intake periods.'],
  ['Warehousing', 'Logistics', 'Confirm a pallet relocation against the destination bay.', 'Better inventory location accuracy and easier exception review.'],
  ['Public transit', 'Infrastructure', 'Use a depot-specific departure checklist and report a missing item.', 'Faster handovers with a traceable report for dispatch.'],
  ['Hospitality', 'Services', 'Open an assigned room turnaround and record missing supplies by voice.', 'Less time spent toggling between rooms and checklists.'],
  ['Facilities management', 'Services', 'Locate a building’s assigned equipment and report a routine inspection.', 'Consistent records for facilities managers and contractors.'],
  ['Commercial cleaning', 'Services', 'Confirm a floor-by-floor checklist and record a supply request.', 'Clear shift handovers and earlier visibility into shortages.'],
  ['Waste collection', 'Logistics', 'Log a skipped pickup or blocked access on the assigned route.', 'Fewer missed stops and better evidence for rerouting.'],
  ['Property management', 'Services', 'Link a maintenance observation to the correct property and unit.', 'Fewer misrouted work orders and clearer follow-up.'],
  ['Food distribution', 'Logistics', 'Verify crate counts and log a receiving exception at a kitchen.', 'Faster reconciliation between dispatch and receiving.'],
  ['Manufacturing', 'Infrastructure', 'Complete an assigned changeover checklist and record replacement parts.', 'Better line handovers and more reliable parts records.'],
  ['Events and venues', 'Services', 'Assign stage or booth checks by zone and confirm readiness by voice.', 'A clearer readiness picture for event operations.'],
] as const

const demoLinks: Record<string,string> = { 'Parcel delivery':'CP-01','Field IT service':'CP-02','Grocery retail':'CP-03' }
const groups = ['All industries', 'Logistics', 'Services', 'Commerce', 'Infrastructure'] as const
const stack = [
  ['React + Ant Design', 'Workspace, guide, map and confirmation UI. An AudioWorklet downsamples live microphone frames.'],
  ['Go on Cloud Run', 'Same-origin HTTP and WebSocket gateway, geofence policy and context-specific tools.'],
  ['Gemini 3.8 Live', 'Bidirectional voice with native audio in Vertex AI. The client clears queued playback when interrupted.'],
  ['Cloud Firestore', 'Workspace, QR pairing, geofence configuration, previews and idempotent receipts.'],
  ['Google Maps JavaScript API', 'Map, markers and zone overlays. Location policy runs in Go.'],
]

function Industries() {
  const [filter, setFilter] = useState<(typeof groups)[number]>('All industries')
  const [search, setSearch] = useState('')
  const shown = applications.filter(item =>
    (filter === 'All industries' || item[1] === filter) && item.join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  return <>
    <div className="project-intro"><p className="eyebrow"><span /> APPLICATION LIBRARY</p><h1>Where location-aware voice fits</h1>
      <p>Three workflows are available in the demo. These 18 examples show where the same location, voice and confirmation pattern could help frontline teams.</p></div>
    <div className="industry-toolbar">
      <div className="industry-filters" aria-label="Filter industries">{groups.map(group =>
        <Button key={group} type={filter === group ? 'primary' : 'default'} aria-pressed={filter === group} onClick={() => setFilter(group)}>{group}</Button>)}</div>
      <Input allowClear aria-label="Search industries" prefix={<SearchOutlined />} placeholder="Search industries" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    <p className="results-count" role="status">{shown.length} {shown.length === 1 ? 'application' : 'applications'}</p>
    <div className="industry-grid">{shown.map(([name, category, scenario, benefit]) =>
      <article className="project-card" key={name}><Tag>{category}</Tag><h2>{name}</h2><p>{scenario}</p><p className="benefit"><strong>Potential benefit</strong> {benefit}</p>{demoLinks[name] && <a className="try-scenario" href={'/field?scenario='+demoLinks[name]}>Try it <ArrowRightOutlined /></a>}</article>)}</div>
    {!shown.length && <p className="project-card">No matches. Try a different industry or keyword.</p>}
  </>
}

function Specs() {
  return <>
    <div className="project-intro specs-intro"><div><p className="eyebrow"><span /> PROJECT SPECIFICATIONS</p><h1>From a location to a confirmed action</h1>
      <p>Pahunch gives field teams a voice workspace that knows which job is in front of them. Go validates each action before it reaches Firestore.</p>
      <div className="spec-links"><Button href="/field" type="primary" icon={<ArrowRightOutlined />}>Open the demo</Button><SourceLink /></div></div>
      <div className="spec-illustration" aria-hidden="true"><DeploymentUnitOutlined /></div>
    </div>
    <nav className="spec-nav" aria-label="Specifications sections"><a href="#architecture">Architecture</a><a href="#innovation">Innovation</a><a href="#performance">Performance</a><a href="#documentation">Documentation</a></nav>
    <section className="project-section" id="architecture"><h2>System architecture</h2>
      <p>Desktop and phone share one workspace. The phone can own the microphone while the desktop directs the simulated location.</p>
      <figure className="google-architecture" aria-label="Google Cloud architecture and data flows">
        <div className="architecture-node"><strong>Browser &amp; paired phone</strong><span>React · AudioWorklet · Ant Design</span></div>
        <div className="architecture-edge">HTTPS · SSE · WebSocket ↓</div>
        <div className="architecture-node cloud-node"><strong>Google Cloud Run</strong><span>Go API · geofences · action validation</span></div>
        <div className="architecture-edge">Streaming audio, state and runtime credentials ↓</div>
        <div className="architecture-services">
          <div className="architecture-node"><strong>Vertex AI</strong><span>gemini-3.8-live · native audio and typed tools</span></div>
          <div className="architecture-node"><strong>Cloud Firestore</strong><span>Workspace stream · previews · receipts</span></div>
          <div className="architecture-node"><strong>Secret Manager</strong><span>Restricted browser Maps key</span></div>
        </div>
        <figcaption>The browser renders the map with Google Maps JavaScript API. Go evaluates geofences in-process. Cloud Build packages the app and Artifact Registry stores the Cloud Run image.</figcaption>
      </figure>
      <dl className="stack-list">{stack.map(([name, detail]) => <div key={name}><dt>{name}</dt><dd>{detail}</dd></div>)}</dl>
    </section>
    <section className="project-section" id="innovation"><h2>What makes it different</h2><div className="spec-feature-grid">
      <article className="project-card"><h3>Location selects the workflow</h3><p>The same question can bring up a delivery order, printer checklist or inventory record. An outer zone loads context and an inner zone gates write actions.</p></article>
      <article className="project-card"><h3>One shared workspace, two devices</h3><p>A short-lived QR invitation moves voice interaction to a phone while the presenter keeps the desktop map visible.</p></article>
      <article className="project-card"><h3>Voice proposes, the worker confirms</h3><p>Go checks the active context, current location, structured tool arguments and confirmation ID. Firestore commits the result and suppresses duplicate confirmations.</p></article>
    </div></section>
    <section className="project-section" id="performance"><h2>Performance design</h2>
      <div className="spec-feature-grid">
        <article className="project-card"><h3>One streaming voice path</h3><p>16 kHz microphone PCM travels over a WebSocket. Native 24 kHz audio is played as it arrives, without separate transcription and speech-synthesis services in the critical path.</p></article>
        <article className="project-card"><h3>Local geofence checks</h3><p>Go evaluates four geofences in process. Maps renders the UI and stays out of the decision loop. Cloud Run, Vertex AI and Firestore run in Mumbai for this demo.</p></article>
        <article className="project-card"><h3>Evidence for the demo</h3><p>Five parallel synthetic voice calls returned location-specific answers. The app shows an estimated time to first audio and a separate location round trip. Handset and street-noise latency remain unmeasured.</p></article>
      </div>
    </section>
    <section className="project-section" id="documentation"><h2>Documentation</h2>
      <div className="spec-feature-grid docs-overview">
        <article className="project-card"><h3>Run locally</h3><p>Use Go 1.26 and Node.js 24. The local demo starts with an in-memory workspace, a schematic map and typed rehearsal.</p>
          <pre><code>{'npm --prefix web ci\nnpm --prefix web run build\ngo run ./bolokaro'}</code></pre></article>
        <article className="project-card"><h3>Understand the API</h3><p><code>/api/state</code> returns the workspace. <code>/api/workspace/preview</code> stages an action. <code>/api/workspace/confirm</code> commits the reviewed change. <code>/api/live</code> streams voice.</p></article>
        <article className="project-card"><h3>Present the demo</h3><p>Choose a location, try a question, load a sample update and review its receipt. Open Admin to see the audit trail. Use Pair phone if you want voice on a second device.</p></article>
      </div>
      <div className="doc-links">
        {[
          ['Project README', 'Local setup, feature walkthrough and test commands', '#readme'],
          ['Architecture and performance', 'Components, data flows and measurement boundaries', '/blob/harshit/docs/ARCHITECTURE.md'],
          ['Demo and deployment guide', 'Scenario fixtures, judge login and Cloud Run configuration', '/blob/harshit/BOLOKARO.md'],
          ['Industry use cases', '18 examples with practical benefits', '/industries'],
        ].map(([title, detail, suffix]) => <a className="project-card" href={suffix.startsWith('/blob') ? 'https://github.com/yadavluv2004/GoogleHackathon' + suffix : suffix === '#readme' ? source + suffix : suffix} key={title}>
          <CodeOutlined /><div><strong>{title}</strong><p>{detail}</p></div><ArrowRightOutlined />
        </a>)}
      </div>
    </section>
  </>
}

export function ProjectPage({ page }: { page: 'specs' | 'industries' }) {
  useEffect(() => { document.title = (page === 'specs' ? 'Specs' : 'Industries') + ' · Pahunch' },[page])
  return <div className="project-page">
    <header className="app-header"><div className="header-inner">
      <a className="project-home app-identity" href="/field"><Brand /><small>{team}</small></a>
      <nav aria-label="Project navigation"><a href="/field">Field portal</a><a href="/admin">Admin portal</a><a href="/specs" aria-current={page === 'specs' ? 'page' : undefined}>Specs</a><a href="/industries" aria-current={page === 'industries' ? 'page' : undefined}>Industries</a></nav>
      <div className="header-actions"><SourceLink /><ThemeButton />
        {document.fullscreenEnabled && <Button onClick={() => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) }}>Full screen</Button>}
        <Button href="/field?pair=1">Pair phone</Button>
      </div>
    </div></header>
    <main className="project-content">{page === 'specs' ? <Specs /> : <Industries />}<ProjectFooter /></main>
  </div>
}
