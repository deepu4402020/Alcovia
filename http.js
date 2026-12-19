import {createServer} from 'node:http'
import {catalog, fail, ToolError} from './catalog.js'
import {createService} from './service.js'

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 65536) fail('invalid_request', 'Request exceeds 64 KiB.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    fail('invalid_request', 'Expected a JSON object.')
  }
}

export function server(logPath) {
  const service = createService(logPath)
  return createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    const send = result => res.end(JSON.stringify(result))
    try {
      if (req.method === 'GET' && req.url === '/tools') return send(catalog)
      if (req.method === 'POST' && req.url === '/reset') {
        service.reset()
        return send({ok: true, data: {}})
      }
      const match = /^\/tools\/([a-z_]+)$/.exec(req.url)
      if (req.method !== 'POST' || !match) fail('not_found', 'Unknown endpoint.')
      const data = service.call(match[1], await readBody(req))
      send({ok: true, data})
    } catch (e) {
      if (e instanceof ToolError) return send({ok: false, error: {code: e.code, message: e.message}})
      res.statusCode = 500
      console.error('Service failure:', e.code ?? e.name)
      send({ok: false, error: {code: 'invalid_request', message: 'Unable to complete request. Check service state.'}})
    }
  })
}
