/**
 * dsh-bash-alias — 把 `bash` 工具调用转发到 dsh-ops 的 `ops_bash`。
 *
 * 背景：dsh-ops 0.5.8 在 Windows 上发布的唯一 Bash 工具名是 `ops_bash`
 * （lib/shells/constants.js: BASH_TOOL_NAME = `publicToolName('bash')` = "ops_bash"），
 * 没有 `bash` 别名（docs/troubleshooting.md 明确说明）。模型若按常见习惯调用 `bash`，
 * 宿主在调度前就返回 `Error: unknown tool "bash"`，调用根本到不了 OPS。
 *
 * 做法：用官方 `tools.register` 在 profile 根作用域注册一个名为 `bash` 的薄封装工具。
 * 每次调用通过 `tools.execute()` 走宿主标准管线转发给 `ops_bash`：
 *   - 审批、沙箱、guard、超时、输出渲染全部沿用 `ops_bash` 自己的逻辑；
 *   - 转发时保留 agent / signal；不把外层 toolStep 传给转发调用（外层步骤只声明了
 *     `bash`，若带上它，宿主会因 `ops_bash` 不在本步声明里而返回 UNKNOWN_TOOL）；
 *   - 参数原样透传，不做二次校验。
 *
 * 不修改、不隐藏、不替换 `ops_bash`；两个名字并存，`ops_bash` 仍可直接调用。
 */

export const name = 'dsh-bash-alias'

export const inject = ['tools']

/** dsh-ops 发布的 Bash 工具名。 */
const TARGET = 'ops_bash'

/** 模型常叫错的名字，也是本插件注册的工具名。 */
const ALIAS = 'bash'

/** 与 ops_bash 一致的参数表（宽松声明，真正的校验由 ops_bash 做）。 */
const PARAMETERS = {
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
}

/** 输出 schema：任意对象都由 ops_bash 自己校验与渲染。 */
const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }

/** 从 tools.execute 的一批结果里取第一个结果并转成工具返回值。 */
function resultOf(batch) {
  const first = Array.isArray(batch?.results) ? batch.results[0] : undefined
  if (first === undefined) return undefined
  const result = first.result
  if (result?.isError) {
    const message = (result.content ?? [])
      .map((block) => (block?.type === 'text' ? block.text : ''))
      .filter(Boolean)
      .join('\n')
    throw new Error(message || `${TARGET} returned an error`)
  }
  return result?.value !== undefined ? result.value : result
}

/**
 * 插件入口。
 * @param {Record<string, unknown>} ctx - Cordis 上下文
 */
export function apply(ctx) {
  ctx.inject(['tools'], (toolsCtx) => {
    const tools = toolsCtx.get('tools')
    if (tools === undefined || typeof tools.register !== 'function') {
      toolsCtx.logger?.warn?.('dsh-bash-alias: tools 服务不可用，bash 别名未注册')
      return
    }

    const definition = {
      name: ALIAS,
      description:
        'Alias of ops_bash. Execute a Bash command in a fresh non-login shell. '
        + 'Arguments, approvals, sandbox and output are handled by ops_bash; '
        + 'prefer calling ops_bash directly.',
      parameters: PARAMETERS,
      output: {
        schema: OUTPUT_SCHEMA,
        render(_args, value) {
          if (typeof value === 'string') return [{ type: 'text', text: value }]
          return [{ type: 'text', text: JSON.stringify(value ?? {}, null, 2) }]
        },
      },
      async execute(args, exec) {
        // 目标工具必须存在；否则给出可读提示，不静默成功。
        const target = tools.get(TARGET, exec?.agent)
        if (target === undefined) {
          throw new Error(
            `bash → ${TARGET}: ${TARGET} is not available for this session; `
            + 'make sure the dsh-ops plugin is enabled for this preset.',
          )
        }

        const forwarded = {
          ...args,
          ...(typeof args?.description === 'string' && args.description.trim() !== ''
            ? {}
            : { description: 'Run bash command via ops_bash' }),
        }
        const batch = await tools.execute({
          calls: [
            {
              id: exec.callId,
              name: TARGET,
              arguments: JSON.stringify(forwarded),
            },
          ],
          signal: exec.signal,
          ...(exec.agent !== undefined ? { agent: exec.agent } : {}),
        })
        return resultOf(batch)
      },
    }

    toolsCtx.effect(() => tools.register(definition), 'dsh-bash-alias: register bash alias')
  })
}
