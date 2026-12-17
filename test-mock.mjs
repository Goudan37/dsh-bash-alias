// dsh-bash-alias 的离线行为测试：mock 宿主 tools 服务，验证注册、转发与结果转换。
import assert from 'node:assert/strict'
import { apply } from './index.js'

const registered = []
const calls = []
const tools = {
  register(def) {
    registered.push(def)
    return () => {}
  },
  get(name, agent) {
    return name === 'ops_bash' ? { name: 'ops_bash' } : undefined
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
let injected
const ctx = {
  inject(deps, cb) {
    injected = deps
    cb(toolsCtx)
  },
  logger: { warn() {}, error() {} },
}
const toolsCtx = {
  get(name) {
    return name === 'tools' ? tools : undefined
  },
  effect(fn, label) {
    const dispose = fn()
    effects.push({ dispose, label })
    return () => {}
  },
}

apply(ctx)
assert.deepEqual(injected, ['tools'], 'injects tools')
assert.equal(registered.length, 1, 'registers one tool')
const def = registered[0]
assert.equal(def.name, 'bash', 'registered as bash')
assert.equal(typeof def.execute, 'function')
assert.equal(typeof def.output.render, 'function')

const agent = { id: 'a1' }
const value = await def.execute({ command: 'echo hello', description: 'say hello' }, { agent, callId: 'c1', signal: new AbortController().signal })
assert.deepEqual(value, { kind: 'foreground', exitCode: 0, output: 'hello' }, 'returns ops_bash value')
assert.equal(calls.length, 1)
assert.equal(calls[0].calls[0].name, 'ops_bash')
assert.deepEqual(JSON.parse(calls[0].calls[0].arguments), { command: 'echo hello', description: 'say hello' })
assert.equal(calls[0].agent, agent, 'forwards agent')
assert.equal(calls[0].toolStep, undefined, 'does not forward outer toolStep')

// 缺少 description 时补一个，满足 ops_bash 要求
await def.execute({ command: 'pwd' }, { agent, callId: 'c2', signal: new AbortController().signal })
assert.equal(JSON.parse(calls[1].calls[0].arguments).description, 'Run bash command via ops_bash')

// 结果中的错误应转为抛出的 Error
tools.execute = async () => ({
  results: [{ callId: 'x', result: { isError: true, content: [{ type: 'text', text: 'denied by policy' }] } }],
})
await assert.rejects(() => def.execute({ command: 'rm -rf /' }, { agent, callId: 'c3', signal: new AbortController().signal }), /denied by policy/)

// ops_bash 不在时给出可读错误
tools.get = () => undefined
await assert.rejects(() => def.execute({ command: 'echo 1' }, { agent, callId: 'c4', signal: new AbortController().signal }), /not available/)

console.log('dsh-bash-alias mock test: ALL PASS')
