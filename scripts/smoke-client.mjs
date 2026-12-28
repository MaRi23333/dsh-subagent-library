/**
 * Client-bundle smoke: lib/client.js must self-register through the global
 * ModuleLoader with the plugin id and execute its factory with stub requires
 * (react etc.), mirroring how the web app loads bundles.
 * Run after `pnpm run build`.
 */
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { Context, Service } from '@deepseek-ai/cordis'

const require = createRequire(import.meta.url)
const factories = new Map()

globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      factories.set(id, factory)
    },
  },
}

require('../lib/client.js')

assert.ok(factories.has('dsh-subagent-library'), 'client bundle did not self-register under its id')

const factory = factories.get('dsh-subagent-library')
const exported = factory((id) => {
  if (id === 'react') return { createElement: () => null, Fragment: () => null }
  if (id === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: () => null }
  if (id === 'react-dom' || id === 'react-dom/client') return { createRoot: () => ({ render: () => {} }) }
  // Other externals (cordis, dsh-client-*) are only referenced by the loader
  // at runtime; the factory itself must not need them at load time.
  return {}
})

assert.ok(exported !== null && typeof exported === 'object', 'client factory must return module exports')

// Exercise the native settings registration without browser DOM or API access.
const registrations = new Map()
const groups = [
  { id: 'provider-a', name: 'Provider A', models: [{ id: 'same-model', name: 'Same Model' }] },
  { id: 'custom-provider', name: 'Custom Provider', models: [{ id: 'same-model', name: 'Same Model' }] },
]
const session = { modelCatalog: async () => ({ ok: true, value: { groups } }) }
const ctx = new Context()
const remoteHandlers = new Map()
class Remote extends Service {
  constructor(ctx) { super(ctx, 'remote') }
  $on(name, cb) {
    remoteHandlers.set(name, cb)
    return () => remoteHandlers.delete(name)
  }
}
class Slots extends Service {
  constructor(ctx) { super(ctx, 'slots') }
  inject(_name, callback) { return this.ctx.effect(callback) }
  register(spec, component) {
    registrations.set(spec.name, { spec, component })
    return () => registrations.delete(spec.name)
  }
}
await ctx.plugin(ctx => { new Remote(ctx); new Slots(ctx) })
const sessionFiber = ctx.plugin(ctx => { ctx.provide('remote.session', session) })
await sessionFiber
ctx.provide('locale', { register: () => () => {} })
const plugin = ctx.plugin(exported)
await plugin
const section = registrations.get('settings.section')
const icon = registrations.get('settings.section.icon')
assert.equal(section?.spec.id, 'subagent-library')
assert.equal(icon?.spec.id, section.spec.id, 'icon must match the host row-id filter')
const svg = icon.component({ size: 20, active: true })
assert.equal(svg.type, 'svg')
assert.equal(svg.props.width, 20)
assert.equal(svg.props.height, 20)
assert.equal(svg.props.stroke, 'currentColor')
assert.equal(icon.component({ size: 18, active: false }).props.width, 18)

const { readView, readModels, subscribeModels, writeView } = section.spec.inject()
assert.deepEqual(await readModels(), groups)
let modelRefreshes = 0
const stopModels = subscribeModels(() => { modelRefreshes++ })
for (const event of ['llm/adapters-updated', 'llm/models-updated', 'credentials/record-updated', 'credentials/reference-updated']) {
  const before = modelRefreshes
  remoteHandlers.get(event)?.()
  assert.equal(modelRefreshes, before + 1, `${event} must notify active settings subscribers`)
}
remoteHandlers.get('settings/document-updated')?.('models', 1)
assert.equal(modelRefreshes, 5, 'non-library settings updates must refresh model catalog')
stopModels()
remoteHandlers.get('llm/adapters-updated')?.()
assert.equal(modelRefreshes, 5, 'unsubscribed listener must not fire')
session.modelCatalog = async () => ({
  ok: true,
  value: {
    groups: [
      { id: '__proto__', name: 'Poison', models: [{ id: 'bad', name: 'Bad' }] },
      { id: ' provider-a ', name: 'Provider A', models: [
        { id: 'constructor', name: 'Poison Model' },
        { id: ' m1 ', name: 'Model 1' },
        { id: 'm1', name: 'Duplicate Model 1' },
      ] },
      { id: 'provider-a', name: 'Duplicate Group', models: [{ id: 'm2', name: 'Model 2' }] },
    ],
  },
})
assert.deepEqual(await readModels(), [
  { id: 'provider-a', name: 'Provider A', models: [{ id: 'm1', name: 'Model 1' }, { id: 'm2', name: 'Model 2' }] },
], 'catalog sanitization must reject prototype keys, trim IDs, and deduplicate groups/models')
session.modelCatalog = async () => ({ ok: false })
assert.equal(await readModels(), undefined, 'legacy catalog errors should leave manual entry available')
session.modelCatalog = async () => ({ ok: true, value: { groups } })
const modernGroups = [{ id: 'modern', name: 'Modern', models: [{ id: 'new', name: 'New' }] }]
const models = { catalog: async () => ({ ok: true, value: { groups: modernGroups } }) }
const stopWatching = subscribeModels(() => { modelRefreshes++ })
const modelsFiber = ctx.plugin(ctx => { ctx.provide('remote.models', models) })
await modelsFiber
assert.equal(modelRefreshes, 6, 'a late DSH models service must refresh the open editor')
assert.deepEqual(await readModels(), modernGroups, 'prefer the current host model catalog')
models.catalog = async () => ({ ok: false })
assert.equal(await readModels(), undefined, 'a failed current catalog must not substitute a legacy one')
models.catalog = async () => ({ ok: true, value: { groups: modernGroups } })
await sessionFiber.dispose()
assert.deepEqual(await readModels(), modernGroups, 'the new catalog works without the old session service')
stopWatching()
await modelsFiber.dispose()
assert.equal(await readModels(), undefined, 'older hosts can omit the catalog namespace')

