/**
 * Client wire-contract tests (k3 review round 2: src/client had ZERO tests,
 * and both findings — the dropped legacyCount, the 409 view shape — lived
 * exactly on this layer). No fetch: only the pure mapping is exercised.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { API_PATH, parseView, readSettingsBody } from '../src/client/index.tsx'
import { freshDraft, rebase, saveWrite, serverForm, sortByEnabled, suggestSlot, validate } from '../src/client/editor-state.ts'

test('parseView maps legacyCount — the migration banner depends on it', () => {
  const view = parseView({
    ok: true,
    writable: true,
    dir: '/roster',
    hash: 'abc123',
    entries: { a: { description: 'x' } },
    diagnostics: [],
    legacyCount: 3,
  })
  assert.equal(view.legacyCount, 3)
  assert.equal(view.hash, 'abc123')
})

test('parseView defaults every optional field', () => {
  const view = parseView({})
  assert.equal(view.legacyCount, 0)
  assert.equal(view.writable, true)
  assert.deepEqual(view.entries, {})
  assert.deepEqual(view.groups, {})
  assert.deepEqual(view.roleUsages, {})
  assert.deepEqual(view.diagnostics, [])
  assert.equal(view.hash, '')
  assert.equal(view.profile, undefined)
})

test('the editor receives member order, role references and both versions of the route', () => {
  const members = [
    { slot: 'facts', role: 'writer', assignment: 'check facts', launchable: false, reason: 'role disabled' },
    { slot: 'wording', role: 'writer', launchable: false, reason: 'role disabled' },
  ]
  const view = parseView({
    entries: { writer: { provider: 'local' } },
    sharedEntries: { writer: { provider: 'shared' } },
    groups: { editorial: { description: 'edit text', members } },
    roleUsages: { writer: members.map(({ slot }) => ({ groupId: 'editorial', slot })) },
  })
  assert.deepEqual(view.groups.editorial.members, members)
  assert.deepEqual(view.roleUsages.writer.map(ref => ref.slot), ['facts', 'wording'])
  assert.equal(view.entries.writer.provider, 'local')
  assert.equal(view.sharedEntries.writer.provider, 'shared')
})

test('parseView keeps the current profile so the settings page can say whose models it edits', () => {
  const view = parseView({
    profile: 'desktop',
    entries: { reviewer: { description: 'x', routeNote: 'foreign-ignored' } },
  })
  assert.equal(view.profile, 'desktop')
  assert.equal(view.entries['reviewer']?.routeNote, 'foreign-ignored')
})

test('409 wire contract: the fresh view rides in `view` and parses cleanly', () => {
  // Server shape (index.ts): { ok:false, error:'conflict', view: {…} }
  const conflictBody = {
    ok: false,
    error: 'conflict',
    view: {
      ok: true,
      writable: true,
      dir: '/roster',
      hash: 'fresh-hash',
      entries: { other: { description: 'server value' } },
      diagnostics: [{ severity: 'info' as const, id: 'x', message: 'shadowed' }],
      legacyCount: 2,
    },
  }
  assert.equal(conflictBody.error, 'conflict')
  const view = parseView(conflictBody.view)
  assert.equal(view.hash, 'fresh-hash')
  assert.equal(view.legacyCount, 2)
  assert.equal(view.entries['other']?.description, 'server value')
})

test('editing a description leaves the profile route and existing tool restrictions to the server', () => {
  const view = parseView({ profile: 'desktop', hash: 'current', entries: {
    writer: { description: 'old', provider: 'desktop-models', routeNote: 'profile', toolFilter: { deny: ['edit'] } },
  } })
  const draft = freshDraft(view, 'roles', 'writer')
  const write = saveWrite({ ...draft, form: { ...draft.form, description: 'new' } }, view)
  assert.deepEqual(write, { op: 'save-entry', id: 'writer', expectedHash: 'current', entry: { description: 'new' } })
})

test('editing a role without a profile preserves its shared model and a zero depth limit', () => {
  const view = parseView({ hash: 'shared', entries: { writer: { description: 'old', maxDepth: 0 } },
    sharedEntries: { writer: { description: 'old', model: 'shared-model', maxDepth: 0 } } })
  const draft = freshDraft(view, 'roles', 'writer')
  assert.equal(draft.form.kind, 'roles')
  if (draft.form.kind !== 'roles') return
  assert.equal(draft.form.model, 'shared-model')
  const write = saveWrite({ ...draft, form: { ...draft.form, description: 'new' } }, view)
  assert.deepEqual(write, { op: 'save-entry', id: 'writer', expectedHash: 'shared', entry: { description: 'new', maxDepth: 0 } })
  const newModel = saveWrite({ ...draft, form: { ...draft.form, model: 'new-model' } }, view)
  assert.equal(newModel.op, 'save-entry')
  if (newModel.op === 'save-entry') assert.deepEqual(newModel.route, { model: 'new-model' })
  const clear = saveWrite({ ...draft, form: { ...draft.form, model: '' } }, view)
  assert.equal(clear.op, 'save-entry')
  if (clear.op === 'save-entry') assert.deepEqual(clear.route, { inherit: true })
})

test('after comparing a conflict, the next save retains unedited fields from the server', () => {
  const old = parseView({ hash: 'old', groups: {
    crew: { description: 'edit me', members: [{ slot: 'first', role: 'writer' }] },
  } })
  const updated = parseView({ hash: 'updated', groups: {
    crew: { description: 'edit me', members: [{ slot: 'first', role: 'writer', assignment: 'updated elsewhere' }] },
  } })
  const draft = freshDraft(old, 'groups', 'crew')
  const kept = rebase({ ...draft, form: { ...draft.form, description: 'my draft' } }, serverForm(updated, 'groups', 'crew'))
  const write = saveWrite(kept, updated)
  assert.equal(write.op, 'save-group')
  if (write.op !== 'save-group') return
  assert.equal(write.expectedHash, 'updated')
  assert.equal(write.group.description, 'my draft')
  assert.deepEqual(write.group.members, [{ slot: 'first', role: 'writer', assignment: 'updated elsewhere' }])
})

test('recreating a concurrently deleted role keeps the tool restrictions from its draft', () => {
  const filter = { deny: ['edit'] }
  const old = parseView({ entries: { writer: { description: 'old', toolFilter: filter } } })
  const draft = freshDraft(old, 'roles', 'writer')
  const deleted = parseView({ hash: 'after-delete' })
  const kept = rebase({ ...draft, form: { ...draft.form, description: 'restored' } }, undefined)
  assert.deepEqual(saveWrite(kept, deleted), { op: 'save-entry', id: 'writer', expectedHash: 'after-delete',
    entry: { description: 'restored', toolFilter: filter } })
})

test('suggestSlot derives an unused member code from a role ID and respects the 64-char cap', () => {
  assert.equal(suggestSlot('reviewer', []), 'reviewer')
  assert.equal(suggestSlot('reviewer', ['reviewer']), 'reviewer-2')
  assert.equal(suggestSlot('reviewer', ['reviewer', 'reviewer-2']), 'reviewer-3')
  const longId = 'a'.repeat(64)
  const suffixed = suggestSlot(longId, [longId])
  assert.equal(suffixed.length, 64)
  assert.ok(suffixed.endsWith('-2'))
  assert.equal(suggestSlot('Invalid Role', []), '')
})

test('sortByEnabled keeps enabled items before disabled items in stable order', () => {
  const sorted = sortByEnabled(['a', 'b', 'c', 'd'], id => id === 'b' || id === 'd')
  assert.deepEqual(sorted, ['b', 'd', 'a', 'c'])
})

test('client API_PATH is document-relative and readSettingsBody tolerates non-JSON or broken error pages', async () => {
  assert.equal(API_PATH, 'subagent-library/api')
  assert.deepEqual(await readSettingsBody(new Response('<html>502</html>', { status: 502, headers: { 'content-type': 'text/html' } })), {})
  assert.deepEqual(await readSettingsBody(new Response('not json', { status: 500, headers: { 'content-type': 'application/json' } })), {})
  assert.deepEqual(await readSettingsBody(new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })), {})
  assert.deepEqual(await readSettingsBody(new Response('', { status: 401 })), { error: 'unauthorized' })
})

test('validate rejects partial routes and whitespace numeric values do not become zero', () => {
  const view = parseView({ profile: 'desktop', hash: 'h1', entries: {
    legacy: { description: 'old partial', model: 'legacy-only' },
  } })
  const fresh = freshDraft(view, 'roles', '@new')
  assert.equal(fresh.form.kind, 'roles')
  if (fresh.form.kind !== 'roles') return

  assert.match(
    validate({ ...fresh.form, id: 'partial', description: 'desc', provider: 'openai', model: '' }, view, true) ?? '',
    /Provider 和模型须同时填写/,
  )
  assert.equal(
    validate({ ...fresh.form, id: 'spaces', description: 'desc', maxDepth: '   ', maxTokens: '  ' }, view, true),
    undefined,
  )
  const spaceWrite = saveWrite({
    ...fresh,
    form: { ...fresh.form, id: 'spaces', description: 'desc', maxDepth: '   ', maxTokens: '  ' },
  }, view)
  assert.equal(spaceWrite.op, 'save-entry')
  if (spaceWrite.op === 'save-entry') {
    assert.equal(spaceWrite.entry.maxDepth, undefined)
    assert.equal(spaceWrite.route, undefined)
  }

  // Untouched legacy partial route can still be toggled/described without forcing a route edit.
  const legacyDraft = freshDraft(view, 'roles', 'legacy')
  assert.equal(validate({ ...legacyDraft.form, enabled: false }, view, false, legacyDraft.base), undefined)
})

test('rebase keeps (provider, model) atomic when merging a 409 conflict', () => {
  const old = parseView({ profile: 'desktop', hash: 'old', entries: {
    worker: { description: 'old', provider: 'openai', model: 'gpt-4o' },
  } })
  const updated = parseView({ profile: 'desktop', hash: 'new', entries: {
    worker: { description: 'remote desc', provider: 'anthropic', model: 'claude-3-7' },
  } })
  const draft = freshDraft(old, 'roles', 'worker')
  assert.equal(draft.form.kind, 'roles')
  if (draft.form.kind !== 'roles') return

  const kept = rebase(
    { ...draft, form: { ...draft.form, model: 'gpt-4.1' } },
    serverForm(updated, 'roles', 'worker'),
  )
  assert.equal(kept.form.kind, 'roles')
  if (kept.form.kind !== 'roles') return
  assert.equal(kept.form.description, 'remote desc')
  assert.equal(kept.form.provider, 'openai', 'must not splice remote provider with local model')
  assert.equal(kept.form.model, 'gpt-4.1')
})
