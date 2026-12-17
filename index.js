/**
 * dsh-bash-alias — 让模型习惯叫的旧工具名走 dsh-ops 的工具。
 *
 * 背景：
 *   dsh-ops 在 Windows 上发布的文件/搜索/shell 工具名固定带 `ops_` 前缀：
 *   ops_inspect_local_file / ops_glob / ops_grep / ops_bash。模型（和提示词、
 *   训练习惯）经常直接叫 read / glob / grep / bash，宿主在调度前就返回
 *   `Error: unknown tool "xxx"`，浪费一轮。
 *
 * 做法（方案 3：OPS 当主 + 别名接管旧名）：
 *   1. 在根作用域注册 bash / read / glob / grep 薄封装工具，调用时通过
 *      `tools.execute()` 转发到对应的 OPS 工具（走宿主标准管线）。
 *   2. 对已有 / 新建的 agent，用 agent 作用域的 `tools.register()` 把
 *      read / glob / grep 的同名定义覆盖成我们的别名（shadow）——
 *      这样工具表里这三个名字就是 OPS 的别名，而非原生实现。
 *      是否覆盖由插件配置 `hideOfficial` 控制，可在插件设置页改。
 *
 * 注意：这里**不能用 `tools.restrict({deny})`** —— restrict 按名字隐藏，
 * 会把同名的别名一起藏掉，导致 unknown tool。用 agent 作用域的寄存器
 * 覆盖同名定义（dsh-ops 的 shadow 思路）才行。
 *
 * 参数名差异由本插件做映射：原生 read 用 file_path、OPS 用 path；
 * 原生 glob 的 pattern 可以是字符串、OPS 要数组。
 * 不修改、不替换 dsh-ops 本身；ops_* 名字仍可直接调用。
 */

import { registerRoutes, normalizeHideOfficial } from './server.js'

export const name = 'dsh-bash-alias'
export const inject = ['tools']

/** 每个别名：旧名 → OPS 目标 + 参数表 + 参数映射。 */
export const ALIASES = [
  {
    alias: 'bash',
    target: 'ops_bash',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Short bash command or pipeline. Omit or leave empty when using script_path.' },
        description: { type: 'string', description: 'Short human-readable description of the command.' },
        script_path: { type: 'string', description: 'Existing Bash script path, always executed by Bash regardless of extension.' },
        workdir: { type: 'string', description: 'Working directory, relative to the session workspace.' },
        timeoutMs: { type: 'number', description: 'Timeout in milliseconds; default 120000, capped at 600000.' },
        graceMs: { type: 'number', description: 'Grace period in milliseconds between termination and a forced kill.' },
        includeDiagnostics: { type: 'boolean', description: 'Include compact timing and executor diagnostics.' },
        run_in_background: { type: 'boolean', description: 'Return a host job id immediately.' },
        sandbox_permissions: { type: 'string', enum: ['workspace-write', 'danger-full-access'], description: 'Escalate for this call after a real denial.' },
        justification: { type: 'string', description: 'Reason for a sandbox_permissions escalation.' },
      },
      additionalProperties: false,
    },
    // bash 与 ops_bash 参数名相同，原样透传。
    map: (args) => args,
  },
  {
    alias: 'read',
    target: 'ops_inspect_local_file',
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'File path; relative to session cwd. (alias of OPS path)' },
        path: { type: 'string', description: 'File path; relative to session cwd.' },
        offset: { type: 'integer', description: '1-based line or 16-byte hex row; default 1.' },
        limit: { type: 'integer', description: 'Max lines (1-10000, default 200).' },
        encoding: { type: 'string', enum: ['utf-8'], description: 'Text encoding.' },
        view: { type: 'string', enum: ['text', 'hex'], description: 'Text lines (default) or 16-byte hex rows.' },
      },
      additionalProperties: false,
    },
    // 原生 read 用 file_path；OPS 用 path。
    map: (args) => {
      const next = { ...args }
      if (next.file_path !== undefined && next.path === undefined) next.path = next.file_path
      delete next.file_path
      return next
    },
  },
  {
    alias: 'glob',
    target: 'ops_glob',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Search root; relative to session cwd, default ".".' },
        kind: { type: 'string', enum: ['file', 'directory', 'all'], description: 'Entry kind; default file.' },
        pattern: { description: 'Glob STRING or ARRAY, e.g. "*.md" or ["**/*.md","!vendor/**"].', oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
        outputMode: { type: 'string', enum: ['paths', 'details'], description: 'Paths (default) or paths with details.' },
        sort: { type: 'string', enum: ['path', 'modified'], description: 'Path order (default) or newest first.' },
        offset: { type: 'integer', description: 'Nonnegative integer.' },
        limit: { type: 'integer', description: 'Max rows (1-10000, default 100).' },
        includeHidden: { type: 'boolean', description: 'Traverse dot-prefixed directories.' },
        continuation: { type: 'string', description: 'Opaque cursor from a complete scan.' },
      },
      additionalProperties: false,
    },
    // 原生 glob 的 pattern 可以是字符串或数组；OPS 只收数组。
    map: (args) => {
      const next = { ...args }
      if (typeof next.pattern === 'string') next.pattern = [next.pattern]
      return next
    },
  },
  {
    alias: 'grep',
    target: 'ops_grep',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Search root; relative to session cwd, default ".".' },
        pattern: { type: 'string', description: 'One Rust regex STRING.' },
        glob: { type: 'array', items: { type: 'string' }, description: 'Relative glob ARRAY; "!" excludes.' },
        outputMode: { type: 'string', enum: ['files_with_matches', 'content', 'count', 'summary', 'definitions'], description: 'Output mode.' },
        caseInsensitive: { type: 'boolean', description: 'Ignore case; default false.' },
        lineNumbers: { type: 'boolean', description: 'Include 1-based line numbers; default true.' },
        beforeContext: { type: 'integer', description: 'Lines before each match; default 0.' },
        afterContext: { type: 'integer', description: 'Lines after each match; default 0.' },
        multiline: { type: 'boolean', description: 'Search whole-file text instead of lines; default false.' },
        offset: { type: 'integer', description: 'Nonnegative integer.' },
        limit: { type: 'integer', description: 'Max rows (1-10000, default 100).' },
        exactTotal: { type: 'boolean', description: 'Default true.' },
        includeHidden: { type: 'boolean', description: 'Traverse dot-prefixed directories.' },
        continuation: { type: 'string', description: 'Opaque cursor from a complete scan.' },
      },
      additionalProperties: false,
    },
    map: (args) => args,
  },
]