// Canonical DSH 0.4 colon keys (`remote:models` / `remote:session`) on a
// Cordis that does not normalize dot keys to colon keys. Each late mount must
// still notify exactly once, and a failing model catalog must not fall back.
const colonGroups = [{ id: 'colon-provider', name: 'Colon Provider', models: [{ id: 'colon-model', name: 'Colon Model' }] }]
const sessionGroups = [{ id: 'legacy-session', name: 'Legacy Session', models: [{ id: 'legacy-model', name: 'Legacy Model' }] }]
const colonModels = { catalog: async () => ({ ok: true, value: { groups: colonGroups } }) }
const colonSession = { modelCatalog: async () => ({ ok: true, value: { groups: sessionGroups } }) }
const stopColonWatching = subscribeModels(() => { modelRefreshes++ })
const colonModelsFiber = ctx.plugin(ctx => { ctx.provide('remote:models', colonModels) })
await colonModelsFiber
assert.equal(modelRefreshes, 7, 'a late remote:models colon service must refresh the open editor exactly once')
assert.deepEqual(await readModels(), colonGroups, 'canonical remote:models is read through ctx.get("remote:models")')

const colonSessionFiber = ctx.plugin(ctx => { ctx.provide('remote:session', colonSession) })
await colonSessionFiber
assert.equal(modelRefreshes, 8, 'a late remote:session colon service must refresh exactly once')
colonModels.catalog = async () => ({ ok: false })
assert.equal(await readModels(), undefined, 'a failed canonical models catalog must not fall back to remote:session')
colonModels.catalog = async () => ({ ok: true, value: { groups: colonGroups } })
assert.deepEqual(await readModels(), colonGroups, 'canonical remote:models wins over remote:session')
await colonModelsFiber.dispose()
assert.deepEqual(await readModels(), sessionGroups, 'canonical remote:session is the fallback when no models catalog exists')
await colonSessionFiber.dispose()
assert.equal(await readModels(), undefined)
stopColonWatching()

// Legacy dot keys still work when a host registers only those names.
const dotSession = { modelCatalog: async () => ({ ok: true, value: { groups: sessionGroups } }) }
const stopDotWatching = subscribeModels(() => { modelRefreshes++ })
const dotSessionFiber = ctx.plugin(ctx => { ctx.provide('remote.session', dotSession) })
await dotSessionFiber
assert.equal(modelRefreshes, 9, 'a late remote.session dot service must refresh the open editor exactly once')
assert.deepEqual(await readModels(), sessionGroups, 'legacy remote.session fallback still works')
dotSession.modelCatalog = async () => ({ ok: false })
assert.equal(await readModels(), undefined, 'a failed legacy session catalog stays unavailable')
await dotSessionFiber.dispose()
assert.equal(await readModels(), undefined)
stopDotWatching()

// Native routes can reject before the plugin sends JSON. Both settings actions
// should give the owner the same explanation in that case.
const previousFetch = globalThis.fetch
try {
  for (const [status, message] of [
    [401, '请重新登录 DSH，再打开子代理库设置。'],
    [403, '当前身份无权管理子代理库设置。'],
    [503, '设置服务尚未就绪，请稍后重试。'],
  ]) {
    globalThis.fetch = async () => new Response(null, { status })
    await assert.rejects(readView, { message })
    const write = await writeView({ op: 'clear-legacy', expectedHash: 'smoke' })
    assert.equal(write.ok, false)
    assert.equal(write.message, message)
  }
} finally {
  globalThis.fetch = previousFetch
}

await plugin.dispose()
assert.equal(registrations.size, 0, 'unloading must remove both settings registrations')

console.log('client ModuleLoader smoke OK: registered "dsh-subagent-library", factory executed')
