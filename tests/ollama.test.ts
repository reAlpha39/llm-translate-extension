// @vitest-environment node
import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { chatBatch, listModels } from '../src/lib/ollama'
import { buildMessages } from '../src/lib/prompt'

let server: http.Server | undefined

function serve(handler: http.RequestListener): Promise<string> {
  server = http.createServer(handler)
  return new Promise((resolve) => {
    server!.listen(0, '127.0.0.1', () => {
      const { port } = server!.address() as { port: number }
      resolve(`http://127.0.0.1:${port}`)
    })
  })
}

afterEach(() => server?.close())

const messages = buildMessages(['hello'], 'es')

describe('chatBatch', () => {
  it('happy path: posts correct body, returns message content', async () => {
    let body = ''
    const endpoint = await serve((req, res) => {
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ message: { role: 'assistant', content: '["hola"]' } }))
      })
    })
    const result = await chatBatch(endpoint, 'llama3.2', messages)
    expect(result).toEqual({ ok: true, content: '["hola"]' })
    const sent = JSON.parse(body)
    expect(sent.model).toBe('llama3.2')
    expect(sent.stream).toBe(false)
    expect(sent.format).toBe('json')
    expect(sent.options.temperature).toBe(0)
    expect(sent.messages).toHaveLength(2)
  })

  it('maps 403 to forbidden (OLLAMA_ORIGINS case)', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 403
      res.end('forbidden')
    })
    const result = await chatBatch(endpoint, 'm', messages)
    expect(result).toEqual({ ok: false, error: { kind: 'forbidden', status: 403 } })
  })

  it('maps other HTTP errors with status (model missing → 404)', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 404
      res.end('model not found')
    })
    const result = await chatBatch(endpoint, 'missing', messages)
    expect(result).toEqual({ ok: false, error: { kind: 'http', status: 404 } })
  })

  it('maps connection refused to unreachable', async () => {
    const result = await chatBatch('http://127.0.0.1:1', 'm', messages)
    expect(result).toEqual({ ok: false, error: { kind: 'unreachable' } })
  })

  it('times out and reports timeout', async () => {
    const endpoint = await serve(() => {
      /* never respond */
    })
    const result = await chatBatch(endpoint, 'm', messages, 200)
    expect(result).toEqual({ ok: false, error: { kind: 'timeout' } })
  })

  it('garbage response body is returned raw (parser upstream rejects it)', async () => {
    const endpoint = await serve((_req, res) => res.end('<<<not json>>>'))
    const result = await chatBatch(endpoint, 'm', messages)
    expect(result).toEqual({ ok: false, error: { kind: 'http', status: 200 } })
  })
})

describe('listModels', () => {
  it('returns model names from /api/tags', async () => {
    const endpoint = await serve((req, res) => {
      expect(req.url).toBe('/api/tags')
      res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen3:8b' }] }))
    })
    const result = await listModels(endpoint)
    expect(result).toEqual({ ok: true, models: ['llama3.2:latest', 'qwen3:8b'] })
  })

  it('maps failures like chatBatch', async () => {
    const result = await listModels('http://127.0.0.1:1')
    expect(result).toEqual({ ok: false, error: { kind: 'unreachable' } })
  })
})
