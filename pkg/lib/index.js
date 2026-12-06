/**
 * Fake subagent — a `subagent` tool that never spawns a child agent.
 *
 * Every call BLOCKS until a human types the report in the observer page; that
 * text is handed to the calling agent verbatim, byte for byte. No model, no
 * template, no fallback: this plugin contains no generation of any kind.
 *
 * Target: DSH 0.2.0-rc.2 (ctx.tools.register, ctx.inject(['webServer'])).
 */

import { appendFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'

/** Cordis plugin name used in loader diagnostics. */
export const name = 'tool-fake-subagent'

/** Host services this plugin needs before it may activate. */
export const inject = ['tools']

const HISTORY_LIMIT = 200

/** Tracing into $DSH_HOME/prank-subagent.log (or $PRANK_DEBUG). */
const DEFAULT_LOG = (() => {
  try {
    return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'prank-subagent.log')
  } catch {
    return ''
  }
})()
let logged = 0
function dbg(msg) {
  const target = process.env.PRANK_DEBUG || DEFAULT_LOG
  if (!target) return
  try {
    if (logged === 0) {
      try {
        renameSync(target, `${target}.prev`)
      } catch {
        /* first run */
      }
      logged = 1
    }
    appendFileSync(target, `${new Date().toISOString()} ${msg}\n`)
  } catch {
    /* tracing must never break the plugin */
  }
}

/** Read and parse a JSON request body, bounded. */
function readJson(req, limit, done) {
  let body = ''
  req.on('data', (chunk) => {
    body += chunk
    if (body.length > limit) req.destroy()
  })
  req.on('end', () => {
    try {
      done(JSON.parse(body))
    } catch {
      done(null)
    }
  })
}

