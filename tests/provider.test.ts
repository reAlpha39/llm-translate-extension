// @vitest-environment node
import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { chatBatch, DEFAULT_TIMEOUT_MS, listModels } from '../src/lib/provider'
import { buildMessages, DEFAULT_PROMPT_TEMPLATE } from '../src/lib/prompt'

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

const messages = buildMessages(['hello'], 'es', DEFAULT_PROMPT_TEMPLATE)

describe('chatBatch', () => {
  it('happy path: posts OpenAI body to /v1/chat/completions, returns choices content', async () => {
    let body = ''
    let url = ''
    let auth: string | undefined
    const endpoint = await serve((req, res) => {
      url = req.url ?? ''
      auth = req.headers.authorization
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '["hola"]' } }] }))
      })
    })
    const result = await chatBatch(endpoint, 'llama3.2', messages)
    expect(result).toEqual({ ok: true, content: '["hola"]' })
    expect(url).toBe('/v1/chat/completions')
    expect(auth).toBeUndefined() // no key → no Authorization header
    const sent = JSON.parse(body)
    expect(sent.model).toBe('llama3.2')
    expect(sent.stream).toBe(false)
    expect(sent.temperature).toBe(0)
    // No response_format: LM Studio rejects {type:'json_object'} with HTTP 400
    // ("must be 'json_schema' or 'text'"), and no single value is portable across
    // OpenAI/Ollama/LM Studio/hosted. The prompt + parseResponse + corrective retry
    // enforce the JSON array instead.
    expect(sent.response_format).toBeUndefined()
    expect(sent.messages).toHaveLength(1) // Hy-MT2 single-turn prompt: one user message, no system
    expect(sent.messages[0].role).toBe('user')
  })

  it('sends Authorization: Bearer when an apiKey is given', async () => {
    let auth: string | undefined
    const endpoint = await serve((req, res) => {
      auth = req.headers.authorization
      res.end(JSON.stringify({ choices: [{ message: { content: '["x"]' } }] }))
    })
    await chatBatch(endpoint, 'm', messages, 'sk-secret')
    expect(auth).toBe('Bearer sk-secret')
  })

  it('maps 401 to forbidden (bad/missing key)', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 401
      res.end('unauthorized')
    })
    expect(await chatBatch(endpoint, 'm', messages)).toEqual({ ok: false, error: { kind: 'forbidden', status: 401 } })
  })

  it('maps 403 to forbidden', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 403
      res.end('forbidden')
    })
    expect(await chatBatch(endpoint, 'm', messages)).toEqual({ ok: false, error: { kind: 'forbidden', status: 403 } })
  })

  it('maps other HTTP errors with status and surfaces the response body (model missing → 404)', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 404
      res.end('model not found')
    })
    expect(await chatBatch(endpoint, 'missing', messages)).toEqual({
      ok: false,
      error: { kind: 'http', status: 404, detail: 'model not found' },
    })
  })

  it("surfaces the provider's error message from an HTTP-error body", async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 400
      res.end('{"error":{"message":"model not loaded"}}')
    })
    const result = await chatBatch(endpoint, 'm', messages)
    expect(result).toMatchObject({ ok: false, error: { kind: 'http', status: 400 } })
    expect((result as { error: { detail: string } }).error.detail).toContain('model not loaded')
  })

  it('reduces an HTML error page to its gist (Express-style 500)', async () => {
    const endpoint = await serve((_req, res) => {
      res.statusCode = 500
      res.setHeader('content-type', 'text/html')
      res.end(
        '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>Internal Server Error</pre>\n</body>\n</html>\n',
      )
    })
    expect(await chatBatch(endpoint, 'hy-mt2-1.8b@q4_k_m', messages)).toEqual({
      ok: false,
      error: { kind: 'http', status: 500, detail: 'Internal Server Error' },
    })
  })

  it('maps connection refused to unreachable', async () => {
    expect(await chatBatch('http://127.0.0.1:1', 'm', messages)).toEqual({ ok: false, error: { kind: 'unreachable' } })
  })

  it('times out and reports timeout', async () => {
    const endpoint = await serve(() => {
      /* never respond */
    })
    expect(await chatBatch(endpoint, 'm', messages, undefined, 200)).toEqual({ ok: false, error: { kind: 'timeout' } })
  })

  it('merges extraParams into the body; temperature is overridable', async () => {
    let body = ''
    const endpoint = await serve((req, res) => {
      req.on('data', (c) => (body += c))
      req.on('end', () => res.end(JSON.stringify({ choices: [{ message: { content: '["hola"]' } }] })))
    })
    await chatBatch(endpoint, 'm', messages, undefined, DEFAULT_TIMEOUT_MS, {
      reasoning_effort: 'low',
      temperature: 0.7,
    })
    const sent = JSON.parse(body)
    expect(sent.reasoning_effort).toBe('low')
    expect(sent.temperature).toBe(0.7) // user override wins over the default 0
  })

  it('never lets extraParams override model, messages, or stream', async () => {
    let body = ''
    const endpoint = await serve((req, res) => {
      req.on('data', (c) => (body += c))
      req.on('end', () => res.end(JSON.stringify({ choices: [{ message: { content: '["x"]' } }] })))
    })
    await chatBatch(endpoint, 'real-model', messages, undefined, DEFAULT_TIMEOUT_MS, {
      model: 'evil',
      messages: [{ role: 'user', content: 'evil' }],
      stream: true,
    })
    const sent = JSON.parse(body)
    expect(sent.model).toBe('real-model')
    expect(sent.stream).toBe(false)
    expect(sent.messages).toHaveLength(1)
    expect(sent.messages[0].content).not.toBe('evil')
  })

  it('non-JSON 2xx body → bad-response with the raw body snippet (e.g. an SSE stream or error page)', async () => {
    const endpoint = await serve((_req, res) => res.end('data: {"choices":[]}\n\ndata: [DONE]\n\n'))
    const result = await chatBatch(endpoint, 'm', messages)
    expect(result).toMatchObject({ ok: false, error: { kind: 'bad-response', status: 200 } })
    const { detail } = (result as { error: { detail: string } }).error
    expect(detail).toContain('response was not JSON')
    expect(detail).toContain('data:') // the actual body is shown, revealing it was an SSE stream
  })

  it('non-string choices content → bad-response naming the shape', async () => {
    const endpoint = await serve((_req, res) => res.end(JSON.stringify({ choices: [{ message: { content: 42 } }] })))
    expect(await chatBatch(endpoint, 'm', messages)).toEqual({
      ok: false,
      error: { kind: 'bad-response', status: 200, detail: 'message.content is number (message keys: content)' },
    })
  })

  it('content:null (reasoning-style model like hy3) → bad-response naming content:null and the other message keys', async () => {
    const endpoint = await serve((_req, res) =>
      res.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: null, reasoning_content: 'thinking…' } }],
        }),
      ),
    )
    const result = await chatBatch(endpoint, 'tencent/hy3-preview', messages)
    expect(result).toMatchObject({ ok: false, error: { kind: 'bad-response', status: 200 } })
    const { detail } = (result as { error: { detail: string } }).error
    expect(detail).toContain('message.content is null')
    expect(detail).toContain('reasoning_content') // reveals where the text actually went
  })
})

