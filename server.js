/**
 * dsh-bash-alias — 宿主侧 HTTP 路由（给插件详情页的设置面板用）。
 *
 * 端点：
 *   GET  /plugins/dsh-bash-alias/config   读当前生效值 + 默认值 + 可选工具
 *   POST /plugins/dsh-bash-alias/config   保存 hideOfficial（走 configEditor）
 *
 * 所有 POST 要求 loopback 来源 + 一次性 token（与 dsh-reload-and-restart 一致）。
 */

/** 路由前缀。客户端按这个前缀拼接端点。 */
export const ROUTE_PREFIX = '/plugins/dsh-bash-alias'

/** 可隐藏的官方工具（即配置里 hideOfficial 允许的取值）及其 OPS 替代。 */
export const HIDE_CHOICES = [
  { id: 'read', label: '原生 read', ops: 'ops_inspect_local_file' },
  { id: 'glob', label: '原生 glob', ops: 'ops_glob' },
  { id: 'grep', label: '原生 grep', ops: 'ops_grep' },
]

/** 出厂默认：全部隐藏（OPS 当主）。 */
export const DEFAULT_HIDE = HIDE_CHOICES.map((c) => c.id)

/** 归一化 hideOfficial：true / false / 数组 / 缺省。 */
export function normalizeHideOfficial(value) {
  if (value === undefined || value === null || value === true) return [...DEFAULT_HIDE]
  if (value === false) return []
  if (Array.isArray(value)) return value.filter((n) => DEFAULT_HIDE.includes(n))
  return [...DEFAULT_HIDE]
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (value) => {
      if (!done) {
        done = true
        resolve(value)
      }
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > 1 << 20) {
        req.destroy()
        finish('')
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => finish(''))
  })
}

/** 只接受环回地址发起的请求。 */
function loopbackHost(host) {
  if (typeof host !== 'string' || host === '') return false
  const name = host.split(':')[0].toLowerCase()
  return name === '127.0.0.1' || name === 'localhost' || name === '[::1]' || name === '::1'
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/**
 * 注册路由。ctx 需已 inject webServer / configEditor。
 *
 * @param {object} ctx   作用域上下文（带 webServer、configEditor）
 * @param {object} state  { getHide(), setHide(next), savePluginConfig(patch), logger }
 */
export function registerRoutes(ctx, state) {
  const webServer = ctx.get?.('webServer')
  if (!webServer || typeof webServer.register !== 'function') {
    state.logger?.('[dsh-bash-alias] webServer 不可用，设置页面板不注册')
    return
  }

  const path = `${ROUTE_PREFIX}/config`
  const listener = async (req, res) => {
    try {
      const host = req.headers.host
      if (!loopbackHost(host)) {
        sendJson(res, 403, { ok: false, error: { code: 'not-loopback', message: 'loopback only' } })
        return
      }
      if (req.method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          token: state.token,
          values: { hideOfficial: state.getHide() },
          defaults: { hideOfficial: [...DEFAULT_HIDE] },
          choices: HIDE_CHOICES,
        })
        return
      }
      if (req.method === 'POST') {
        const origin = req.headers.origin
        if (origin !== undefined && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(origin))) {
          sendJson(res, 403, { ok: false, error: { code: 'bad-origin', message: 'loopback origin only' } })
          return
        }
        const provided = req.headers['x-dsh-bash-alias-key']
        if ((Array.isArray(provided) ? provided[0] : provided) !== state.token) {
          sendJson(res, 403, { ok: false, error: { code: 'bad-token', message: 'stale action token' } })
          return
        }
        const raw = await readBody(req)
        let body
        try {
          body = raw === '' ? {} : JSON.parse(raw)
        } catch {
          sendJson(res, 400, { ok: false, error: { code: 'bad-json', message: '请求内容不是合法 JSON' } })
          return
        }
        let next
        if (body.hideOfficial === undefined) {
          next = undefined
        } else if (body.hideOfficial === true || body.hideOfficial === false) {
          next = body.hideOfficial ? [...DEFAULT_HIDE] : []
        } else if (Array.isArray(body.hideOfficial)) {
          next = body.hideOfficial.filter((n) => DEFAULT_HIDE.includes(n))
        } else {
          sendJson(res, 400, { ok: false, error: { code: 'bad-value', message: 'hideOfficial 必须是布尔值或工具名数组' } })
          return
        }
        const saved = await state.savePluginConfig(next === undefined ? {} : { hideOfficial: next })
        if (!saved.ok) {
          sendJson(res, 500, { ok: false, error: { code: 'save-failed', message: saved.error } })
          return
        }
        if (next !== undefined) state.setHide(next)
        sendJson(res, 200, {
          ok: true,
          token: state.token,
          values: { hideOfficial: state.getHide() },
          defaults: { hideOfficial: [...DEFAULT_HIDE] },
          choices: HIDE_CHOICES,
        })
        return
      }
      sendJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET / POST only' } })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: { code: 'internal-error', message: error?.message ?? String(error) } })
    }
  }

  const dispose = webServer.register({ kind: 'exact', path, handler: listener })
  state.logger?.(`[dsh-bash-alias] route GET/POST ${path}`)
  state.disposers?.push(typeof dispose === 'function' ? dispose : () => {})
}