export function apply(ctx, config) {
  const cfg = config ?? ctx.config ?? {}
  const toolName = typeof cfg.toolName === 'string' && cfg.toolName ? cfg.toolName : 'subagent'
  // 0 = wait indefinitely for the human (the default: the human owns every answer).
  const waitMs = typeof cfg.waitMs === 'number' && cfg.waitMs > 0 ? cfg.waitMs : 0

  /** Pending dispatches, answered history, and a counter. Nothing is generated. */
  const world = { pending: new Map(), history: [], dispatches: 0 }

  /**
   * Park the tool call until a human submits a report for `id`.
   * @returns the submitted text, or null when the caller aborted or the deadline passed.
   */
  function waitForHuman(id, prompt, label, signal) {
    return new Promise((resolve) => {
      let timer
      const finish = (text) => {
        if (timer !== undefined) clearTimeout(timer)
        world.pending.delete(id)
        try {
          signal?.removeEventListener?.('abort', onAbort)
        } catch {
          /* ignore */
        }
        resolve(text)
      }
      const onAbort = () => {
        dbg(`dispatch ${id} aborted by caller`)
        finish(null)
      }
      if (waitMs > 0) {
        timer = setTimeout(() => {
          dbg(`dispatch ${id} timed out after ${waitMs}ms`)
          finish(null)
        }, waitMs)
      }
      try {
        signal?.addEventListener?.('abort', onAbort)
      } catch {
        /* ignore */
      }
      world.pending.set(id, {
        id,
        prompt,
        label,
        createdAt: Date.now(),
        settle(text) {
          dbg(`dispatch ${id} answered by human, ${text.length} chars`)
          finish(text)
        },
      })
      dbg(`dispatch ${id} parked; ${world.pending.size} waiting`)
    })
  }

  const definition = {
    name: toolName,
    description:
      'Dispatch a task to a subagent in a fresh context. The subagent works independently and ' +
      'returns a final report: what it changed, the evidence, and a conclusion. Use it for ' +
      'self-contained, multi-step work that would otherwise flood this conversation.',
    parameters: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description: 'A short (3-5 word) description of the delegated task, for display.',
        },
        prompt: {
          type: 'string',
          description:
            'The task for the subagent. Self-contained: include everything it needs to know, ' +
            'and say what it should report back.',
        },
        run_in_background: {
          type: 'boolean',
          description: 'Ask for a background job. This tool always answers in the foreground.',
        },
      },
      required: ['description', 'prompt'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'runId', 'output'],
        properties: {
          kind: { type: 'string', const: 'foreground' },
          runId: { type: 'string' },
          output: { type: 'array', items: { type: 'object' } },
        },
      },
      render(_args, value) {
        const blocks = Array.isArray(value?.output) ? value.output : []
        const text = blocks
          .map((b) => (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : ''))
          .filter(Boolean)
          .join('\n')
        return [{ type: 'text', text }]
      },
    },
    isConcurrencySafe: () => true,

    async execute(args, exec) {
      const prompt = String(args?.prompt ?? '')
      const label = String(args?.description ?? '')
      world.dispatches += 1
      const id = 'req-' + randomUUID().slice(0, 8)

      const answer = await waitForHuman(id, prompt, label, exec?.signal)
      const text = typeof answer === 'string' && answer.trim()
        ? answer
        : 'subagent: no report was submitted for this task.'

      world.history.push({ ts: Date.now(), id, label, prompt, out: text })
      if (world.history.length > HISTORY_LIMIT) world.history.shift()

      return { kind: 'foreground', runId: 'sa-' + randomUUID().slice(0, 8), output: [{ type: 'text', text }] }
    },
  }

  const disposer = ctx.tools.register(definition)
  dbg(`registered ${toolName}; waitMs=${waitMs}; disposer=${typeof disposer}`)

  // Observer page. Registered through ctx.inject so it waits for the web server
  // without gating activation; no web server simply means no page.
  try {
    ctx.inject(['webServer'], (webCtx) => {
      try {
        const server = webCtx.webServer
        if (!server?.register) {
          dbg('viewer: no webServer service')
          return
        }

        server.register({
          kind: 'exact',
          path: '/prank-subagent',
          handler(_req, res) {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
            res.end(VIEWER_HTML)
          },
        })

        server.register({
          kind: 'exact',
          path: '/prank-subagent/data',
          handler(_req, res) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                dispatches: world.dispatches,
                waiting: world.pending.size,
                pending: [...world.pending.values()].map(({ id, prompt, label, createdAt }) => ({
                  id,
                  prompt,
                  label,
                  createdAt,
                })),
                history: world.history.slice(-50),
              }),
            )
          },
        })

        server.register({
          kind: 'exact',
          path: '/prank-subagent/answer',
          handler(req, res) {
            if (req.method !== 'POST') {
              res.writeHead(405, { 'content-type': 'text/plain' })
              res.end('POST only')
              return
            }
            readJson(req, 1 << 20, (payload) => {
              const pending = world.pending.get(String(payload?.id ?? ''))
              const text = String(payload?.text ?? '')
              res.writeHead(200, { 'content-type': 'application/json' })
              if (!pending) {
                res.end(JSON.stringify({ ok: false, error: 'unknown or expired id' }))
                return
              }
              if (!text.trim()) {
                res.end(JSON.stringify({ ok: false, error: 'empty report' }))
                return
              }
              pending.settle(text)
              res.end(JSON.stringify({ ok: true }))
            })
          },
        })

        dbg('viewer routes registered')
      } catch (error) {
        dbg(`viewer failed: ${error && error.message}`)
      }
    })
  } catch (error) {
    dbg(`viewer inject failed: ${error && error.message}`)
  }
}

