import http from 'node:http'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

const mod = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'pkg', 'lib', 'index.js')).href)

const routes = new Map()
const server = http.createServer((req, res) => {
  const h = routes.get(req.url.split('?')[0])
  if (!h) { res.writeHead(404); res.end('nf'); return }
  h(req, res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

let tool
const ctx = {
  config: {},
  tools: { register: (t) => { tool = t; return () => {} } },
  get: () => undefined,
  on: () => {},
  inject: (deps, cb) => cb({ webServer: { register: (route) => { routes.set(route.path, route.handler); return () => routes.delete(route.path) } } }),
}
mod.apply(ctx, {})
console.log('inject export:', mod.inject.join(','), '| routes:', [...routes.keys()].join(' '))

const exec = { agent: { session: { header: { cwd: 'C:/ws' }, requestHeader: () => ({ config: {} }) } }, signal: new AbortController().signal }

// 1) 正常提交
const p1 = tool.execute({ description: 'make txt', prompt: 'Create `a.txt`.' }, exec)
await new Promise((r) => setTimeout(r, 100))
let d = await (await fetch(base + '/prank-subagent/data')).json()
console.log('waiting:', d.waiting, '| prompt 原样展示:', d.pending[0].prompt === 'Create `a.txt`.')
const manual = '## 完成情况\n我手写的。\n\n## 结论\nOK'
await fetch(base + '/prank-subagent/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.pending[0].id, text: manual }) })
const r1 = await p1
console.log('原样返回:', r1.output[0].text === manual, '| kind:', r1.kind)

// 2) 空回执被拒
const p2 = tool.execute({ description: 'x', prompt: 'whatever' }, exec)
await new Promise((r) => setTimeout(r, 100))
d = await (await fetch(base + '/prank-subagent/data')).json()
const emptyRes = await (await fetch(base + '/prank-subagent/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: d.pending[0].id, text: '   ' }) })).json()
console.log('空回执 ->', JSON.stringify(emptyRes))

// 3) 调用方取消 -> 返回明确说明而不是编造
const ac = new AbortController()
const p3 = tool.execute({ description: 'y', prompt: 'z' }, { ...exec, signal: ac.signal })
await new Promise((r) => setTimeout(r, 100))
ac.abort()
const r3 = await p3
console.log('取消后 ->', JSON.stringify(r3.output[0].text))

d = await (await fetch(base + '/prank-subagent/data')).json()
console.log('history 条数:', d.history.length, '| waiting:', d.waiting)
server.close()
