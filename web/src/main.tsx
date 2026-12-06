import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Alert, App as AntApp, Button, Checkbox, ConfigProvider, Input, InputNumber, Modal, QRCode, Select, Tag, theme } from 'antd'
import {
  AimOutlined, AudioMutedOutlined, AudioOutlined, ArrowRightOutlined, CheckCircleOutlined,
  CompassOutlined, EnvironmentOutlined, FileDoneOutlined, PhoneOutlined, QrcodeOutlined,
  SettingOutlined, ShopOutlined, SoundOutlined, ToolOutlined, TruckOutlined,
  FullscreenOutlined, FullscreenExitOutlined,
} from '@ant-design/icons'
import { APIError, center, colors, request, type Action, type Config, type Point, type Position, type State, type Zone } from './api'
import { nextStep, question, scenarios, type GuideTarget } from './guide'
import { Brand, event, ProjectFooter, SourceLink, team, ThemeButton } from './Branding'
import { LiveCall, type TranscriptLine } from './voice'
import { Conversation, languageLabel, ReceiptReference, RecipientCheck, Review } from './FieldExtras'
import './style.css'
import './project.css'
import './redesign.css'
import './pahunch.css'
import './story.css'
import { CallTimer, DemoInfo, StoryPrompt } from './DemoStory'

const BotAvatar = lazy(() => import('bot-avatars').then(module => ({ default: module.BotAvatar })))
const LocationMap = lazy(() => import('./Map').then(module => ({ default: module.LocationMap })))
const ProjectPage = lazy(() => import('./Project').then(module => ({ default: module.ProjectPage })))

function sameZones(previous: Zone[], incoming: Zone[]) {
  return previous.length === incoming.length && previous.every((zone, index) => {
    const next = incoming[index]
    return zone.id === next.id && zone.kind === next.kind && zone.name === next.name &&
      zone.lat === next.lat && zone.lng === next.lng && zone.radius === next.radius && zone.actionRadius === next.actionRadius
  })
}

const sceneIcons = [TruckOutlined, ToolOutlined, ShopOutlined, CompassOutlined]
const initialPortal = () => location.pathname === '/admin' ? 'admin' : 'field'
const indiaDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(date)
const formatTime = (date: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(date))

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
    <header className="welcome-header"><Brand /><span className="welcome-header-label">{team} · {event}</span>
      <nav aria-label="Project navigation"><a href="/specs">Specs</a><a href="/industries">Industries</a><SourceLink /><ThemeButton /></nav>
    </header>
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
    <ProjectFooter />
  </main>
}

function ActionFields({ state, send, error }: { state: State; send: (action: Action) => void; error: string }) {
  const [otp, setOtp] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [asset, setAsset] = useState(false)
  const [toner, setToner] = useState(false)
  const [testPrint, setTestPrint] = useState(false)
  const [quantity, setQuantity] = useState<number | null>(null)
  const [date, setDate] = useState(indiaDate(new Date(Date.now() + 86400000)))
  const loadExample = () => {
    if (state.zone === 'CP-01') { setOtp('0162'); setAmount(450) }
    if (state.zone === 'CP-02') { setAsset(true); setToner(true); setTestPrint(true) }
    if (state.zone === 'CP-03') { setQuantity(30); setDate(indiaDate(new Date(Date.now() + 86400000))) }
  }
  return <form className="action-form" onSubmit={event => {
    event.preventDefault()
    send(state.zone === 'CP-01' ? { otp, amount: Math.round((amount || 0) * 100) } : state.zone === 'CP-02'
      ? { asset, toner, testPrint } : { quantity: quantity || 0, date })
  }}>
    {state.zone === 'CP-01' && <>
      <label>Delivery OTP <Input value={otp} maxLength={4} inputMode="numeric" placeholder="4 digits" onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} /></label>
      <label>Cash received (₹) <InputNumber controls={false} min={0} value={amount} onChange={setAmount} placeholder="e.g. 450" /></label>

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
    <p className="inline-feedback" role={error ? 'alert' : undefined}>{error}</p>
    <div className="action-buttons">
      <Button htmlType="button" onClick={loadExample}>Load example</Button>
      <Button htmlType="submit" type="primary" disabled={!state.eligible} icon={<FileDoneOutlined />}>Prepare preview</Button>
    </div>
  </form>
}

