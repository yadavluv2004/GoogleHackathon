import { useEffect, useRef, useState } from 'react'
import { Button, Input, Tag } from 'antd'
import { AudioOutlined, CopyOutlined, EnvironmentOutlined } from '@ant-design/icons'
import type { Receipt, State } from './api'
import type { TranscriptLine } from './voice'

export function languageLabel(lines: TranscriptLine[]) {
  const latest = [...lines].reverse().find(line => line.role === 'user' && line.text.trim())
  if (!latest) return ''
  const code = latest.language?.split('-')[0]
  if (code === 'hi' || /[\u0900-\u097F]/.test(latest.text)) return 'Hindi'
  if (code === 'ta' || /[\u0B80-\u0BFF]/.test(latest.text)) return 'Tamil'
  if (/\b(kya|mujhe|yahan|kaise|kitna|karna|rupaye|bhejo|batao)\b/i.test(latest.text)) return 'Hindi / Hinglish'
  if (code === 'en') return 'English'
  return /[a-z]{2,}/i.test(latest.text) ? 'Likely English' : 'Unclear'
}

export function Conversation({ lines }: { lines: TranscriptLine[] }) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [lines])
  return <section className="conversation" aria-label="Call transcript">
    <h3><AudioOutlined /> Conversation</h3>
    <div ref={list} className="conversation-scroll" role="log" aria-label="Conversation transcript">
      {!lines.length && <p className="quiet">The transcript will appear when you say or send a prompt.</p>}
      {lines.map((line, index) => <article key={index} className={'transcript-' + line.role}>
        <strong>{line.role === 'user' ? 'You' : 'Pahunch'}</strong><p>{line.text}</p>
      </article>)}
    </div>
  </section>
}

export function Review({ state }: { state: State }) {
  const preview = state.preview
  const fields = preview?.action
  if (!preview || !fields) return null
  return <dl className="review-details">
    {state.zone === 'CP-01' && <><div><dt>OTP check</dt><dd>Verified</dd></div><div><dt>Cash received</dt><dd>₹{(fields.amount || 0) / 100}</dd></div></>}
    {state.zone === 'CP-02' && <div><dt>Checks</dt><dd>Asset, toner and test print confirmed</dd></div>}
    {state.zone === 'CP-03' && <><div><dt>Sugar</dt><dd>{fields.quantity} kg</dd></div><div><dt>Delivery date</dt><dd>{fields.date}</dd></div></>}
    <div><dt>Location</dt><dd><EnvironmentOutlined /> {state.zone} · {state.position.source === 'gps' ? 'Device GPS' : 'Simulated'}</dd></div>
    {preview.created && <div><dt>Prepared</dt><dd>{new Date(preview.created).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</dd></div>}
  </dl>
}

export function ReceiptReference({ receipt }: { receipt: Receipt }) {
  const [copied, setCopied] = useState(false)
  return <span className="receipt-reference">{receipt.id.slice(0, 8)}… <Button type="text" size="small" icon={<CopyOutlined />}
    aria-label="Copy receipt ID" onClick={() => void navigator.clipboard.writeText(receipt.id).then(() => setCopied(true)).catch(() => setCopied(false))}>{copied ? 'Copied' : ''}</Button></span>
}

export function RecipientCheck({ state, perform }: { state: State; perform: (op: string, data?: object) => void }) {
  const [recipient, setRecipient] = useState('')
  const [order, setOrder] = useState('')
  return <details className="delivery-check"><summary>Verify recipient or resend demo OTP</summary>
    <form onSubmit={e => { e.preventDefault(); perform('verify-recipient', { recipient, order }) }}>
      <label>Recipient<Input value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Demo Recipient A" required /></label>
      <label>Order<Input value={order} onChange={e => setOrder(e.target.value)} placeholder="DLV-450" required /></label>
      <Button htmlType="submit" disabled={!state.eligible}>Verify details</Button>
      {state.recipientVerified && <Tag color="green">Recipient verified</Tag>}
    </form>
    <Button disabled={!state.eligible} onClick={() => perform('resend-otp')}>Resend demo OTP</Button>
    {state.otpSentAt && <p role="status">Demo recipient inbox · <strong>0162</strong> · {new Date(state.otpSentAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</p>}
  </details>
}
