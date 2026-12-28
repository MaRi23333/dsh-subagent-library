/**
 * dsh-subagent-library — browser half.
 *
 * A Settings section card ("子代理库") that reads and edits the
 * `subagent-library` settings namespace through the plugin's own host routes
 * (`subagent-library/api`). The standard `api.settings.*` wire face cannot
 * serve a third-party namespace in this harness build (the gateway only
 * exposes its own allowlist), so the editor talks to the host directly,
 * exactly like dsh-plugin-fish-tts does.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { LibrarySettings, type LibrarySettingsInjected } from './LibrarySettings.tsx'
import { registerSettingsNavIcon } from './nav-icon.ts'
import { en, zh } from './locales.ts'
import type { Group, GroupMember } from '../groups.ts'
import type { RouteFields } from '../profile-route.ts'

export type { RouteFields }

const NS = 'subagent-library'
export const API_PATH = 'subagent-library/api'

/** Wire view of one library entry as stored in a roster file (or legacy). */
export interface StoredEntry {
  description?: string
  provider?: string
  model?: string
  subagentProvider?: string
  reasoningEffort?: string
  maxTokens?: number
  persona?: string
  toolFilter?: { allow?: string[]; deny?: string[] }
  maxDepth?: number
  backgroundMode?: 'one-shot' | 'continuable'
  /** Present only when the entry is disabled (`enabled: false`). */
  enabled?: boolean
  /** Present only for rows still served from the legacy settings document. */
  source?: 'legacy'
  /** How this profile resolved the model route. Wire-only; never stored. */
  routeNote?: 'profile' | 'inherit' | 'foreign-ignored' | 'profile-missing' | 'overlay-broken'
  launchable?: boolean
  reason?: string
}

export interface StoredMember extends GroupMember {
  launchable?: boolean
  reason?: string
}

export interface StoredGroup extends Group {
  members: StoredMember[]
}

export interface RoleUsage {
  groupId: string
  slot: string
}

export interface LibraryDiagnostic {
  severity: 'error' | 'warning' | 'info'
  id?: string
  file?: string
  message: string
}

export interface LibraryView {
  writable: boolean
  /** Roster directory the files live in (informational, shown in the UI). */
  dir: string
  /** Version of the roles, groups and current profile routes used for writes. */
  hash: string
  entries: Record<string, StoredEntry>
  sharedEntries: Record<string, StoredEntry>
  groups: Record<string, StoredGroup>
  roleUsages: Record<string, RoleUsage[]>
  diagnostics?: LibraryDiagnostic[]
  /** Legacy settings copies currently shadowed by a roster file — the safe
   *  one-click cleanup set for the 0.2→0.3 transition. */
  legacyCount?: number
  /** Profile this view was resolved for (`desktop`, `web`, …). */
  profile?: string
  routeWriteProblem?: string
}

export interface ModelProvider {
  id: string
  name: string
  models: Array<{ id: string; name: string }>
}

export type LibraryWrite =
  | { op: 'save-entry'; id: string; entry: StoredEntry; route?: RouteFields | { inherit: true }; clearToolFilter?: boolean; expectedHash: string }
  | { op: 'save-group'; id: string; group: StoredGroup; expectedHash: string }
  | { op: 'delete' | 'delete-group'; id: string; expectedHash: string }
  | { op: 'clear-legacy'; expectedHash: string }

export type LibraryWriteResult =
  | { ok: true; view: LibraryView }
  // A conflict carries the fresh view so the editor can merge and let the
  // user retry instead of staring at a bare error (v0.3.0 design review).
  | { ok: false; conflict?: boolean; error?: string; message?: string; references?: RoleUsage[]; view?: LibraryView }

/** Host error codes that carry no `message`; map them to user-facing text. */
const ERROR_TEXT: Record<string, string> = {
  'unauthorized': '请重新登录 DSH，再打开子代理库设置。',
  'forbidden': '当前身份无权管理子代理库设置。',
  'host-authentication-unavailable': 'DSH 身份验证服务暂不可用，请稍后重试。',
  'not-ready': '设置服务尚未就绪，请稍后重试。',
  'readonly': '设置服务只读，无法完成该操作。',
  'content-type-json-required': '请求被拒绝：写入只接受 JSON。',
  'cross-origin-forbidden': '请求被拒绝：跨源写入。',
  'body-too-large': '请求体超过 1 MiB 上限。',
  'bad-json': '请求体不是合法 JSON。',
  'entries-object-required': '缺少 entries 对象。',
  'invalid-id': '条目 ID 非法。',
  'unknown-op': '未知操作。',
  'roster-unreadable': '名册目录读取失败。',
  'write-failed': '名册文件写入失败。',
  'profile-path': '当前 profile 名称不能保存独立模型路由。',
  'role-in-use': '有编队成员还在使用这个角色。',
  'conflict': '配置已在别处更新，你的草稿已保留。',
  'roster-busy': '名册正在保存其他修改，请稍后再试。',
}

