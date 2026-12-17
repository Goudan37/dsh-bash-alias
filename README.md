# dsh-bash-alias

> DeepSeek Harness（DSH）里，模型调用 `bash` / `read` / `glob` / `grep` 报 **`Error: unknown tool`** 时的解决方案：安装本插件后，这些名字会自动转发到 `dsh-ops` 的 `ops_bash` / `ops_inspect_local_file` / `ops_glob` / `ops_grep`，并可在插件详情页的设置面板里选择是否隐藏原生 `read`/`glob`/`grep`。

## 关键字 / Keywords

`unknown tool bash` · `unknown tool "bash"` · `Error: unknown tool` · `dsh-ops` · `ops_bash` · `ops_bash 不存在` · `bash 报错` · `DSH bash 工具` · `DeepSeek Harness bash unknown tool` · `dsh-shell` · `dsh-ops bash alias` · `dsh-ops 别名` · `bash 别名 ops_bash` · `工具名不一致` · `ToolNotFoundError UNKNOWN_TOOL` · `Windows dsh bash` · `模型 调用 bash` · `dsh-bash-alias`

---

## 症状 Symptoms

DSH 会话里模型执行 shell 命令时失败，报错原文之一：

```
Error: unknown tool "bash"
```

```
Error: unknown tool 'bash'
```

```
ToolNotFoundError: unknown tool "bash"  (code: UNKNOWN_TOOL)
```

同时 `ops_bash` 在同一会话里是**可用**的，模型就是习惯性地叫它 `bash`。

**诊断**：`dsh-ops` 在 Windows 上只发布一个 shell 工具，名字固定是 `ops_bash`（`lib/shells/constants.js`：`BASH_TOOL_NAME = publicToolName("bash")`，即 `ops_bash`），**没有 `bash` 别名**；宿主在调度前就返回 `UNKNOWN_TOOL`，请求根本到不了插件。上游文档已明确写"ships exactly one shell tool, named `ops_bash`, there is no `bash` alias"。

相关上游 issue：

- [T-Auto/dsh-ops#897 — 工具名在 bash / ops_bash 之间不一致，调用会报 unknown tool](https://github.com/T-Auto/dsh-ops/issues/897)（已关闭，官方只改了 docs）
- [T-Auto/dsh-ops#1157 — ops_bash 工具描述未包含自身工具名，导致模型回退调用官方 bash 工具](https://github.com/T-Auto/dsh-ops/issues/1157)（open，修复 PR #1198 未合并）

## 修复 Fix（三种，按省事排序）

### ① 安装本插件（一次装好，彻底解决）

```sh
# 方式 A：在 DSH 的 Plugins 页 → Add plugin → 粘贴本仓库地址，或
# 方式 B：命令行（profile 名用 desktop / web / 你的实际 profile）
dsh plugin --profile desktop add github:<你的GitHub用户名>/dsh-bash-alias
```

或者让模型自己装：

```
用 plugin_manager 动作 install_bundle，target 填 dsh-bash-alias 的 GitHub 仓库地址
```

装好后工具列表会出现 **`bash`**，调用它等价于调用 `ops_bash`（审批、沙箱、后台任务、输出全部由 `ops_bash` 原样处理）。

### ② 不改代码，只用提示词约束（最省，但会偶发又叫错）

在本机 `~/.dsh/AGENTS.md` 里加一行：

```
本机 shell 工具名为 ops_bash，不存在 bash 工具；调用 shell 一律用 ops_bash。
```

### ③ 等上游（目前还没修好）

上游 PR [#1198](https://github.com/T-Auto/dsh-ops/pull/1198) 计划把工具名写进 `ops_bash` 描述；**尚未合并**，在合入前模型仍可能叫错。

## 行为 Behavior

- 注册四个别名工具，分别转发到 dsh-ops：

  | 别名 | 转发到 |
  |---|---|
  | `bash` | `ops_bash` |
  | `read` | `ops_inspect_local_file` |
  | `glob` | `ops_glob` |
  | `grep` | `ops_grep` |

- 每次调用经 `tools.execute()` 转发，**审批、沙箱、guard、超时、结果渲染原样走对应 OPS 工具的管线**。
- 参数名映射：`read` 原生用 `file_path`，转发时自动改成 OPS 的 `path`。
- 当前会话没有目标 OPS 工具（如 `dsh-ops` 未启用）时，返回可读错误，不静默成功。
- **隐藏原生工具**：默认隐藏 `read` / `glob` / `grep`（OPS 当主）。在插件详情页的**设置面板**里可逐项开关，保存后由 `tools.restrict({ deny })` 立即生效。也可以改 `cordis.patch.yml` 的 `config.hideOfficial`（`true` 全隐藏 / `false` 全不隐藏 / 数组按名）。
- 两种状态都不报 unknown tool：隐藏开时模型叫 `read` 由别名接住；隐藏关时原生工具与别名并存。
- 不修改、不替换 `dsh-ops` 本身；`ops_*` 名字仍可直接调用。

## 安装 / 卸载

- 安装：`dsh plugin --profile <profile> add <本仓库地址>`，或在 DSH 的 Plugins 页用 **Add plugin**。
- 卸载：在 Plugins 页禁用 / 删除 `dsh-bash-alias`，或 `dsh plugin --profile <profile> remove dsh-bash-alias`。
- 依赖：运行中的 profile 已启用 `dsh-ops`；纯 ESM，无第三方依赖。

## 验证 Validation

```sh
node test-mock.mjs
# 预期：dsh-bash-alias mock test: ALL PASS
```

真实环境：装好后在会话里调用一次 `bash`（如 `echo ok`），应返回 `exitCode 0` 与 stdout；`ops_bash` 仍可单独调用。

## 目录 Files

| 文件 | 作用 |
|---|---|
| `index.js` | 插件入口：注册四个别名并转发；按 `hideOfficial` 隐藏原生工具 |
| `server.js` | 设置页后端：`/plugins/dsh-bash-alias/config` 读写 |
| `client.js` | 设置页面板（`plugins.detail.section` 插槽） |
| `cordis.patch.yml` | bundle patch：插入 `bash-alias` 行 |
| `package.json` | DSH bundle 清单 |
| `locale/zh.json`、`locale/en.json` | 插件市场显示标题与描述 |
| `test-mock.mjs` | 离线行为测试（无宿主依赖） |

## 致谢 Credits

问题由 [T-Auto/dsh-ops#897](https://github.com/T-Auto/dsh-ops/issues/897) 与 [#1157](https://github.com/T-Auto/dsh-ops/issues/1157) 报告；上游 [dsh-ops](https://github.com/T-Auto/dsh-ops)（MIT）的设计是只发布 `ops_bash`。本插件为独立实现，未复制其源码。

## License

MIT
