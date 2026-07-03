import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { startStubOllama } from './stub-ollama.mjs'

export default async function globalSetup() {
  const stub = await startStubOllama(11434)

  const fixtures = http.createServer(async (req, res) => {
    try {
      const file = path.join(process.cwd(), 'e2e/fixtures', path.basename(new URL(req.url, 'http://x').pathname))
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await readFile(file))
    } catch {
      res.statusCode = 404
      res.end()
    }
  })
  await new Promise((resolve) => fixtures.listen(8123, '127.0.0.1', resolve))

  globalThis.__llmtServers = { stub, fixtures }
}