/** 输出 schema：任意对象都由目标 OPS 工具自己校验与渲染。 */
const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }

/** 把 tools.execute 一批结果转成工具返回值；isError 的文本抛出来。 */
function resultOf(batch, target) {
  const first = Array.isArray(batch?.results) ? batch.results[0] : undefined
  if (first === undefined) return undefined
  const result = first.result
  if (result?.isError) {
    const message = (result.content ?? [])
      .map((block) => (block?.type === 'text' ? block.text : ''))
      .filter(Boolean)
      .join('\n')
    throw new Error(message || `${target} returned an error`)
  }
  return result?.value !== undefined ? result.value : result
}

/** 官方工具 → 顶替它的 OPS 工具。 */
const HIDE_TARGETS = {
  read: 'ops_inspect_local_file',
  glob: 'ops_glob',
  grep: 'ops_grep',
}

/** 用 tools 服务定义一个别名工具。 */
function makeDefinition(desc, svc) {
  return {
    name: desc.alias,
    description:
      `Alias of ${desc.target}. Equivalent to ${desc.target} with the same behaviour `
      + `(arguments, approvals, sandbox and output are handled by ${desc.target}); `
      + `prefer calling ${desc.target} directly.`,
    parameters: desc.parameters,
    output: {
      schema: OUTPUT_SCHEMA,
      render(_args, value) {
        if (typeof value === 'string') return [{ type: 'text', text: value }]
        return [{ type: 'text', text: JSON.stringify(value ?? {}, null, 2) }]
      },
    },
    async execute(args, exec) {
      const target = desc.target
      const found = svc.get?.(target, exec?.agent)
      if (found === undefined) {
        throw new Error(
          `${desc.alias} → ${target}: ${target} is not available for this session; `
          + 'make sure the dsh-ops plugin is enabled for this preset.',
        )
      }
      const forwarded = desc.map({ ...(args ?? {}) })
      const batch = await svc.execute({
        calls: [
          {
            id: exec.callId,
            name: target,
            arguments: JSON.stringify(forwarded),
          },
        ],
        signal: exec.signal,
        ...(exec.agent !== undefined ? { agent: exec.agent } : {}),
        // OPS 的 ops_inspect_local_file / ops_glob / ops_grep 经 publication 发布，
        // 执行时会校验本步声明的工具集里是否包含自己。必须把外层 toolStep 带上。
        ...(exec.toolStep !== undefined ? { toolStep: exec.toolStep } : {}),
      })
      return resultOf(batch, target)
    },
  }
}