interface WireView {
  ok?: boolean
  writable?: boolean
  dir?: string
  hash?: string
  entries?: Record<string, StoredEntry>
  sharedEntries?: Record<string, StoredEntry>
  groups?: Record<string, StoredGroup>
  roleUsages?: Record<string, RoleUsage[]>
  references?: RoleUsage[]
  diagnostics?: LibraryDiagnostic[]
  legacyCount?: number
  profile?: string
  routeWriteProblem?: string
  error?: string
  message?: string
  view?: WireView
}

/** Map a wire view onto the UI model. Exported for the wire-contract tests —
 *  a dropped field here silently kills UI features (k3 review: legacyCount). */
export const parseView = (value: WireView): LibraryView => ({
  writable: value.writable ?? true,
  dir: value.dir ?? '',
  hash: value.hash ?? '',
  entries: value.entries ?? {},
  sharedEntries: value.sharedEntries ?? {},
  groups: value.groups ?? {},
  roleUsages: value.roleUsages ?? {},
  diagnostics: value.diagnostics ?? [],
  // MUST be mapped explicitly: this drives the migration banner + clear button
  // (k3 review round 2 finding #1 — a dropped field here killed the feature).
  legacyCount: value.legacyCount ?? 0,
  ...(typeof value.profile === 'string' && value.profile !== '' ? { profile: value.profile } : {}),
  ...(value.routeWriteProblem && { routeWriteProblem: value.routeWriteProblem }),
})

const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function cleanId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed && !RESERVED_IDS.has(trimmed) ? trimmed : undefined
}

type CatalogQuery = () => Promise<{ ok: boolean; value?: { groups?: unknown } }>

/** DSH moved model discovery out of the session namespace in 0.3.
 *  DSH 0.4 canonicalizes associated service keys to `remote:models` /
 *  `remote:session`; older Cordis keeps the dot names. */
async function readModelCatalog(ctx: ClientContext): Promise<ModelProvider[] | undefined> {
  try {
    let models: { catalog?: CatalogQuery } | undefined
    for (const name of ['remote:models', 'remote.models']) {
      const candidate = ctx.get(name) as { catalog?: CatalogQuery } | undefined
      if (typeof candidate?.catalog === 'function') {
        models = candidate
        break
      }
    }
    let result: { ok: boolean; value?: { groups?: unknown } } | undefined
    if (models !== undefined) {
      // A callable models.catalog is authoritative: never substitute the legacy
      // session catalog when it fails or returns invalid data.
      result = await models.catalog!()
    } else {
      let session: { modelCatalog?: CatalogQuery } | undefined
      for (const name of ['remote:session', 'remote.session']) {
        const candidate = ctx.get(name) as { modelCatalog?: CatalogQuery } | undefined
        if (typeof candidate?.modelCatalog === 'function') {
          session = candidate
          break
        }
      }
      result = await session?.modelCatalog?.()
    }
    if (!result?.ok || !Array.isArray(result.value?.groups)) return undefined
    const byGroup = new Map<string, { id: string; name: string; seen: Set<string>; models: ModelProvider['models'] }>()
    for (const candidate of result.value.groups) {
      if (typeof candidate !== 'object' || candidate === null) continue
      const group = candidate as { id?: unknown; name?: unknown; models?: unknown }
      const groupId = cleanId(group.id)
      if (!groupId || !Array.isArray(group.models)) continue
      const groupName = typeof group.name === 'string' && group.name.trim() ? group.name.trim() : groupId
      let bucket = byGroup.get(groupId)
      if (!bucket) {
        bucket = { id: groupId, name: groupName, seen: new Set(), models: [] }
        byGroup.set(groupId, bucket)
      }
      for (const item of group.models) {
        if (typeof item !== 'object' || item === null) continue
        const model = item as { id?: unknown; name?: unknown }
        const modelId = cleanId(model.id)
        if (!modelId || bucket.seen.has(modelId)) continue
        bucket.seen.add(modelId)
        const modelName = typeof model.name === 'string' && model.name.trim() ? model.name.trim() : modelId
        bucket.models.push({ id: modelId, name: modelName })
      }
    }
    return [...byGroup.values()].map(({ id, name, models }) => ({ id, name, models }))
  } catch {
    return undefined
  }
}

