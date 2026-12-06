import type { State } from './api'

export const question = 'Yahan mujhe kya karna hai?'

export const scenarios = {
  'CP-01': { name: 'Delivery handoff', story: 'Collect ₹450 in cash and verify the handoff for order DLV-450.', example: 'Delivery OTP is zero one six two. I received four hundred and fifty rupees in cash.' },
  'CP-02': { name: 'Printer service', story: 'Service printer PRN-07, record one toner replacement and verify the test print.', example: 'I confirmed printer PRN-07, replaced one black toner, and the test print passed.' },
  'CP-03': { name: 'Merchant replenishment', story: 'The merchant has 8 kg of sugar. Prepare a 30 kg order for tomorrow.', example: 'Order thirty kilograms of sugar for tomorrow.' },
  'CP-04': { name: 'Dispatch hub', story: 'You’re at the starting point. Choose a job near Connaught Place to load its context.', example: '' },
}

export type GuideTarget = 'CP-01' | 'CP-02' | 'CP-03' | 'question' | 'call' | 'prepare' | 'confirm' | 'admin' | 'ledger'
type GuideInput = { state: State; answered: boolean; admin: boolean }
type GuideStep = { title: string; body: string; target: GuideTarget; label: string }

export function nextStep({ state, answered, admin }: GuideInput): GuideStep {
  if (admin) return { title: 'Inspect the evidence', body: 'Check the job, recorded result, location source and timestamp for each confirmed update.', target: 'ledger', label: 'View receipts' }
  if (state.zone === 'CP-04' && !answered && state.receipts.length < 3) {
    return { title: 'Request a dispatch briefing', body: 'Ask for the current assignment or say “Which route should I start?” This case provides orientation without saving a business action.', target: 'question', label: 'Find the question' }
  }
  const jobs = ['CP-01', 'CP-02', 'CP-03'] as const
  const pending = jobs.find(id => !state.receipts.some(receipt => receipt.zone === id))
  if (!pending) return { title: 'Review all three results', body: 'Each confirmed action has a saved receipt. Open the Admin portal to compare them.', target: 'admin', label: 'Open Admin portal' }
  const zone = jobs.find(id => id === state.zone)
  if (!zone || state.receipts.some(receipt => receipt.zone === zone)) {
    const name = scenarios[pending].name
    return { title: 'Move to ' + name.toLowerCase(), body: 'Select the highlighted stop. The map, briefing and available actions will update together.', target: pending, label: 'Go to ' + name }
  }
  if (state.preview) return { title: 'Review and confirm', body: 'Check the readback. Confirm when the displayed update matches what you intended to record.', target: 'confirm', label: 'Find confirmation' }
  if (!answered) return { title: 'Ask what to do here', body: 'Use the question chip for a quick rehearsal, or start a Gemini call and ask “Yahan mujhe kya karna hai?”', target: 'question', label: 'Find the question' }
  if (!state.eligible) return { title: 'Wait for Location verified', body: 'Keep your position inside the inner action area for about six seconds. The current task is available to read while location is checked.', target: 'prepare', label: 'Find the action' }
  return { title: 'Prepare the update', body: 'Use the example below with Gemini or load it into the rehearsal form. Review the fields before preparing a preview.', target: 'prepare', label: 'Find the action' }
}