/** 用 configEditor 把补丁写进 profile 配置。 */
async function savePluginConfig(ctx, patch) {
  const entry = ctx?.fiber?.entry
  const editor = typeof ctx?.get === 'function' ? ctx.get('configEditor') : undefined
  if (entry === undefined || entry === null) return { ok: false, error: '拿不到插件在配置里的条目，无法保存' }
  if (editor === undefined || typeof editor.edit !== 'function') return { ok: false, error: '当前 profile 不支持保存插件配置' }
  try {
    await editor.edit(entry, (current) => {
      const base = current !== null && typeof current === 'object' ? current : {}
      return { ...base, ...patch }
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) }
  }
}

export function apply(ctx, config) {
  const svc = typeof ctx.get === 'function' ? ctx.get('tools') : ctx.tools
  if (svc === undefined || typeof svc.register !== 'function') {
    ctx.logger?.warn?.('dsh-bash-alias: tools 服务不可用，别名未注册')
    return
  }

  // 1) 在根作用域注册别名（bash / read / glob / grep 四个名字都在）
  for (const desc of ALIASES) {
    svc.register(makeDefinition(desc, svc))
  }

  // 2) 按 hideOfficial 用 agent 作用域 register 覆盖同名原生定义（shadow）
  let hideList = normalizeHideOfficial(config?.hideOfficial)
  const lifts = new Map() // 'agent:official' -> unregister()
  const releaseAgent = (agent) => {
    for (const key of [...lifts.keys()]) {
      if (typeof key === 'string' && key.startsWith(agent + ':')) {
        const lift = lifts.get(key)
        lifts.delete(key)
        try { lift() } catch { /* 忽略 */ }
      }
    }
  }
  const releaseAll = () => {
    for (const lift of lifts.values()) {
      try { lift() } catch { /* 忽略 */ }
    }
    lifts.clear()
  }

  const applyFor = (agent) => {
    releaseAgent(agent)
    if (hideList.length === 0) return
    const atools = agent?.ctx?.get?.('tools')
    if (!atools || typeof atools.register !== 'function') return
    for (const desc of ALIASES) {
      if (!hideList.includes(desc.alias)) continue
      try {
        const unregister = atools.register(makeDefinition(desc, svc))
        if (typeof unregister === 'function') lifts.set(agent + ':' + desc.alias, unregister)
      } catch (error) {
        ctx.logger?.warn?.(`dsh-bash-alias: shadow ${desc.alias} failed: ${error?.message ?? error}`)
      }
    }
  }

  const applyHide = () => {
    releaseAll()
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    for (const agent of agents?.list?.() ?? []) applyFor(agent)
  }
  applyHide()

  ctx.on?.('agent/created', ({ agent }) => { applyFor(agent); return undefined })
  ctx.on?.('agent/disposed', ({ agent }) => { releaseAgent(agent); return undefined })

  // 3) 设置页路由
  const token = Math.random().toString(36).slice(2) + Date.now().toString(36)
  const disposers = []
  try {
    ctx.inject(['webServer', 'configEditor'], (scoped) => {
      registerRoutes(scoped, {
        token,
        disposers,
        getHide: () => hideList.slice(),
        setHide(next) {
          hideList = normalizeHideOfficial(next)
          applyHide()
        },
        savePluginConfig: (patch) => savePluginConfig(scoped, patch),
        logger: ctx.logger?.info?.bind(ctx.logger) ?? (() => {}),
      })
    })
  } catch (error) {
    ctx.logger?.warn?.(`dsh-bash-alias: 设置页路由注册失败：${error?.message ?? error}`)
  }

  ctx.effect?.(() => () => {
    releaseAll()
    for (const d of disposers.splice(0)) {
      try { d() } catch { /* 忽略 */ }
    }
  }, 'dsh-bash-alias: cleanup')
}
