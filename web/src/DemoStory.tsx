import { useEffect, useState } from 'react'
import type { Scenario } from './guide'

export function StoryPrompt({ text }: { text: string }) {
  const [visible, setVisible] = useState(0)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(text.length)
      return
    }
    const interval = window.setInterval(() => setVisible(value => {
      const next = Math.min(value + 3, text.length)
      if (next === text.length) window.clearInterval(interval)
      return next
    }), 19)
    return () => window.clearInterval(interval)
  }, [text])
  return <div className="story-prompt" aria-live="polite">
    <span className="sr-only">{text}</span>
    <p className="story-layout" aria-hidden="true">{text}</p>
    <p className="story-typing" aria-hidden="true">{text.slice(0, visible)}{visible < text.length && <i />}</p>
  </div>
}

export function DemoInfo({ scenario }: { scenario: Scenario }) {
  return <aside className="demo-info" aria-label="Demo Info Only">
    <strong>Demo Info Only</strong>
    <dl>{scenario.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <p><b>Say</b> “{scenario.example}”</p>
  </aside>
}

export function CallTimer({ started }: { started: number }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)))
    tick()
    const interval = window.setInterval(tick, 250)
    return () => window.clearInterval(interval)
  }, [started])
  return <span className="call-timer" role="timer" aria-label="Elapsed call time">
    {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
  </span>
}
