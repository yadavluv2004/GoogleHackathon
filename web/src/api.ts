export type Point = { lat: number; lng: number }
export type Position = Point & { source: 'gps' | 'simulated'; accuracy: number; time: number }
export type Zone = Point & { id: string; name: string; kind: string; radius: number; actionRadius: number }
export type Receipt = { id: string; zone: string; summary: string; at: string; source: string }
export type Event = { text: string; at: string }
export type State = {
  key: string
  version: number
  firstAudioMs?: number
  device: 'desktop' | 'phone'
  zones: Zone[]
  position: Position
  zone: string
  epoch: number
  eligible: boolean
  briefing: string
  paired: boolean
  voiceOwner: string
  locationOwner: string
  preview: { id: string; summary: string; action?: Action; created?: number } | null
  otpSentAt?: number
  recipientVerified?: boolean
  receipts: Receipt[]
  audit: Event[]
  notes: Event[]
}
export type Config = { live: boolean; model: string; mapsKey: string }
export type Action = { otp?: string; amount?: number; asset?: boolean; toner?: boolean; testPrint?: boolean; quantity?: number; date?: string }

export class APIError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new APIError(data.error || 'The request could not be completed.', response.status)
  return data as T
}

export const pins = ['Delivery', 'Printer service', 'Merchant replenishment', 'Dispatch hub']
export const center = { lat: 28.6328, lng: 77.2197 }
export const bounds = { north: 28.641793, south: 28.623807, west: 77.209454, east: 77.229946 }
export const colors = ['#1877f2', '#6559ae', '#aa6024', '#526784']
