/**
 * dsh-bash-alias — 客户端设置面板（插件详情页）。
 *
 * 在 `plugins.detail.section` 槽注册一个面板：列出可隐藏的官方工具
 * （read / glob / grep），逐项勾选后保存。后端是 ./server.js 的
 * /plugins/dsh-bash-alias/config 路由。
 *
 * 参考 dsh-reload-and-restart 的客户端写法：手写浏览器模块、没有构建步骤、
 * React 来自页面自己的模块表。
 */

window.__ModuleLoader__.load({
  id: 'dsh-bash-alias',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports

    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect

    var ROUTE = '/plugins/dsh-bash-alias'
    var ID = 'dsh-bash-alias'
    var DETAIL_SLOT = 'plugins.detail.section'
    var DETAIL_ID = 'dsh-bash-alias-config'

    /* ------------------------------------------------------------------ *
     * 文案
     * ------------------------------------------------------------------ */

    var ERROR_TEXT = {
      'not-loopback': '只接受本机访问',
      'bad-origin': '来源不允许',
      'bad-token': '授权已过期，请刷新页面再试',
      'bad-json': '提交的内容格式不对',
      'bad-value': '填写的值不合法',
      'save-failed': '保存失败',
      'method-not-allowed': '请求方法不支持',
    }

    function humanError(error) {
      if (!error) return '未知错误'
      var code = (error && error.code) || ''
      var mapped = ERROR_TEXT[code]
      var message = (error && error.message) || ''
      return mapped ? mapped + (message && message !== mapped ? '：' + message : '') : message || code || '未知错误'
    }

    /* ------------------------------------------------------------------ *
     * 请求
     * ------------------------------------------------------------------ */

    function fetchConfig() {
      return fetch(ROUTE + '/config', { credentials: 'same-origin' }).then(function (res) {
        if (!res.ok) throw new Error('读取配置失败（HTTP ' + res.status + '）')
        return res.json()
      })
    }

    function postConfig(token, payload) {
      return fetch(ROUTE + '/config', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'x-dsh-bash-alias-key': token,
        },
        body: JSON.stringify(payload === undefined ? {} : payload),
      }).then(function (res) {
        return res.text().then(function (text) {
          var body = null
          try {
            body = text ? JSON.parse(text) : null
          } catch (ignored) {
            body = null
          }
          if (!res.ok || (body && body.ok === false)) {
            throw (body && body.error) || { code: '', message: 'HTTP ' + res.status }
          }
          return body || {}
        })
      })
    }

    /* ------------------------------------------------------------------ *
     * 样式
     * ------------------------------------------------------------------ */

    var s = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '4px 0' },
      title: { fontSize: 14, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      desc: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
      row: { display: 'flex', flexDirection: 'column', gap: '6px' },
      checkRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        fontSize: 13,
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      checkHint: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginLeft: '22px' },
      actions: { display: 'flex', alignItems: 'center', gap: '10px', paddingTop: '4px' },
      save: {
        height: 32,
        padding: '0 16px',
        fontSize: 13,
        borderRadius: 6,
        border: 'none',
        background: 'var(--dsw-alias-label-primary)',
        color: 'var(--dsw-alias-bg-base)',
        cursor: 'pointer',
        font: 'inherit',
      },
      saveDisabled: { opacity: 0.5, cursor: 'default' },
      status: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' },
      statusError: { fontSize: 12, color: 'var(--dsw-alias-label-error, #d94a4a)' },
    }

    /* ------------------------------------------------------------------ *
     * 面板
     * ------------------------------------------------------------------ */

    function SettingsPanel() {
      var configPair = useState(null)
      var config = configPair[0]
      var setConfig = configPair[1]

      var hidePair = useState([])
      var hide = hidePair[0]
      var setHide = hidePair[1]

      var msgPair = useState('')
      var message = msgPair[0]
      var setMessage = msgPair[1]

      var errPair = useState('')
      var error = errPair[0]
      var setError = errPair[1]

      var savingPair = useState(false)
      var saving = savingPair[0]
      var setSaving = savingPair[1]

      function hydrate(next) {
        var values = (next && next.values) || {}
        var list = values.hideOfficial
        setConfig(next)
        setHide(Array.isArray(list) ? list.slice() : [])
      }

      useEffect(function () {
        var alive = true
        fetchConfig()
          .then(function (next) {
            if (alive) hydrate(next)
          })
          .catch(function (e) {
            if (alive) setError(e.message)
          })
        return function () {
          alive = false
        }
      }, [])

      function toggle(id) {
        setHide(function (prev) {
          var next = prev.slice()
          var i = next.indexOf(id)
          if (i >= 0) next.splice(i, 1)
          else next.push(id)
          return next
        })
        setMessage('')
      }

      function onSave() {
        if (saving || config === null) return
        setSaving(true)
        setError('')
        setMessage('')
        var token = config.token || ''
        postConfig(token, { hideOfficial: hide })
          .then(function (body) {
            if (body && body.values) hydrate(body)
            setMessage('已保存')
          })
          .catch(function (e) {
            setError(humanError(e))
          })
          .then(function () {
            setSaving(false)
          })
      }

      if (config === null) {
        return h(
          'div',
          { style: s.wrap },
          h('div', { style: error === '' ? s.status : s.statusError }, error === '' ? '正在读取设置…' : error),
        )
      }

      var choices = Array.isArray(config.choices) ? config.choices : []

      return h(
        'div',
        { style: s.wrap },
        h('div', { style: s.title }, '隐藏原版工具（走 OPS）'),
        h(
          'div',
          { style: s.desc },
          '勾选后会把对应的原版工具从工具列表隐藏，由 OPS 工具代替。未勾选的名称为原版工具与 OPS 别名并存。',
        ),
        h(
          'div',
          { style: s.row },
          choices.map(function (c) {
            var checked = hide.indexOf(c.id) >= 0
            return h(
              'label',
              { key: c.id, style: s.checkRow },
              h('input', {
                type: 'checkbox',
                checked: checked,
                onChange: function () {
                  toggle(c.id)
                },
              }),
              h('span', null, c.label + ' → ' + c.ops),
            )
          }),
        ),
        h(
          'div',
          { style: s.actions },
          h(
            'button',
            {
              type: 'button',
              style: Object.assign({}, s.save, saving ? s.saveDisabled : null),
              disabled: saving,
              onClick: onSave,
            },
            saving ? '保存中…' : '保存',
          ),
          message !== '' ? h('span', { style: s.status }, message) : null,
          error !== '' ? h('span', { style: s.statusError }, error) : null,
        ),
      )
    }

    /* ------------------------------------------------------------------ *
     * 注册
     * ------------------------------------------------------------------ */

    function resolveSlots(ctx) {
      try {
        if (ctx && ctx.slots && typeof ctx.slots.register === 'function') return ctx.slots
      } catch (ignored) {
        // 属性访问抛错就往下试
      }
      try {
        if (ctx && typeof ctx.get === 'function') {
          var viaGet = ctx.get('slots')
          if (viaGet && typeof viaGet.register === 'function') return viaGet
        }
      } catch (ignored) {
        // 拿不到就放弃
      }
      return null
    }

    function apply(ctx) {
      var slots = resolveSlots(ctx)
      if (slots === null) {
        console.warn('[dsh-bash-alias] client has no slots service; settings panel not mounted')
        return
      }
      function mountDetail() {
        try {
          var reg = function () {
            return slots.register(
              { name: DETAIL_SLOT, id: DETAIL_ID, order: 80, registrant: ID },
              function (ownerProps) {
                var pkg = ownerProps && ownerProps.subject && ownerProps.subject.pkg
                var name = pkg && pkg.name ? String(pkg.name) : ''
                var mine = name === ID || name.indexOf('bash-alias') >= 0 || name.indexOf('dsh-bash-alias') >= 0
                if (!mine) return null
                return h(SettingsPanel)
              },
            )
          }
          if (typeof slots.inject === 'function') slots.inject(DETAIL_SLOT, reg)
          else reg()
        } catch (error) {
          console.warn('[dsh-bash-alias] failed to register settings panel', error)
        }
      }

      if (typeof ctx.effect === 'function') {
        ctx.effect(function () {
          mountDetail()
          return function () {
            try {
              if (typeof slots.remove === 'function') slots.remove(DETAIL_SLOT, DETAIL_ID)
            } catch (ignored) {
              // 宿主不允许移除时忽略
            }
          }
        }, 'dsh-bash-alias: detail')
        return
      }
      mountDetail()
    }

    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})