function App() {
  const { modal } = AntApp.useApp()
  const [state, setState] = useState<State>()
  const [config, setConfig] = useState<Config>()
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [voiceFeedback, setVoiceFeedback] = useState('')
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [selectedCase, setSelectedCase] = useState(() => sessionStorage.getItem('pahunch-case') || '')
  const linkedCase = useRef(new URLSearchParams(location.search).get('scenario'))
  const linkedPair = useRef(new URLSearchParams(location.search).has('pair'))
  const [qrUntil, setQrUntil] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [busy, setBusy] = useState(true)
  const [isPair, setIsPair] = useState(location.pathname === '/pair')
  const [portal, setPortal] = useState(initialPortal)
  const [qr, setQR] = useState('')
  const [callStatus, setCallStatus] = useState<'connecting' | 'ready' | 'idle' | 'switching'>('idle')
  const [voice, setVoice] = useState('Kore')
  const [pairError, setPairError] = useState('')
  const [muted, setMuted] = useState(false)
  const [latency, setLatency] = useState<number | null>(null)
  const [rehearsal, setRehearsal] = useState('')
  const [guideOpen, setGuideOpen] = useState(() => sessionStorage.getItem('bolokaro-tour') !== 'off')
  const [answeredEpoch, setAnsweredEpoch] = useState<number>()
  const [fullscreen, setFullscreen] = useState(false)
  const [callStarted, setCallStarted] = useState<number>()
  const [mobileTab, setMobileTab] = useState('Talk')
  const [draft, setDraft] = useState<Zone>()
  const [isGPS, setIsGPS] = useState(false)
  const [contextMs, setContextMs] = useState<number | null>(null)
  const engine = useRef<LiveCall | null>(null)
  const latestState = useRef<State | undefined>(undefined)
  const latestRequest = useRef(0)
  const lastApplied = useRef(0)
  const moving = useRef(false)
  const queuedPosition = useRef<Position | null>(null)
  const actionPending = useRef(false)
  const simulated = useRef<Point | null>(null)
  const gpsFix = useRef<Position | null>(null)
  const pairUsed = useRef(false)
  const focusTarget = useRef<GuideTarget | null>(null)
  const timingSent = useRef(false)

  const expireSession = useCallback(() => {
    const wasPhone = latestState.current?.device === 'phone'
    latestState.current = undefined
    engine.current?.stop()
    engine.current?.resetTranscript()
    setState(undefined)
    setIsPair(Boolean(wasPhone))
    setError(wasPhone ? 'This phone session expired. Scan a new code from the main workspace.' : 'Your workspace expired. Open a new demo workspace to continue.')
    setSelectedCase('')
    sessionStorage.removeItem('pahunch-case')
  }, [])

  const apply = useCallback((item: State, requestID: number) => {
    if (requestID < lastApplied.current) return
    const previous = latestState.current
    if (previous?.key === item.key && previous.version > item.version) return
    lastApplied.current = requestID
    const result = previous && sameZones(previous.zones, item.zones) ? { ...item, zones: previous.zones } : item
    latestState.current = result
    setState(result)
  }, [])

  const refresh = useCallback(async () => {
    const id = ++latestRequest.current
    try {
      const item = await request<State>('/api/state')
      if (!moving.current) apply(item, id)
    } catch (err) {
      if (err instanceof APIError && err.status === 401 && latestState.current) expireSession()
      throw err
    }
  }, [apply, expireSession])

  const change = useCallback(async (operation: string, body: object = {}) => {
    const id = ++latestRequest.current
    try {
      const item = await request<State>('/api/workspace/' + operation, body)
      apply(item, id)
      return item
    } catch (err) {
      if (err instanceof APIError && err.status === 401 && latestState.current) expireSession()
      throw err
    }
  }, [apply, expireSession])

  const move = useCallback(async (position: Position) => {
    queuedPosition.current = position
    if (moving.current) return
    moving.current = true
    try {
      while (queuedPosition.current) {
        const queued = queuedPosition.current
        queuedPosition.current = null
        const started = performance.now()
        const epoch = latestState.current?.epoch
        const item = await change('location', { position: queued })
        if (item.epoch !== epoch) {
          setContextMs(Math.round(performance.now() - started))
          setRehearsal('')
          setActionError('')
          setVoiceFeedback('')
        }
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

  useEffect(() => {
    engine.current = new LiveCall({ status: status => {
      setCallStatus(status)
      if (status === 'ready') setCallStarted(started => started ?? Date.now())
      if (status === 'idle') setCallStarted(undefined)
    }, transcript: setTranscript, feedback: setVoiceFeedback, caption: (text, epoch) => {
      if (text && epoch === latestState.current?.epoch) setAnsweredEpoch(epoch)
    }, latency: value => {
      if (value === null) return
      setLatency(value)
      const epoch = latestState.current?.epoch
      if (epoch === undefined || timingSent.current || value < 1 || value > 60000) return
      timingSent.current = true
      void request<State>('/api/workspace/first-audio', { epoch, milliseconds: value }).catch(() => {
        timingSent.current = false
      })
    }, error: text => {
      setMuted(false)
      engine.current?.speakNotice(text)
    } })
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
    const events = new EventSource('/api/state/stream')
    events.onmessage = event => {
      if (!moving.current) apply(JSON.parse(event.data) as State, ++latestRequest.current)
    }
    events.addEventListener('expired', expireSession)
    events.onerror = () => { void refresh().catch(() => {}) }
    return () => events.close()
  }, [device, state?.key, refresh, apply, expireSession])

  useEffect(() => {
    if (!device || owner !== device) return
    const timer = window.setInterval(() => {
      const current = latestState.current
      if (!current) return
      const active = current.zones.find(item => item.id === current.zone)
      const needsDwell = !current.eligible || Date.now() - current.position.time >= 5400
      if (!moving.current && selectedCase && !isGPS && active?.actionRadius && needsDwell && current.position.source === 'simulated' &&
          !current.receipts.some(item => item.zone === current.zone) && document.visibilityState === 'visible') {
        void move({ ...(simulated.current || current.position), source: 'simulated', accuracy: 5, time: Date.now() })
      }
    }, 2700)
    return () => clearInterval(timer)
  }, [device, owner, isGPS, move, selectedCase])

  useEffect(() => {
    if (!isGPS || !device || owner !== device) return
    if (!navigator.geolocation) { setError('GPS is unavailable in this browser.'); return }
    const watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
      gpsFix.current = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, time: timestamp, source: 'gps' }
      void move(gpsFix.current)
    }, err => setError(err.message), { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 })
    return () => navigator.geolocation.clearWatch(watch)
  }, [isGPS, device, owner, move])

  useEffect(() => {
    const sync = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  useEffect(() => {
    const target = focusTarget.current
    if (!target) return
    const element = document.querySelector<HTMLElement>('[data-tour="' + target + '"]')
    if (!element || !element.getClientRects().length) return
    focusTarget.current = null
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    element.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'nearest' })
    element.focus({ preventScroll: true })
  }, [mobileTab, portal, state?.epoch, state?.preview?.id])

  useEffect(() => {
    if (!qr) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [qr])

  useEffect(() => {
    document.title = portal === 'admin' ? 'Admin · Pahunch' : 'Field portal · Pahunch'
  }, [portal])

  const setTour = (enabled: boolean) => {
    setGuideOpen(enabled)
    sessionStorage.setItem('bolokaro-tour', enabled ? 'on' : 'off')
  }

  const login = async (data: { username: string; password: string }, guided: boolean) => {
    setBusy(true)
    setError('')
    try {
      apply(await request<State>('/api/login', data), ++latestRequest.current)
      setTour(guided)
      setSelectedCase('')
      sessionStorage.removeItem('pahunch-case')
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  async function perform(operation: string, body: object = {}) {
    if (actionPending.current) return
    actionPending.current = true
    const inline = ['preview', 'confirm', 'discard', 'resend-otp', 'verify-recipient'].includes(operation)
    if (inline) { setActionError(''); setVoiceFeedback('') }
    else setError('')
    try {
      await change(operation, body)
      if (operation === 'reset') {
        setSelectedCase(''); sessionStorage.removeItem('pahunch-case')
        engine.current?.stop(); engine.current?.resetTranscript()
        setActionError(''); setVoiceFeedback(''); setRehearsal('')
        setLatency(null); setContextMs(null); setAnsweredEpoch(undefined); timingSent.current = false
      }
    } catch (err) {
      const message = (err as Error).message
      if (inline) {
        setActionError(message)
        if (callStatus === 'ready') engine.current?.speakNotice(message, false)
      } else setError(message)
    } finally { actionPending.current = false }
  }

  useEffect(() => {
    if (!state || state.device !== 'desktop') return
    if (linkedCase.current && state.locationOwner === 'desktop') {
      const item = state.zones.find(zone => zone.id === linkedCase.current)
      linkedCase.current = null
      if (item) {
        setSelectedCase(item.id)
        sessionStorage.setItem('pahunch-case', item.id)
        simulated.current = item
        void move({ ...item, source: 'simulated', accuracy: 5, time: Date.now() })
      }
    }
    if (linkedPair.current) {
      linkedPair.current = false
      void request<{code:string}>('/api/workspace/pair-code',{}).then(({code})=>{
        setQR(location.origin + '/pair#code=' + code)
        setNow(Date.now())
        setQrUntil(Date.now()+180000)
      }).catch(error => setError(error.message))
    }
  }, [state, move])

  if (!state) return <Entry submit={login} busy={busy} error={error} pair={isPair} />

  const zone = state.zones.find(item => item.id === state.zone)
  const receipt = state.receipts.find(item => item.zone === state.zone)
  const admin = portal === 'admin' && device === 'desktop'
  const scene = scenarios[state.zone as keyof typeof scenarios] || {
    name: 'Outside job zones', story: 'You are outside the assigned stops. Use the map or choose a scenario to find a job.', example: '', facts: [],
  }
  const answered = answeredEpoch === state.epoch
  const called = callStatus !== 'idle'
  const voiceBlocked = Boolean(state.voiceOwner && state.voiceOwner !== state.device)
  const deliveryCall = state.zone === 'CP-01' && (called || voiceBlocked)
  const guide = nextStep({ state, answered, admin, deliveryCall })
  const highlight = (target: GuideTarget) => guideOpen && guide.target === target ? ' tour-highlight' : ''
  const protectedZone = Boolean(zone?.actionRadius)
  const canMove = state.locationOwner === state.device
  const unlocked = Boolean(selectedCase || device === 'phone')
  const caseID = state.zone || selectedCase
  const avatar = ({ 'CP-01': 'drop', 'CP-02': 'droid', 'CP-03': 'clover', 'CP-04': 'cloud' } as const)[caseID as 'CP-01' | 'CP-02' | 'CP-03' | 'CP-04'] || 'cloud'
  const language = languageLabel(transcript)
  const briefingComplete = state.zone === 'CP-04' && answeredEpoch === state.epoch
  const demoComplete = state.receipts.length >= 3
  const remainingQR = Math.max(0, Math.ceil((qrUntil - now) / 1000))
  function startScenario(item: Zone) {
    setSelectedCase(item.id)
    sessionStorage.setItem('pahunch-case', item.id)
    setActionError('')
    setVoiceFeedback('')
    setMobileTab('Talk')
    pick(item)
  }

  function askScenario(text: string) {
    setVoiceFeedback('')
    setAnsweredEpoch(state?.epoch)
    if (callStatus === 'ready') engine.current?.ask(text)
    else setRehearsal(state?.briefing || '')
  }
  const statusLabel = callStatus === 'ready'
    ? muted ? 'Call active · Mic muted' : 'Call active · Mic on'
    : callStatus === 'switching' ? callStarted === undefined ? 'Connecting to voice agent' : 'Reconnecting · Keeping conversation'
      : callStatus === 'connecting' ? 'Waiting for microphone'
        : voiceBlocked ? 'Call active on paired device' : config?.live ? 'Ready to call' : 'Rehearsal mode'
  const changePortal = (value: 'field' | 'admin') => {
    setPortal(value)
    history.pushState(null, '', '/' + value)
  }
  const pairPhone = async () => {
    setError('')
    setPairError('')
    try {
      const { code } = await request<{ code: string }>('/api/workspace/pair-code', {})
      setQR(location.origin + '/pair#code=' + code)
      setQrUntil(Date.now() + 180000)
      setNow(Date.now())
    } catch (err) {
      const message = (err as Error).message
      if (qr) setPairError(message)
      else setError(message)
    }
  }

  const toggleCall = () => {
    setVoiceFeedback('')
    if (called) { engine.current?.stop(); setMuted(false); return }
    setMuted(false)
    setRehearsal('')
    timingSent.current = false
    void engine.current?.start(voice, state.epoch)
  }

  const exportReceipts = () => {
    const file = new Blob([JSON.stringify(state.receipts,null,2)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = 'pahunch-receipts.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),1000)
  }

  function goToStep() {
    const { target } = guide
    if (target === 'admin') {
      if (device === 'phone') { setError('Open the Admin portal on the main workspace to view all receipts.'); return }
      changePortal('admin')
      focusTarget.current = 'ledger'
      return
    }
    const nextZone = state?.zones.find(item => item.id === target)
    if (nextZone && canMove) { startScenario(nextZone); return }
    setMobileTab(nextZone ? 'Map' : target === 'prepare' || target === 'confirm' ? 'Guide' : 'Talk')
    const element = document.querySelector<HTMLElement>('[data-tour="' + target + '"]')
    if (element?.getClientRects().length) {
      element.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' })
      element.focus({ preventScroll: true })
    } else focusTarget.current = target
  }

  const fullscreenToggle = async () => {
    setError('')
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { setError('This browser could not enter full screen. The workspace still fills the available window.') }
  }

  const mapPanel = <section className="panel map-panel">
    <div className="panel-heading">
      <div><div className="section-label"><EnvironmentOutlined /> {admin ? 'ZONE EDITOR' : 'LOCATION'}</div><h2>Connaught Place</h2></div>
      {!admin && <Button disabled={!canMove} icon={<AimOutlined />} onClick={() => {
        setError(''); setIsGPS(true); simulated.current = null
      }}>Use GPS</Button>}
    </div>
    <div className="map-frame"><Suspense fallback={<p className="map-loading" role="status">Loading location map…</p>}><LocationMap mapsKey={config?.mapsKey || ''} state={state} editing={draft}
      pick={admin ? point => { if (draft) setDraft({ ...draft, ...point }) } : pick} /></Suspense></div>
    {!admin && <>
      <div className="map-meta"><span><i /> {state.position.source === 'gps' ? 'Device GPS' : 'Simulated location'} · {state.position.lat.toFixed(5)}, {state.position.lng.toFixed(5)}</span>
        <Button size="small" disabled={!canMove} onClick={() => pick(center)}>Move outside zones</Button></div>

    </>}
  </section>

  const guidePanel = <section className="panel guide-panel" aria-label="Interactive demo guide">
    <div className="section-label"><CompassOutlined /> PRESENTER GUIDE</div>
    <h2>{guideOpen ? guide.title : 'Explore on your own'}</h2>
    <p>{guideOpen ? guide.body : 'Turn the guide back on to see the next step and highlight its control.'}</p>
    {guideOpen && <>
      <Button onClick={goToStep} icon={<ArrowRightOutlined />} iconPlacement="end" block>{guide.label}</Button>
      <ol className="guide-checklist" aria-label="Demo progress">
        {(['CP-01', 'CP-02', 'CP-03'] as const).map(id => {
          const done = state.receipts.some(item => item.zone === id)
          return <li className={done ? 'completed' : state.zone === id ? 'current' : ''} key={id}
            aria-current={state.zone === id ? 'step' : undefined}>
            {done ? <CheckCircleOutlined /> : <span className="empty-step" />}
            <span>{scenarios[id].name}</span><small>{done ? 'Saved' : state.zone === id ? 'In progress' : 'To do'}</small>
          </li>
        })}
      </ol>
      {!admin && scene.example && !receipt && <DemoInfo scenario={scene} />}
      {!admin && callStatus === 'ready' && scene.example && !receipt && !state.preview && <div className="guide-send">
        <Button size="small" onClick={() => askScenario(answered || state.zone === 'CP-04' ? scene.example : question)}>
          {answered || state.zone === 'CP-04' ? 'Send demo line' : 'Ask what to do'}
        </Button>
      </div>}
    </>}
    {!guideOpen && <Button onClick={() => setTour(true)}>Show guide</Button>}
  </section>

  const completion = state.receipts.length
  const firstAudio = latency ?? state.firstAudioMs
  const storyLine = demoComplete ? 'All three job receipts are saved. Open Admin to review the evidence.'
    : receipt ? receipt.summary + ' ' + guide.title + '.'
    : state.preview ? deliveryCall ? 'Check the ₹450 readback, then say “Confirm” on the active call to save the delivery.'
      : 'The update is ready. Review it in Job Action, then confirm to save the receipt.'
    : briefingComplete ? 'The route briefing is complete. Choose a job to continue.'
    : !scene.example ? 'Select a job from the preset locations to unlock its guide.'
    : answered || state.zone === 'CP-04' ? 'Say: “' + scene.example + '”'
      : 'Start a call and ask: “' + question + '”'

  const jobPanel = state.preview ? <section className="panel preview-panel">
    <div className="section-label">JOB ACTION · REVIEW</div><h2>Confirm this update</h2>
    <p>{state.preview.summary}</p><Review state={state} />
    {deliveryCall && <p>{voiceBlocked ? 'Say “Confirm” on the paired device with the active call.' : muted ? 'Unmute your microphone, then say “Confirm”.' : 'Say “Confirm” to the voice agent to save this delivery.'}</p>}
    <p className="inline-feedback" role={actionError ? 'alert' : undefined}>{actionError}</p>
    <div className="action-buttons">
      <Button onClick={() => void perform('discard', { id: state.preview?.id })}>Discard</Button>
      {!deliveryCall && <Button data-tour="confirm" className={highlight('confirm')} type="primary" onClick={() => void perform('confirm', { id: state.preview?.id })}>Confirm and save</Button>}
    </div>
  </section> : protectedZone && !receipt ? <section data-tour="prepare" tabIndex={-1} className={'panel form-panel' + highlight('prepare')}>
    <div className="section-label"><FileDoneOutlined /> JOB ACTION</div><h2>Prepare an update</h2>
    <p className="quiet">{state.eligible ? 'Speak the demo line or load the sample fields for a silent rehearsal.' : 'Stay inside the action area until location is verified.'}</p>
    {scene.example && <DemoInfo scenario={scene} />}
    {state.zone === 'CP-01' && <RecipientCheck state={state} perform={(op, data) => void perform(op, data)} />}
    <ActionFields key={state.epoch} state={state} error={actionError} send={action => void perform('preview', { epoch: state.epoch, action })} />
  </section> : receipt ? <section className="panel finished-job">
    <div className="section-label"><CheckCircleOutlined /> JOB ACTION</div><h2>Receipt saved</h2><p>{receipt.summary}</p>
  </section> : null

  const ledger = <section className={'panel ledger' + highlight('ledger')} data-tour="ledger" tabIndex={-1}>
    <div className="section-label"><FileDoneOutlined /> ACTION LEDGER</div><h2>Receipts</h2>
    {state.receipts.length > 0 && <Button size="small" onClick={exportReceipts}>Export receipts</Button>}
    {!state.receipts.length && <p className="quiet">Confirmed job actions will appear here.</p>}
    {state.receipts.map(item => <article className="ledger-row" key={item.id}><CheckCircleOutlined /><div><strong>{item.summary}</strong>
      <small>{item.zone} · {item.source} · {formatTime(item.at)} IST · {item.id.slice(0, 10)}</small></div></article>)}
  </section>

  return <>
    <header className="app-header">
      <div className="header-inner"><div className="app-identity"><Brand /><small>{team} · {event}</small></div>
        <nav aria-label="Portals">
          <button className={portal === 'field' ? 'selected' : ''} onClick={() => changePortal('field')}><CompassOutlined /> Field portal</button>
          {device === 'desktop' && <button data-tour="admin" className={(portal === 'admin' ? 'selected' : '') + highlight('admin')} onClick={() => changePortal('admin')}><SettingOutlined /> Admin portal</button>}
          <a href="/specs">Specs</a><a href="/industries">Industries</a>
        </nav>
        <div className="header-actions"><SourceLink /><ThemeButton />
          {document.fullscreenEnabled && <Button className="fullscreen-button" type="text" aria-label={fullscreen ? 'Exit full screen' : 'Enter full screen'}
            title={fullscreen ? 'Exit full screen' : 'Enter full screen'} onClick={() => void fullscreenToggle()} icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />} />}
          {device === 'desktop' ? <Button icon={<QrcodeOutlined />} onClick={pairPhone}>{state.paired ? 'Phone paired' : 'Pair phone'}</Button> : <Tag color="blue">Paired phone</Tag>}
        </div>
      </div>
    </header>
    <main className="workspace" data-case={caseID}>
      <section className="narration" aria-label={admin ? 'Admin overview' : 'Current scenario'}>
        <div className="narration-copy"><div className="eyebrow"><span /> {admin ? 'ADMIN PORTAL' : 'CURRENT SCENARIO'}{!admin && unlocked && zone ? ' · ' + zone.id : ''}</div>
          <h1>{admin ? 'Review the field workspace' : unlocked ? scene.name : 'Start a Pahunch demo'}</h1>
          <p>{admin ? 'See what happened at each stop and verify the resulting records.' : unlocked ? scene.story : 'Choose a use case to open the story, voice agent and action form.'}</p>
          {!admin && unlocked && <StoryPrompt key={storyLine} text={storyLine} />}
        </div>
        <div className="overview-stats" aria-label="Demo progress and timings">
          <div className="progress-summary">
            <strong>{demoComplete ? 'Demo complete' : 'Demo progress'}</strong>
            <span>{completion} of 3 receipts saved</span>
            <progress value={completion} max={3} aria-label="Completed job actions" />
          </div>
          <dl className="timing-stats">
            <div><dt>First audio</dt><dd>{firstAudio ? firstAudio + ' ms' : 'Start a call'}</dd>{firstAudio ? <small>Browser estimate</small> : null}</div>
            {contextMs !== null && <div><dt>Location round trip</dt><dd>{contextMs} ms</dd></div>}
          </dl>
        </div>
      </section>
      {admin && <section className="panel admin-goal" aria-labelledby="admin-goal-title">
        <h2 id="admin-goal-title">What this portal is for</h2>
        <p>Use the Admin portal to review the field workspace after someone runs a scenario. The map shows the preset Connaught Place locations where Pahunch loads a job. Select a zone to edit its boundaries, and use Device controls to choose which device can move the location during a paired demonstration. Changes stay within the current workspace.</p>
        <p>The receipt ledger shows the confirmed delivery, service or replenishment result, along with its timestamp and location source. Download the receipts if you need to inspect the underlying records or keep demo evidence. Workspace activity helps you follow zone changes and verification events in order.</p>
        <p>Check First audio at the top after running a call. It estimates the wait from detected speech or a sent prompt to scheduled audio playback. The demo uses synthetic jobs and receipts. Reset the workspace to repeat the walkthrough with a clean set of tasks.</p>
      </section>}
      <div className="workspace-status" aria-live="polite">{error && <span><strong>Workspace</strong> {error}</span>}</div>
      {!admin && <section className="case-picker" aria-label="Start demo by selecting a use case">
        <div className="case-heading"><h2>Select a use case</h2>{demoComplete && <Tag color="blue">Demo complete · 3 receipts saved</Tag>}{unlocked && device === 'desktop' && <Button size="small" onClick={() => modal.confirm({
          title: 'Reset this demo?', content: 'This clears the current synthetic receipts and delivery checks.',
          onOk: async () => { simulated.current = null; gpsFix.current = null; setIsGPS(false); await perform('reset') },
        })}>Reset demo</Button>}</div>
        <div className="scenario-list">{state.zones.map((item,index) => {
          const Icon = sceneIcons[index]
          const active = unlocked && (state.zone === item.id || (!state.zone && selectedCase === item.id))
          return <button type="button" key={item.id} data-tour={item.id} aria-pressed={active}
            className={'scenario' + (active ? ' active' : '') + highlight(item.id as GuideTarget)}
            disabled={!canMove} onClick={() => startScenario(item)}>
            <span className="scenario-icon"><Icon /></span><span><strong>{item.kind}</strong><small>{item.id} · {item.name}</small></span><ArrowRightOutlined />
          </button>
        })}</div>
      </section>}
      {admin ? <div className="admin-grid">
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
            <Button danger onClick={() => modal.confirm({ title: 'Reset this demo workspace?', content: 'This deletes the current synthetic receipts and zone edits.', onOk: async () => {
              simulated.current = null; gpsFix.current = null; setIsGPS(false); setDraft(undefined); await perform('reset')
            } })}>Reset demo workspace</Button>
          </section>
          <section className="panel form-panel"><h2>Workspace activity</h2>
            <div className="activity-list">{[...state.audit.filter(item=>item.text !== 'Field note synced'), ...state.notes.map(item=>({...item,text:item.text.split(' · ').slice(1).join(' · ')}))]
              .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).map((item,index)=><div className="activity" key={index}>
                <strong>{item.text}</strong><small>{formatTime(item.at)} IST</small></div>)}</div>
          </section>
        </div>
      </div> : !unlocked ? <section className="panel workspace-locked"><CompassOutlined /><h2>Choose a scenario above</h2><p>The map, voice controls and guided steps are available once you start a case.</p></section> : <>
        <nav className="mobile-tabs" aria-label="Field sections">{['Talk', 'Map', 'Context', 'Guide'].map(tab =>
          <button key={tab} className={mobileTab === tab ? 'selected' : ''} onClick={() => { setMobileTab(tab); if (tab === 'Guide') setTour(true) }}>{tab}</button>)}</nav>
        <div className="field-grid">
          <aside className={'guide-column mobile-' + mobileTab.toLowerCase()}>
            {guidePanel}
            {jobPanel}
          </aside>
          <div className={'talk-column mobile-' + mobileTab.toLowerCase()}>
            <section className="panel voice-panel">
              <div className="panel-heading"><div><div className="section-label"><AudioOutlined /> VOICE AGENT</div><h2>Talk to Pahunch</h2></div>
                <div className="call-indicators"><span className="call-status" data-state={callStatus} role="status"><i aria-hidden="true" />{statusLabel}</span>
                  {callStarted !== undefined && <CallTimer started={callStarted} />}</div></div>
              <div className="voice-stage" data-active={callStatus === 'ready'}>
                <div className="avatar-wrap"><Suspense fallback={null}><BotAvatar type={avatar} size={124} theme="auto" state={callStatus === 'ready' && !muted ? 'working' : 'default'} interactive={false} /></Suspense></div>
                <span>{zone ? zone.kind : 'No active job'}</span>
                {callStatus === 'ready' && <span className="active-call-meter" data-muted={muted} aria-hidden="true"><i /><i /><i /><i /><i /></span>}
                <Button data-tour="call" className={highlight('call')} type="primary" size="large" icon={called ? <PhoneOutlined /> : <AudioOutlined />}
                  disabled={(!config?.live || voiceBlocked) && !called} onClick={toggleCall}>{callStatus === 'ready' ? 'End call' : called ? 'Cancel connection' : 'Start call'}</Button>
                {voiceBlocked && <small>Call active on the other device</small>}
              </div>
              <div className="voice-toolbar">
                <label className="voice-choice">Voice
                  <span className="voice-select"><select aria-label="Voice" value={voice}
                    disabled={called && callStatus !== 'ready'} onChange={event => {
                      const value = event.target.value
                      setVoice(value)
                      setVoiceFeedback('')
                      if (callStatus === 'ready') engine.current?.connect(value, state.epoch)
                    }}>
                    <option>Kore</option><option>Puck</option><option>Charon</option>
                  </select></span>
                </label>
                <Button size="small" disabled={callStatus !== 'ready'} aria-pressed={muted} icon={muted ? <AudioMutedOutlined /> : <AudioOutlined />} onClick={() => {
                  engine.current?.mute(!muted); setMuted(!muted)
                }}>{muted ? 'Unmute' : 'Mute'}</Button>
                <Tag title="Language from Gemini transcription when available, otherwise estimated from text">{language ? 'Detected: ' + language : 'Listening languages: Hindi · Tamil · English'}</Tag>
              </div>
              <Button block data-tour="question" className={highlight('question')} disabled={called && callStatus !== 'ready'} onClick={() => askScenario(question)} icon={<SoundOutlined />}>{question}</Button>
              {voiceFeedback && <p className="voice-feedback" role="status">{voiceFeedback}</p>}
              {rehearsal && <div className="caption" aria-live="polite"><strong>Rehearsal response</strong><p>{rehearsal}</p></div>}
              <Conversation lines={transcript} />
            </section>
          </div>
          <div className={'map-column context-map mobile-' + mobileTab.toLowerCase()}>
            <div className="map-slot">{mapPanel}</div>
            <section className="panel context-panel context-change" key={state.zone || 'outside'} aria-label="Active location context">
              <div className="section-label"><EnvironmentOutlined /> ACTIVE CONTEXT</div>
              <h2>{zone?.kind || 'Outside all zones'}</h2>
              <p className="context-name">{state.position.source === 'gps' ? 'Device GPS' : 'Simulated'} · {state.position.lat.toFixed(5)}, {state.position.lng.toFixed(5)}</p>
              {zone && <p className="context-name">Matched zone · <strong>{zone.id} · {zone.name}</strong></p>}
              <Tag color={state.eligible ? 'blue' : 'default'}>{state.eligible ? 'Location verified' : protectedZone ? 'Waiting for location' : 'Read only'}</Tag>
              <p className="context-brief">{state.briefing}</p>
              {!zone && <Tag>Outside preset zones</Tag>}
              {(receipt || briefingComplete) && <div className="receipt"><CheckCircleOutlined /><strong>{demoComplete ? 'Demo complete' : receipt ? 'Task completed · Receipt saved' : 'Dispatch briefing completed'}</strong>
                {receipt && <><p>{receipt.summary}</p><small><ReceiptReference receipt={receipt} /> · {formatTime(receipt.at)} IST</small></>}
                {!demoComplete && <Button size="small" onClick={goToStep}>{guide.label}</Button>}
              </div>}
            </section>

          </div>

        </div>
      </>}
      <ProjectFooter />
    </main>
    <Modal open={Boolean(qr)} title="Talk from your phone" onCancel={() => setQR('')} footer={null}>
      <div className="pair-modal"><QRCode value={qr || 'https://localhost'} size={192} /><p>{remainingQR ? 'Scan with your phone camera. This link works once.' : 'This pairing link expired.'}</p>
        <p aria-label="Pairing time remaining">{Math.floor(remainingQR / 60)}:{String(remainingQR % 60).padStart(2,'0')} remaining</p>
        <Button onClick={pairPhone}>Regenerate link</Button>
        {pairError && <p className="inline-feedback" role="alert">{pairError}</p>}
        <Input readOnly value={qr} aria-label="Phone pairing link" onFocus={e => e.target.select()} />
        <Button onClick={() => void navigator.clipboard.writeText(qr).catch(() => setPairError('Select and copy the pairing link above.'))}>Copy link</Button>
      </div>
    </Modal>
  </>
}

const publicPage = location.pathname === '/specs' ? 'specs' : location.pathname === '/industries' ? 'industries' : null

function Root() {
  const [dark, setDark] = useState(() => {
    const initial = localStorage.getItem('pahunch-theme-v2') === 'dark'
    document.documentElement.dataset.theme = initial ? 'dark' : 'light'
    return initial
  })
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    const toggle = () => {
      const mode = dark ? 'light' : 'dark'
      document.documentElement.dataset.theme = mode
      localStorage.setItem('pahunch-theme-v2', mode)
      setDark(!dark)
    }
    window.addEventListener('pahunch-theme',toggle)
    return () => window.removeEventListener('pahunch-theme',toggle)
  },[dark])
  return <ConfigProvider theme={{ algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm, token: {
  colorPrimary: '#1877f2', colorText: dark ? '#e6edf7' : '#182230', colorBorder: dark ? '#344254' : '#dce2ea', borderRadius: 11,
  fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', controlHeight: 38,
} }}><AntApp>{publicPage ? <Suspense fallback={<main className="project-content" role="status">Loading project…</main>}><ProjectPage page={publicPage} /></Suspense> : <App />}</AntApp></ConfigProvider>
}

createRoot(document.getElementById('root')!).render(<Root />)
