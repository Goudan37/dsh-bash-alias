// dsh-bash-alias 的离线行为测试：mock 宿主 tools 服务，验证注册、转发、参数映射与 shadow 覆盖。
import assert from 'node:assert/strict'
import { apply } from './index.js'

/** 构造一个最小宿主环境（tools + ctx + agents）。 */
function makeEnv() {
  const registered = []
  const calls = []
  const tools = {
    register(def) {
      registered.push(def)
      return () => {}
    },
    get(name) {
      if (name === 'ops_bash' || name === 'ops_inspect_local_file' || name === 'ops_glob' || name === 'ops_grep') {
        return { name }
      }
      return undefined
    },
    async execute(input) {
      calls.push(input)
      return {
        results: [
          {
            callId: input.calls[0].id,
            result: {
              isError: false,
              content: [{ type: 'text', text: 'ok' }],
              value: { kind: 'foreground', exitCode: 0, output: 'hello' },
            },
          },
        ],
        additionalContexts: [],
        concluded: false,
      }
    },
  }
  const effects = []
  const agent = {
    id: 'a1',
    ctx: {
      get(name) {
        return name === 'tools' ? tools : undefined
      },
    },
  }
  const agents = { list: () => [agent] }
  const handlers = {}
  const ctx = {
    tools,
    get(name) {
      if (name === 'agents') return agents
      if (name === 'tools') return tools
      return undefined
    },
    inject(deps, cb) {
      cb({ get: (n) => (n === 'tools' ? tools : undefined) })
      return undefined
    },
    on(event, fn) {
      handlers[event] = fn
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ dispose, label })
      return () => {}
    },
    logger: { warn() {}, error() {}, info() {} },
  }
  return { ctx, tools, registered, calls, effects, agent, handlers }
}

// --- 基本：根作用域注册四个别名（hideOfficial:false 避免 shadow 干扰）---
{
  const env = makeEnv()
  apply(env.ctx, { hideOfficial: false })
  const names = env.registered.map((d) => d.name).sort()
  assert.deepEqual(names, ['bash', 'glob', 'grep', 'read'])
  for (const def of env.registered) {
    assert.equal(typeof def.execute, 'function')
    assert.equal(typeof def.output.render, 'function')
  }

  const bash = env.registered.find((d) => d.name === 'bash')
  const agent = { id: 'a1' }
  const sig = new AbortController().signal
  const value = await bash.execute({ command: 'echo hello', description: 'say hello' }, { agent, callId: 'c1', signal: sig })
  assert.deepEqual(value, { kind: 'foreground', exitCode: 0, output: 'hello' }, 'returns ops_bash value')
  assert.equal(env.calls[0].calls[0].name, 'ops_bash')
  assert.deepEqual(JSON.parse(env.calls[0].calls[0].arguments), { command: 'echo hello', description: 'say hello' })
  assert.equal(env.calls[0].agent, agent, 'forwards agent')

  // --- read 别名：file_path → path 映射 ---
  const read = env.registered.find((d) => d.name === 'read')
  await read.execute({ file_path: 'D:\\x.txt', offset: 1, limit: 50 }, { agent, callId: 'c2', signal: sig })
  const readCall = env.calls[1]
  assert.equal(readCall.calls[0].name, 'ops_inspect_local_file')
  assert.deepEqual(JSON.parse(readCall.calls[0].arguments), { path: 'D:\\x.txt', offset: 1, limit: 50 })

  // path 原样保留
  await read.execute({ path: 'a.txt' }, { agent, callId: 'c3', signal: sig })
  assert.deepEqual(JSON.parse(env.calls[2].calls[0].arguments), { path: 'a.txt' })

  // --- glob：字符串 pattern 转数组 ---
  const glob = env.registered.find((d) => d.name === 'glob')
  await glob.execute({ pattern: '*.md' }, { agent, callId: 'c4', signal: sig })
  assert.equal(env.calls[3].calls[0].name, 'ops_glob')
  assert.deepEqual(JSON.parse(env.calls[3].calls[0].arguments), { pattern: ['*.md'] })

  // --- grep 转发 ---
  const grep = env.registered.find((d) => d.name === 'grep')
  await grep.execute({ pattern: 'TODO' }, { agent, callId: 'c5', signal: sig })
  assert.equal(env.calls[4].calls[0].name, 'ops_grep')

  // --- toolStep 透传 ---
  const step = { marker: 'step' }
  await read.execute({ path: 'a.txt' }, { agent, callId: 'c5b', signal: sig, toolStep: step })
  assert.equal(env.calls[5].toolStep, step, 'forwards toolStep when present')

  // --- 错误翻译 & 目标缺失 ---
  env.tools.execute = async () => ({
    results: [{ callId: 'x', result: { isError: true, content: [{ type: 'text', text: 'denied by policy' }] } }],
  })
  await assert.rejects(() => bash.execute({ command: 'rm -rf /' }, { agent, callId: 'c6', signal: sig }), /denied by policy/)

  env.tools.get = () => undefined
  await assert.rejects(() => bash.execute({ command: 'echo 1' }, { agent, callId: 'c7', signal: sig }), /not available/)
}

// --- shadow：hideOfficial 默认（未配置）→ 对 agent 的同名 read/glob/grep 再注册（覆盖原生）---
{
  const env = makeEnv()
  apply(env.ctx)
  const shadowed = env.registered.filter((d) => ['read', 'glob', 'grep'].includes(d.name))
  // 3 个根别名（read/glob/grep）+ 3 个 agent 作用域 shadow
  assert.equal(shadowed.length, 3 + 3, 'root aliases + agent-shadowed read/glob/grep')
  assert.ok(shadowed.some((d) => d.name === 'read' && /Alias of ops_inspect_local_file/.test(d.description)))
}

// --- hideOfficial: false → 只根注册 4 个，不做 shadow ---
{
  const env = makeEnv()
  apply(env.ctx, { hideOfficial: false })
  assert.equal(env.registered.length, 4, 'only root aliases when hideOfficial false')
}

// --- hideOfficial: ['read'] → 只 shadow read ---
{
  const env = makeEnv()
  apply(env.ctx, { hideOfficial: ['read'] })
  assert.equal(env.registered.length, 5, '4 root + read shadow')
}

console.log('dsh-bash-alias mock test: ALL PASS')
