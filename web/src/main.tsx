import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Alert, App as AntApp, Button, Checkbox, ConfigProvider, Input, InputNumber, Modal, QRCode, Select, Tag } from 'antd'
import {
  AimOutlined, AudioMutedOutlined, AudioOutlined, ArrowRightOutlined, CheckCircleOutlined,
  CompassOutlined, EnvironmentOutlined, FileDoneOutlined, PhoneOutlined, QrcodeOutlined,
  SettingOutlined, ShopOutlined, SoundOutlined, ToolOutlined, TruckOutlined,
} from '@ant-design/icons'
import { center, colors, request, type Action, type Config, type Point, type Position, type State, type Zone } from './api'
import { guide } from './guide'
import { LocationMap } from './Map'
import { LiveCall } from './voice'
import './style.css'

const sceneIcons = [TruckOutlined, ToolOutlined, ShopOutlined, CompassOutlined]
const question = 'Yahan mujhe kya karna hai?'
const initialPortal = () => location.pathname === '/admin' ? 'admin' : 'field'
const indiaDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(date)
const formatTime = (date: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(date))

function Brand() {
  return <span className="brand"><span className="brand-mark"><SoundOutlined /></span><span>Bolo<span>Karo</span></span></span>
}

function Entry({ submit, busy, error, pair }: {
  submit: (data: { username: string; password: string }, guided: boolean) => void
  busy: boolean; error: string; pair: boolean
}) {
  const [username, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [guided, setGuided] = useState(true)
  function login(event: FormEvent) {
    event.preventDefault()
    submit({ username, password }, guided)
  }
  return <main className="welcome">
    <header className="welcome-header"><Brand /><span className="welcome-header-label">FIELD OPERATIONS</span></header>
    <section className="welcome-grid">
      <div className="welcome-story">
        <div className="eyebrow"><span /> LIVE FIELD WORKSPACE</div>
        <h1>Every stop.<br /><em>A different job.</em></h1>
        <p>Move to a location in Connaught Place, ask what needs to be done, and complete the job with your voice.</p>
        <div className="welcome-scenes">{['Delivery', 'Printer service', 'Replenishment'].map((label, index) => {
          const Icon = sceneIcons[index]
          return <span key={label}><Icon /> {label}</span>
        })}</div>
      </div>
      <section className="entry-card">
        <span className="entry-icon"><CompassOutlined /></span>
        <h2>{pair ? 'Joining your workspace' : 'Open the demo'}</h2>
        <p>{pair ? 'Your phone joins the desktop workspace for the same jobs and voice context.' : 'Start at the dispatch hub with your own set of demo jobs.'}</p>
        {error && <Alert type="error" title={error} showIcon />}
        {pair ? <Button href="/">Back to sign-in</Button> : <form onSubmit={login}>
          <label>Username<Input required autoComplete="username" value={username} onChange={e => setUser(e.target.value)} /></label>
          <label>Password<Input.Password required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
          <Button type="link" className="fill-login" onClick={() => { setUser('judge'); setPassword('BoloKaroDemo2026!') }}>Use demo login</Button>
          <Checkbox checked={guided} onChange={e => setGuided(e.target.checked)}>Show the demo guide</Checkbox>
          <Button type="primary" htmlType="submit" icon={<ArrowRightOutlined />} iconPlacement="end" block loading={busy}>Enter workspace</Button>
        </form>}
        <div className="entry-foot">Synthetic demo data · Gemini Live · Google Cloud</div>
      </section>
    </section>
  </main>
}

function ActionFields({ state, send }: { state: State; send: (action: Action) => void }) {
  const [otp, setOtp] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [asset, setAsset] = useState(false)
  const [toner, setToner] = useState(false)
  const [testPrint, setTestPrint] = useState(false)
  const [quantity, setQuantity] = useState<number | null>(null)
  const [date, setDate] = useState(indiaDate(new Date(Date.now() + 86400000)))
  return <form className="action-form" onSubmit={event => {
    event.preventDefault()
    send(state.zone === 'CP-01' ? { otp, amount: Math.round((amount || 0) * 100) } : state.zone === 'CP-02'
      ? { asset, toner, testPrint } : { quantity: quantity || 0, date })
  }}>
    {state.zone === 'CP-01' && <>
      <label>Delivery OTP <Input value={otp} maxLength={4} inputMode="numeric" placeholder="4 digits" onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} /></label>
      <label>Cash received (₹) <InputNumber controls={false} min={0} value={amount} onChange={setAmount} placeholder="450" /></label>
      <small>Demo recipient code is 0162.</small>
    </>}
    {state.zone === 'CP-02' && <div className="checks">
      <Checkbox checked={asset} onChange={e => setAsset(e.target.checked)}>Confirmed asset PRN-07</Checkbox>
      <Checkbox checked={toner} onChange={e => setToner(e.target.checked)}>Replaced one black toner</Checkbox>
      <Checkbox checked={testPrint} onChange={e => setTestPrint(e.target.checked)}>Test print passed</Checkbox>
    </div>}
    {state.zone === 'CP-03' && <>
      <label>Sugar (kg) <InputNumber min={5} max={100} step={5} value={quantity} onChange={setQuantity} placeholder="30" /></label>
      <label>Delivery date <input type="date" required value={date} onChange={e => setDate(e.target.value)} /></label>
    </>}
    <Button htmlType="submit" disabled={!state.eligible} icon={<FileDoneOutlined />}>Prepare preview</Button>
  </form>
}

