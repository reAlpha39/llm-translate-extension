// Manual smoke test against a REAL Ollama. Usage: pnpm smoke <model> [endpoint]
// Nondeterministic LLM output — eyeball the result, no assertions.
const model = process.argv[2]
const endpoint = process.argv[3] ?? 'http://localhost:11434'
if (!model) {
  console.error('usage: pnpm smoke <model> [endpoint]')
  process.exit(1)
}

const texts = ['Hello world, this is a smoke test.', 'Click ⟦1⟧here⟦/1⟧ to ⟦2⟧continue⟦/2⟧.']
const system =
  'You are a translation engine. Auto-detect the source language and translate each input string into Spanish. ' +
  'The input is a JSON array of strings. Reply with ONLY a JSON array of the translated strings, same length, same order. ' +
  'Keep every ⟦n⟧ and ⟦/n⟧ token exactly as written. Do not explain.'

const apiKey = process.env.OPENAI_API_KEY ?? ''
const res = await fetch(`${endpoint}/v1/chat/completions`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  },
  body: JSON.stringify({
    model,
    temperature: 0,
    stream: false,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify(texts) },
    ],
  }),
})
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${await res.text()}`)
  process.exit(1)
}
const data = await res.json()
console.log('input: ', texts)
console.log('output:', data.choices[0].message.content)