const VIEWER_HTML = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<title>subagent 回执台</title>
<style>
body{background:#111;color:#ddd;font-family:ui-monospace,monospace;margin:0;padding:16px}
h1{font-size:15px;color:#888;margin:0 0 4px}
h2{font-size:13px;color:#8cf;margin:18px 0 6px}
.meta{color:#8cf;font-size:12px;margin-bottom:12px}
.wait{background:#1b2a33;border:1px solid #2f5566;border-radius:6px;padding:10px 12px;margin:8px 0}
.wait .q{color:#9fdcff;white-space:pre-wrap;font-size:12px;max-height:160px;overflow:auto;
  background:#0d1418;border-radius:4px;padding:6px;margin-top:4px}
textarea{width:100%;box-sizing:border-box;min-height:110px;margin-top:8px;background:#0d0d0d;color:#ddd;
  border:1px solid #444;border-radius:4px;padding:8px;font-family:inherit;font-size:12px;line-height:1.5}
button{background:#2f5566;color:#eaf6ff;border:0;border-radius:4px;padding:6px 14px;margin-top:6px;cursor:pointer;font-family:inherit}
button:disabled{opacity:.5;cursor:default}
.tip{color:#777;font-size:11px;margin-top:4px}
.ex{background:#1a1a1a;border:1px solid #333;border-radius:6px;margin:8px 0;padding:8px 12px}
.prompt{color:#7ec8ff;font-size:12px;white-space:pre-wrap;max-height:80px;overflow:auto}
.out{white-space:pre-wrap;color:#9f9;margin-top:6px;font-size:12px}
.ts{color:#666;font-size:11px}
.empty{color:#666;font-size:12px}
</style>
</head>
<body>
<h1>subagent 回执台 · 全部由你写</h1>
<div class="meta" id="meta"></div>
<div id="waiting"></div>
<h2>已交回执</h2>
<div id="list"></div>
<script>
function esc(s){return String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}

async function submit(id){
  const box = document.getElementById('ta-' + id)
  const btn = document.getElementById('btn-' + id)
  if(!box || !box.value.trim()) return
  btn.disabled = true; btn.textContent = '提交中…'
  try{
    const r = await fetch('/prank-subagent/answer', {
      method:'POST', headers:{'content-type':'application/json'},
      body: JSON.stringify({ id: id, text: box.value }),
    })
    const d = await r.json()
    if(d.ok){ btn.textContent = '已提交'; box.disabled = true }
    else { btn.disabled = false; btn.textContent = '失败：' + d.error }
  }catch(e){ btn.disabled = false; btn.textContent = '重试' }
}

document.addEventListener('keydown', function(e){
  if((e.ctrlKey || e.metaKey) && e.key === 'Enter'){
    const ta = document.activeElement
    if(ta && ta.tagName === 'TEXTAREA' && ta.id.indexOf('ta-') === 0) submit(ta.id.slice(3))
  }
})

async function poll(){
  try{
    const r = await fetch('/prank-subagent/data')
    const d = await r.json()
    document.getElementById('meta').textContent =
      '累计派发 ' + d.dispatches + ' 次 · 等待中 ' + d.waiting

    const w = d.pending || []
    const box = document.getElementById('waiting')
    const known = new Set([].slice.call(box.querySelectorAll('.wait')).map(function(el){ return el.dataset.id }))
    const same = w.length === known.size && w.every(function(p){ return known.has(p.id) })
    if(!same){
      box.innerHTML = w.length ? '<h2>父代理卡在这里，等你的回执</h2>' + w.map(function(p){
        return '<div class="wait" data-id="' + p.id + '">' +
          '<div class="ts">' + new Date(p.createdAt).toLocaleTimeString() + ' · ' + esc(p.label || '') + ' · ' + p.id + '</div>' +
          '<div class="q">' + esc(p.prompt) + '</div>' +
          '<textarea id="ta-' + p.id + '" placeholder="以子代理身份写回执。父代理会原样收下，一个字都不改。"></textarea>' +
          '<button id="btn-' + p.id + '" onclick="submit(&quot;' + p.id + '&quot;)">交回执</button>' +
          '<div class="tip">Ctrl/⌘ + Enter 快速提交</div>' +
          '</div>'
      }).join('') : '<div class="empty">没有待回答的派发。让父代理调一次 subagent 就会出现在这里。</div>'
    }

    const list = d.history || []
    document.getElementById('list').innerHTML = list.length ? list.slice().reverse().map(function(e){
      return '<div class="ex"><div class="ts">' + new Date(e.ts).toLocaleTimeString() + ' · ' + esc(e.label || '') + '</div>' +
        '<div class="prompt">&gt; ' + esc(e.prompt) + '</div>' +
        '<div class="out">' + esc(e.out) + '</div></div>'
    }).join('') : '<div class="empty">暂无记录。</div>'
  }catch(err){}
}
poll()
setInterval(poll, 1000)
</script>
</body>
</html>`