function App() {
  const { modal } = AntApp.useApp()
  const [state, setState] = useState<State>()
  const [config, setConfig] = useState<Config>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [isPair, setIsPair] = useState(location.pathname === '/pair')
  const [portal, setPortal] = useState(initialPortal)
  const [qr, setQR] = useState('')
  const [callStatus, setCallStatus] = useState<'connecting' | 'ready' | 'idle' | 'switching'>('idle')
  const [voice, setVoice] = useState('Kore')
  const [muted, setMuted] = useState(false)
  const [caption, setCaption] = useState('')
  const [latency, setLatency] = useState<number | null>(null)
  const [rehearsal, setRehearsal] = useState('')
  const [guideStep, setGuideStep] = useState(0)
  const [guideOpen, setGuideOpen] = useState(false)
  const [mobileTab, setMobileTab] = useState('Talk')
  const [draft, setDraft] = useState<Zone>()
  const [isGPS, setIsGPS] = useState(false)
  const [note, setNote] = useState('')
  const [noteStatus, setNoteStatus] = useState('')
  const [contextMs, setContextMs] = useState<number | null>(null)
  const engine = useRef<LiveCall | null>(null)
  const latestState = useRef<State | undefined>(undefined)
  const latestRequest = useRef(0)
  const lastApplied = useRef(0)
  const moving = useRef(false)
  const actionPending = useRef(false)
  const simulated = useRef<Point | null>(null)
  const gpsFix = useRef<Position | null>(null)
  const noteSync = useRef(false)
  const pairUsed = useRef(false)

  const apply = useCallback((item: State, requestID: number) => {
    if (requestID < lastApplied.current) return
    lastApplied.current = requestID
    latestState.current = item
    setState(item)
  }, [])

  const refresh = useCallback(async () => {
    const id = ++latestRequest.current
    const item = await request<State>('/api/state')
    if (!moving.current) apply(item, id)
  }, [apply])

  const change = useCallback(async (operation: string, body: object = {}) => {
    const id = ++latestRequest.current
    const item = await request<State>('/api/workspace/' + operation, body)
    apply(item, id)
    return item
  }, [apply])

  const move = useCallback(async (position: Position) => {
    if (moving.current) return
    moving.current = true
    const started = performance.now()
    const epoch = latestState.current?.epoch
    try {
      const item = await change('location', { position })
      if (item.epoch !== epoch) {
        setContextMs(Math.round(performance.now() - started))
        setRehearsal('')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally { moving.current = false }
  }, [change])

  const pick = (point: Point) => {
    if (!state || state.locationOwner !== state.device) {
      setError('The other device controls location.')
      return
    }
    setError('')
    setIsGPS(false)
    gpsFix.current = null
    simulated.current = point
    void move({ ...point, source: 'simulated', accuracy: 5, time: Date.now() })
  }

  const syncNotes = useCallback(async () => {
    if (noteSync.current || !navigator.onLine || !latestState.current) return
    const noteKey = 'bolokaro-notes-' + latestState.current?.key
    const pending = JSON.parse(localStorage.getItem(noteKey) || '[]') as { id: string; text: string }[]
    if (!pending.length) return
    noteSync.current = true
    try {
      for (const item of pending) {
        await change('note', item)
        const remaining = JSON.parse(localStorage.getItem(noteKey) || '[]') as typeof pending
        localStorage.setItem(noteKey, JSON.stringify(remaining.filter(value => value.id !== item.id)))
      }
      setNoteStatus('Field note synced.')
    } catch { setNoteStatus('Note queued on this device. It will sync when the workspace is reachable.') }
    finally { noteSync.current = false }
  }, [change])

  useEffect(() => {
    engine.current = new LiveCall({ status: setCallStatus, caption: setCaption, latency: setLatency, error: setError })
    void request<Config>('/api/config').then(setConfig).catch(() => setError('The server configuration could not be loaded.'))
    const handleBack = () => setPortal(initialPortal())
    window.addEventListener('popstate', handleBack)
    const code = new URLSearchParams(location.hash.slice(1)).get('code')
    if (location.pathname === '/pair' && code && !pairUsed.current) {
      pairUsed.current = true
      void request<State>('/api/pair', { code }).then(item => {
        apply(item, ++latestRequest.current)
        history.replaceState(null, '', '/field')
        setIsPair(false)
        setPortal('field')
      }).catch(err => setError(err.message)).finally(() => setBusy(false))
    } else void refresh().catch(() => {}).finally(() => setBusy(false))
    return () => {
      engine.current?.stop(false)
      window.removeEventListener('popstate', handleBack)
    }
  }, [apply, refresh])

  const device = state?.device
  const owner = state?.locationOwner
  useEffect(() => {
    if (!device) return
    const timer = window.setInterval(() => { void refresh().catch(() => {}) }, 1800)
    void syncNotes()
    window.addEventListener('online', syncNotes)
    return () => { clearInterval(timer); window.removeEventListener('online', syncNotes) }
  }, [device, refresh, syncNotes])

  useEffect(() => {
    if (!device || owner !== device) return
    const timer = window.setInterval(() => {
      const current = latestState.current
      if (!current) return
      if (isGPS) {
        const fix = gpsFix.current
        if (fix) void move(fix)
      } else if (simulated.current || current.position.source === 'simulated') {
        void move({ ...(simulated.current || current.position), source: 'simulated', accuracy: 5, time: Date.now() })
      }
      void syncNotes()
    }, 2700)
    return () => clearInterval(timer)
  }, [device, owner, isGPS, move, syncNotes])

  useEffect(() => {
    if (!isGPS || !device || owner !== device) return
    if (!navigator.geolocation) { setError('GPS is unavailable in this browser.'); return }
    const watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
      gpsFix.current = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, time: timestamp, source: 'gps' }
      void move(gpsFix.current)
    }, err => setError(err.message), { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 })
    return () => navigator.geolocation.clearWatch(watch)
  }, [isGPS, device, owner, move])

  const login = async (data: { username: string; password: string }, guided: boolean) => {
    setBusy(true)
    setError('')
    try {
      apply(await request<State>('/api/login', data), ++latestRequest.current)
      setGuideOpen(guided)
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  async function perform(operation: string, body: object = {}) {
    if (actionPending.current) return
    actionPending.current = true
    setError('')
    try { await change(operation, body) }
    catch (err) { setError((err as Error).message) }
    finally { actionPending.current = false }
  }

  if (!state) return <Entry submit={login} busy={busy} error={error} pair={isPair} />

  const zone = state.zones.find(item => item.id === state.zone)
  const receipt = state.receipts.find(item => item.zone === state.zone)
  const protectedZone = Boolean(zone?.actionRadius)
  const canMove = state.locationOwner === state.device
  const called = callStatus !== 'idle'
  const voiceBlocked = Boolean(state.voiceOwner && state.voiceOwner !== state.device)
  const selectedVoiceLabel = callStatus === 'ready' ? 'Voice ready' : callStatus === 'switching' ? 'Loading voice context' : callStatus === 'connecting' ? 'Connecting microphone' : config?.live ? 'Gemini Live available' : 'Rehearsal mode'
  const changePortal = (value: 'field' | 'admin') => {
    setPortal(value)
    history.pushState(null, '', '/' + value)
  }
  const pairPhone = async () => {
    setError('')
    try {
      const { code } = await request<{ code: string }>('/api/workspace/pair-code', {})
      setQR(location.origin + '/pair#code=' + code)
    } catch (err) { setError((err as Error).message) }
  }

  const toggleCall = () => {
    setError('')
    if (called) { engine.current?.stop(); setMuted(false); return }
    setMuted(false)
    setCaption('')
    setRehearsal('')
    void engine.current?.start(voice, state.epoch)
  }

  const saveNote = (event: FormEvent) => {
    event.preventDefault()
    if (!note.trim()) return
    const noteKey = 'bolokaro-notes-' + latestState.current?.key
    const pending = JSON.parse(localStorage.getItem(noteKey) || '[]') as { id: string; text: string }[]
    pending.push({ id: crypto.randomUUID(), text: note.trim() })
    localStorage.setItem(noteKey, JSON.stringify(pending))
    setNote('')
    setNoteStatus('Field note queued on this device.')
    void syncNotes()
  }

  const mapPanel = <section className="panel map-panel">
    <div className="panel-heading">
      <div><div className="section-label"><EnvironmentOutlined /> {portal === 'admin' ? 'ZONE EDITOR' : 'LOCATION'}</div><h2>Connaught Place</h2></div>
      {portal === 'field' && <Button disabled={!canMove} icon={<AimOutlined />} onClick={() => {
        setError(''); setIsGPS(true); simulated.current = null
      }}>Use GPS</Button>}
    </div>
    <div className="map-frame"><LocationMap mapsKey={config?.mapsKey || ''} state={state} editing={draft}
      pick={portal === 'admin' ? point => { if (draft) setDraft({ ...draft, ...point }) } : pick} /></div>
    {portal === 'field' && <>
      <div className="map-meta"><span><i /> {state.position.source === 'gps' ? 'Device GPS' : 'Simulated location'} · {state.position.lat.toFixed(5)}, {state.position.lng.toFixed(5)}</span>
        <button disabled={!canMove} className="text-control" onClick={() => pick(center)}>Outside zones</button></div>
      <div className="scenario-list">{state.zones.map((item, index) => {
        const Icon = sceneIcons[index]
        return <button key={item.id} className={item.id === state.zone ? 'scenario active' : 'scenario'} disabled={!canMove} onClick={() => pick(item)}>
          <span className="scenario-icon" style={{ color: colors[index] }}><Icon /></span>
          <span><strong>{item.kind}</strong><small>{item.id} · {item.name}</small></span><ArrowRightOutlined />
        </button>
      })}</div>
    </>}
  </section>

  const guidePanel = <section className="panel guide-panel">
    <button className="guide-heading" onClick={() => setGuideOpen(!guideOpen)} aria-expanded={guideOpen}><CompassOutlined /> Demo guide <span>{guideOpen ? '−' : '+'}</span></button>
    {guideOpen && <div className="guide-body">
      <div className="guide-steps"><span>Step {guideStep + 1} of {guide.length}</span><progress value={guideStep + 1} max={guide.length}> {guideStep + 1}</progress></div>
      <h3>{guide[guideStep][0]}</h3><p>{guide[guideStep][1]}</p>
      <div className="guide-buttons"><Button size="small" disabled={!guideStep} onClick={() => setGuideStep(guideStep - 1)}>Back</Button>
        <Button size="small" type="primary" onClick={() => {
          if (guideStep === guide.length - 1) setGuideOpen(false)
          else setGuideStep(guideStep + 1)
        }}>{guideStep === guide.length - 1 ? 'Done' : 'Next'}</Button></div>
    </div>}
  </section>

  const ledger = <section className="panel ledger">
    <div className="section-label"><FileDoneOutlined /> ACTION LEDGER</div><h2>Receipts</h2>
    {!state.receipts.length && <p className="quiet">Confirmed job actions will appear here.</p>}
    {state.receipts.map(item => <article className="ledger-row" key={item.id}><CheckCircleOutlined /><div><strong>{item.summary}</strong>
      <small>{item.zone} · {item.source} · {formatTime(item.at)} IST · {item.id.slice(0, 10)}</small></div></article>)}
  </section>

  return <>
    <header className="app-header">
      <div className="header-inner"><Brand />
        <nav aria-label="Portals">
          <button className={portal === 'field' ? 'selected' : ''} onClick={() => changePortal('field')}><CompassOutlined /> Field portal</button>
          {device === 'desktop' && <button className={portal === 'admin' ? 'selected' : ''} onClick={() => changePortal('admin')}><SettingOutlined /> Admin portal</button>}
        </nav>
        {device === 'desktop' ? <Button icon={<QrcodeOutlined />} onClick={pairPhone}>{state.paired ? 'Phone paired' : 'Pair phone'}</Button> : <Tag color="cyan">Paired phone</Tag>}
      </div>
    </header>
    <main className="workspace">
      <div className="page-heading">
        <div><div className="eyebrow"><span /> NEW DELHI · DEMO WORKSPACE</div><h1>{portal === 'admin' && device === 'desktop' ? 'Dispatch controls' : 'Field workspace'}</h1>
          <p>{portal === 'admin' && device === 'desktop' ? 'Set job geofences and review confirmed field activity.' : 'Move to a stop, ask what’s next, and confirm the action.'}</p></div>
        <span className="synthetic"><span /> Synthetic data</span>
      </div>
      {error && <Alert className="error" type="error" title={error} showIcon closable={{ onClose: () => setError('') }} />}
      {portal === 'admin' && device === 'desktop' ? <div className="admin-grid">
        <div>{mapPanel}{ledger}</div>
        <div>
          <section className="panel form-panel">
            <div className="section-label"><SettingOutlined /> CONFIGURATION</div><h2>Publish a geofence</h2>
            <label>Assigned job<Select value={draft?.id} placeholder="Select a zone" options={state.zones.map(item => ({ value: item.id, label: item.id + ' · ' + item.name }))}
              onChange={id => setDraft(state.zones.find(item => item.id === id))} /></label>
            {draft && <form onSubmit={event => { event.preventDefault(); void perform('publish', { zone: draft }) }}>
              <p className="quiet">Click the map to move the center or enter coordinates below.</p>
              <label>Zone name<Input required value={draft.name} maxLength={80} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
              <div className="form-grid">
                <label>Latitude<InputNumber value={draft.lat} step={.0001} onChange={value => value !== null && setDraft({ ...draft, lat: value })} /></label>
                <label>Longitude<InputNumber value={draft.lng} step={.0001} onChange={value => value !== null && setDraft({ ...draft, lng: value })} /></label>
                <label>Context radius (m)<InputNumber value={draft.radius} min={25} max={500} onChange={value => value !== null && setDraft({ ...draft, radius: value })} /></label>
                <label>Action radius (m)<InputNumber disabled={draft.id === 'CP-04'} value={draft.actionRadius} min={0} max={draft.radius} onChange={value => value !== null && setDraft({ ...draft, actionRadius: value })} /></label>
              </div>
              <Button type="primary" htmlType="submit">Publish zone</Button>
            </form>}
          </section>
          <section className="panel form-panel">
            <h2>Device controls</h2>
            <label>Location authority<Select value={state.locationOwner} onChange={owner => {
              simulated.current = null
              void perform('location-owner', { owner })
            }} options={[{ value: 'desktop', label: 'Main workspace' }, { value: 'phone', label: 'Paired phone', disabled: !state.paired }]} /></label>
            {state.paired && <Button onClick={() => void perform('unpair')}>Disconnect phone</Button>}
            <Button danger onClick={() => modal.confirm({ title: 'Reset this demo workspace?', content: 'This deletes the current synthetic receipts, notes and zone edits.', onOk: async () => {
              simulated.current = null; gpsFix.current = null; setIsGPS(false); setDraft(undefined); await perform('reset')
            } })}>Reset demo workspace</Button>
          </section>
          <section className="panel form-panel"><h2>Workspace activity</h2>
            {[...state.audit].reverse().map((item, index) => <div className="activity" key={index}><strong>{item.text}</strong><small>{formatTime(item.at)} IST</small></div>)}
            {state.notes.map((item, index) => <div className="activity" key={'note' + index}><strong>{item.text.split(' · ').slice(1).join(' · ')}</strong><small>Field note · {formatTime(item.at)} IST</small></div>)}
          </section>
        </div>
      </div> : <>
        <nav className="mobile-tabs" aria-label="Field sections">{['Talk', 'Map', 'Context', 'Guide'].map(tab =>
          <button key={tab} className={mobileTab === tab ? 'selected' : ''} onClick={() => { setMobileTab(tab); if (tab === 'Guide') setGuideOpen(true) }}>{tab}</button>)}</nav>
        <div className="field-grid">
          <div className={'map-column mobile-' + mobileTab.toLowerCase()}>{mapPanel}<div className="desktop-guide">{guidePanel}</div></div>
          <div className={'talk-column mobile-' + mobileTab.toLowerCase()}>
            <section className="panel voice-panel">
              <div className="panel-heading"><div><div className="section-label"><AudioOutlined /> VOICE AGENT</div><h2>Talk to BoloKaro</h2></div><Tag color={callStatus === 'ready' ? 'green' : 'default'}>{selectedVoiceLabel}</Tag></div>
              <div className="voice-stage">
                <div className="waves" aria-hidden="true">{[10, 20, 29, 42, 30, 48, 60, 76, 51, 34, 49, 28, 16].map((height, i) => <i key={i} style={{ height, opacity: .35 + (6 - Math.abs(6 - i)) * .10 }} />)}</div>
                <span>{zone ? zone.kind : 'No active job'}</span>
                <Button type="primary" size="large" icon={called ? <PhoneOutlined /> : <AudioOutlined />}
                  disabled={(!config?.live || voiceBlocked) && !called} onClick={toggleCall}>{called ? 'End call' : 'Start call'}</Button>
                {voiceBlocked && <small>Call active on the other device</small>}
              </div>
              <div className="voice-toolbar">
                <Select size="small" aria-label="Voice" value={voice} options={['Kore', 'Puck', 'Charon'].map(value => ({ value, label: value }))} onChange={value => {
                  setVoice(value); if (callStatus === 'ready') engine.current?.connect(value, state.epoch)
                }} />
                <Button size="small" disabled={callStatus !== 'ready'} icon={muted ? <AudioMutedOutlined /> : <AudioOutlined />} onClick={() => {
                  engine.current?.mute(!muted); setMuted(!muted)
                }}>{muted ? 'Unmute' : 'Mute'}</Button>
                <span>Hindi · Tamil · English</span>
              </div>
              <Button block onClick={() => callStatus === 'ready' ? engine.current?.ask(question) : setRehearsal(state.briefing)} icon={<SoundOutlined />}>{question}</Button>
              {(caption || rehearsal) && <div className="caption" aria-live="polite"><strong>{caption ? 'Gemini caption' : 'Rehearsal response'}</strong><p>{caption || rehearsal}</p></div>}
              <div className="metrics"><span>First audio <b>{latency === null ? '—' : latency + ' ms est.'}</b></span><span>Location round trip <b>{contextMs === null ? '—' : contextMs + ' ms'}</b></span></div>
            </section>
            {state.preview && <section className="panel preview-panel"><div className="section-label">REVIEW ACTION</div><h2>Confirm this update</h2>
              <p>{state.preview.summary}</p><div className="form-grid">
                <Button onClick={() => void perform('discard', { id: state.preview?.id })}>Discard</Button>
                <Button type="primary" onClick={() => void perform('confirm', { id: state.preview?.id })}>Confirm and save</Button>
              </div></section>}
            {protectedZone && !receipt && !state.preview && <section className="panel form-panel">
              <div className="section-label"><FileDoneOutlined /> JOB ACTION</div><h2>Prepare an update</h2>
              {!state.eligible && <p className="quiet">Stay within the action area until location is verified.</p>}
              <ActionFields key={state.epoch} state={state} send={action => void perform('preview', { epoch: state.epoch, action })} />
            </section>}
          </div>
          <div className={'context-column mobile-' + mobileTab.toLowerCase()}>
            <section className="panel context-panel">
              <div className="section-label"><EnvironmentOutlined /> ACTIVE CONTEXT</div>
              <h2>{zone?.kind || 'Outside all zones'}</h2>
              {zone && <p className="context-name">{zone.id} · {zone.name}</p>}
              <Tag color={state.eligible ? 'green' : protectedZone ? 'gold' : 'default'}>{state.eligible ? 'Location verified' : protectedZone ? 'Waiting for location' : 'Read only'}</Tag>
              <p className="context-brief">{state.briefing}</p>
              {receipt && <div className="receipt"><CheckCircleOutlined /><strong>Receipt saved</strong><small>{receipt.id.slice(0, 10)} · {formatTime(receipt.at)} IST</small></div>}
            </section>
            <section className="panel form-panel">
              <h2>Field note</h2>
              <form className="note-form" onSubmit={saveNote}>
                <Input.TextArea aria-label="Field note" rows={2} maxLength={500} value={note} onChange={e => setNote(e.target.value)} placeholder="Record an observation…" />
                <Button htmlType="submit" disabled={!note.trim()}>Save note</Button>
              </form>
              {noteStatus && <p className="quiet" role="status">{noteStatus}</p>}
            </section>
          </div>
          <div className="mobile-guide" data-active={mobileTab === 'Guide'}>{guidePanel}</div>
        </div>
      </>}
      <footer><span>BoloKaro</span><span>Connaught Place, New Delhi · Hackathon prototype</span>
        <a href="https://github.com/yadavluv2004/GoogleHackathon/tree/harshit">Source code <ArrowRightOutlined /></a></footer>
    </main>
    <Modal open={Boolean(qr)} title="Talk from your phone" onCancel={() => setQR('')} footer={null}>
      <div className="pair-modal"><QRCode value={qr || 'https://localhost'} size={192} /><p>Scan with your phone camera. This link works once and expires in three minutes.</p>
        <Input readOnly value={qr} aria-label="Phone pairing link" onFocus={e => e.target.select()} />
        <Button onClick={() => void navigator.clipboard.writeText(qr).catch(() => setError('Select and copy the pairing link above.'))}>Copy link</Button>
      </div>
    </Modal>
  </>
}

createRoot(document.getElementById('root')!).render(<ConfigProvider theme={{ token: {
  colorPrimary: '#00786f', colorText: '#19312f', colorBorder: '#d8e1dc', borderRadius: 11,
  fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', controlHeight: 38,
} }}><AntApp><App /></AntApp></ConfigProvider>)
