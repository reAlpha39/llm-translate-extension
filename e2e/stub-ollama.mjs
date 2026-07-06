// Deterministic Ollama stub for E2E: "translates" by prefixing «t» and uppercasing
// text outside ⟦n⟧ tokens. The «t» prefix makes the transform NON-idempotent, so any
// double-translation (e.g. a MutationObserver feedback loop) shows up as «t»«t»… and
// fails assertions instead of hiding behind idempotent uppercasing.
import http from 'node:http'

const TOKEN_SPLIT = /(⟦\/?\d+⟧)/u
const translate = (text) =>
  '«t»' + text.split(TOKEN_SPLIT).map((part) => (TOKEN_SPLIT.test(part) ? part : part.toUpperCase())).join('')

let mode = 'ok' // 'ok' | 'down'

export function startStubOllama(port = 11434) {
  const server = http.createServer((req, res) => {
    if (req.url === '/__config' && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        mode = JSON.parse(body).mode
        res.end('{"ok":true}')
      })
      return
    }
    if (mode === 'down') {
      req.socket.destroy() // looks like connection refused / reset
      return
    }
    if (req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'fake-model:latest' }] }))
      return
    }
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const { messages } = JSON.parse(body)
        const texts = JSON.parse(messages[1].content)
        res.setHeader('content-type', 'application/json')
        res.end(
          JSON.stringify({ choices: [{ message: { role: 'assistant', content: JSON.stringify(texts.map(translate)) } }] }),
        )
      })
      return
    }
    res.statusCode = 404
    res.end()
  })
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)))
}