export async function readSettingsBody(response: Response): Promise<WireView> {
  // The native router or reverse proxy can reject a request with HTML/empty body
  // before our JSON handler runs. Never fail with a raw JSON SyntaxError.
  if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    if (response.status === 401) return { error: 'unauthorized' }
    if (response.status === 403) return { error: 'forbidden' }
    if (response.status === 503) return { error: 'not-ready' }
    return {}
  }
  try {
    const body: unknown = await response.json()
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? body as WireView : {}
  } catch {
    return {}
  }
}

async function readView(): Promise<LibraryView> {
  const response = await fetch(API_PATH, { cache: 'no-store' })
  const body = await readSettingsBody(response)
  if (!response.ok || body.ok !== true) {
    const error = body.error
    // A diagnostic `message` (e.g. settings-seam registration failure) wins
    // over the generic per-code text.
    const message = body.message
    throw new Error(message ?? (error !== undefined ? ERROR_TEXT[error] : undefined) ?? '子代理库接口不可用（插件未加载？）')
  }
  return parseView(body)
}

async function writeView(write: LibraryWrite): Promise<LibraryWriteResult> {
  try {
    const response = await fetch(API_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(write),
      cache: 'no-store',
    })
    const wire = await readSettingsBody(response)
    if (!response.ok || wire.ok !== true) {
      return {
        ok: false,
        error: wire.error,
        conflict: response.status === 409 && wire.error === 'conflict',
        message: wire.message?.replace(/^Error:\s*/, '') ?? (wire.error ? ERROR_TEXT[wire.error] : undefined) ?? '保存失败',
        view: wire.view && parseView(wire.view),
        references: wire.references,
      }
    }
    return { ok: true, view: parseView(wire) }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

export const inject = ['slots', 'locale', 'remote']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'subagent-library: dictionaries')
  const readModels = () => readModelCatalog(ctx)

  // Re-read the roster when the host reports a change to this namespace.
  const listeners = new Set<(revision?: number) => void>()
  const subscribeRefresh = (fn: (revision?: number) => void): (() => void) => {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  }
  const refresh = (revision?: number): void => {
    for (const fn of listeners) {
      try {
        fn(revision)
      } catch {
        // one stale subscriber must not break the others
      }
    }
  }
  const modelListeners = new Set<() => void>()
  const subscribeModels = (fn: () => void): (() => void) => {
    modelListeners.add(fn)
    return () => { modelListeners.delete(fn) }
  }
  const notifyModels = (): void => {
    for (const fn of modelListeners) {
      try {
        fn()
      } catch {
        // one stale subscriber must not break the others
      }
    }
  }
  const remoteOn = ctx.remote.$on.bind(ctx.remote) as (event: string, listener: (...args: any[]) => void) => () => void
  ctx.effect(() => remoteOn('settings/document-updated', (ns: string, revision?: number) => {
    if (ns === NS) refresh(revision)
    else notifyModels()
  }), 'subagent-library: settings invalidation')

  ctx.effect(() => {
    const disposers = [
      remoteOn('llm/adapters-updated', notifyModels),
      remoteOn('llm/models-updated', notifyModels),
      remoteOn('credentials/record-updated', notifyModels),
      remoteOn('credentials/reference-updated', notifyModels),
    ]
    const localOn = (ctx as { on?: (event: string, listener: () => void) => () => void }).on
    if (typeof localOn === 'function') {
      disposers.push(localOn.call(ctx, 'connection/reset', () => {
        refresh()
        notifyModels()
      }))
    }
    return () => {
      for (const dispose of disposers) dispose()
    }
  }, 'subagent-library: model catalog invalidation')

  // Either namespace can become available after the settings editor mounts.
  // Cordis 4.3 normalizes dot keys to colon keys, so both aliases can fire for
  // one mount; count active injections per slot and notify only on 0 -> 1.
  const activeMounts = [0, 0]
  const watchRemote = (names: readonly string[], slot: 0 | 1): void => {
    for (const name of names) {
      ctx.inject([name], (cctx) => {
        const service = cctx.get(name)
        if (service === undefined || service === null) return
        if (activeMounts[slot]++ === 0) notifyModels()
        cctx.effect(() => () => {
          activeMounts[slot] = Math.max(0, activeMounts[slot] - 1)
        }, `subagent-library: watch ${name}`)
      })
    }
  }
  watchRemote(['remote:models', 'remote.models'], 0)
  watchRemote(['remote:session', 'remote.session'], 1)

  // ── settings section card ──────────────────────────────────────────────────
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: NS,
    order: 40,
    label: () => '子代理库',
    inject: (): LibrarySettingsInjected => ({ readView, readModels, subscribeModels, writeView, subscribeRefresh }),
  }, LibrarySettings))

  registerSettingsNavIcon(ctx)
}
