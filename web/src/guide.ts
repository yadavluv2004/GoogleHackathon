import type { State } from './api'

export const question = 'Yahan mujhe kya karna hai?'

export type Scenario = {
  name: string
  story: string
  example: string
  facts: [string, string][]
}

export const scenarios: Record<string, Scenario> = {
  'CP-01': {
    name: 'Delivery handoff',
    story: 'You have arrived at a doorstep with order DLV-450. Verify the handoff and record the cash collected.',
    example: 'The delivery OTP is zero one six two. I received four hundred and fifty rupees in cash. Prepare the delivery.',
    facts: [['Order', 'DLV-450'], ['Recipient', 'Demo Recipient A'], ['Demo OTP', '0162'], ['Cash received', '₹450']],
  },
  'CP-02': {
    name: 'Printer service',
    story: 'You have arrived at Demo Office East to service a printer. Report the part replacement and check the test print.',
    example: 'I confirmed printer PRN-07, replaced one black toner, and the test print passed. Please prepare the service report.',
    facts: [['Printer', 'PRN-07'], ['Replacement', 'One black toner'], ['Test print', 'Passed']],
  },
  'CP-03': {
    name: 'Merchant replenishment',
    story: 'The kirana has 8 kg of sugar on the shelf. Place a replenishment request for tomorrow.',
    example: 'Order thirty kilograms of sugar for tomorrow from the demo supplier.',
    facts: [['Product', 'Sugar'], ['On hand', '8 kg'], ['Order quantity', '30 kg'], ['Delivery', 'Tomorrow, India time']],
  },
  'CP-04': {
    name: 'Dispatch hub',
    story: 'You are at dispatch before the route starts. Ask for the available jobs, then choose the next stop.',
    example: 'Which jobs are on my route from the dispatch hub?',
    facts: [['Assignment', 'Route briefing'], ['Finish', 'Choose a job after the briefing']],
  },
}

export type GuideTarget = 'CP-01' | 'CP-02' | 'CP-03' | 'question' | 'call' | 'prepare' | 'confirm' | 'admin' | 'ledger'
type GuideInput = { state: State; answered: boolean; admin: boolean; deliveryCall: boolean }
type GuideStep = { title: string; body: string; target: GuideTarget; label: string }

export function nextStep({ state, answered, admin, deliveryCall }: GuideInput): GuideStep {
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
  if (state.preview && deliveryCall) return { title: 'Say “Confirm”', body: 'Listen to the readback. If the cash amount is correct, say “Confirm” on the active call to save the delivery receipt.', target: 'call', label: 'Go to voice agent' }
  if (state.preview) return { title: 'Review and confirm', body: 'Check the readback. Confirm when the displayed update matches what you intended to record.', target: 'confirm', label: 'Find confirmation' }
  if (!answered) return { title: 'Ask what to do here', body: 'Use the question chip for a quick rehearsal, or start a Gemini call and ask “Yahan mujhe kya karna hai?”', target: 'question', label: 'Find the question' }
  if (!state.eligible) return { title: 'Wait for Location verified', body: 'Keep your position inside the inner action area for about six seconds. The current task is available to read while location is checked.', target: 'prepare', label: 'Find the action' }
  return { title: 'Prepare the update', body: 'Use the example below with Gemini or load it into the rehearsal form. Review the fields before preparing a preview.', target: 'prepare', label: 'Find the action' }
}