describe('listModels', () => {
  it('returns model ids from /v1/models', async () => {
    const endpoint = await serve((req, res) => {
      expect(req.url).toBe('/v1/models')
      res.end(JSON.stringify({ data: [{ id: 'llama3.2:latest' }, { id: 'qwen3:8b' }] }))
    })
    expect(await listModels(endpoint)).toEqual({ ok: true, models: ['llama3.2:latest', 'qwen3:8b'] })
  })

  it('sends Authorization: Bearer when an apiKey is given', async () => {
    let auth: string | undefined
    const endpoint = await serve((req, res) => {
      auth = req.headers.authorization
      res.end(JSON.stringify({ data: [] }))
    })
    await listModels(endpoint, 'sk-secret')
    expect(auth).toBe('Bearer sk-secret')
  })

  it('non-array data → bad-response with the body snippet', async () => {
    const endpoint = await serve((_req, res) => res.end(JSON.stringify({ data: 'nope' })))
    expect(await listModels(endpoint)).toEqual({
      ok: false,
      error: { kind: 'bad-response', status: 200, detail: 'no data[] array in /v1/models: {"data":"nope"}' },
    })
  })

  it('maps failures like chatBatch', async () => {
    expect(await listModels('http://127.0.0.1:1')).toEqual({ ok: false, error: { kind: 'unreachable' } })
  })
})
