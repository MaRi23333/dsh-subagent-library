/**
 * Settings-API route tests (SUB-TEST-001): the write-path negative matrix
 * (415 / 403 / 413 / 400 / 409 / 500), entry-id validation incl.
 * prototype-polluting keys, file-roster save/delete semantics, hash conflict
 * handling, and the settingsFailure diagnostic. All traffic goes through the
 * real handler mounted by apply() against in-memory doubles — no network,
 * real files or credentials.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { API_PATH, JSON_HEADERS, dispatch, jsonBody, makeHost, ownerPeer, postJson, type HostOptions, type MockHost } from './helpers.ts'
import { parse as parseYaml } from 'yaml'
import { routeBinding } from '../src/profile-route.ts'

const ENTRY = { description: 'fake role for tests' }

function hostWith(options: Parameters<typeof makeHost>[0] = {}): MockHost {
  return makeHost({ baseEntries: { 'good-entry': { ...ENTRY } }, ...options })
}

const restrictedPeer = { ...ownerPeer, principal: { kind: 'restricted' } }
const deniedAdmissions: Array<{
  name: string
  status: number
  connection?: HostOptions['connection']
  peer?: typeof ownerPeer
}> = [
  { name: 'restricted native peer', status: 403, peer: restrictedPeer, connection: { admit: () => ({ peer: ownerPeer }) } },
  { name: 'missing legacy service', status: 503 },
  { name: 'missing legacy admission method', status: 503, connection: {} },
  { name: 'throwing legacy service', status: 503, connection: { admit() { throw new Error('fixture error') } } },
  { name: 'empty legacy admission', status: 503, connection: { admit: () => undefined } },
  { name: 'legacy admission without a peer', status: 503, connection: { admit: () => ({}) } },
  { name: 'legacy authentication denial', status: 401, connection: { admit: () => ({ rejection: 401 }) } },
  { name: 'legacy access denial', status: 403, connection: { admit: () => ({ rejection: 403 }) } },
  { name: 'restricted legacy peer', status: 403, connection: { admit: () => ({ peer: restrictedPeer }) } },
]

for (const { name, status, connection, peer } of deniedAdmissions) {
  test(`settings admission stops ${name} before reading or changing settings`, async t => {
    const onReadConfig = t.mock.fn()
    const onReadBody = t.mock.fn()
    const files = { '/roster/reader.yaml': 'description: fixture role\n' }
    const user = { entries: { legacy: { description: 'fixture legacy role' } } }
    const host = makeHost({ rosterFiles: files, user, connection, onReadConfig })
    const fsCalls = (['readdir', 'readFile', 'mkdir', 'writeFile', 'rename', 'unlink'] as const)
      .map(op => t.mock.method(host.fs, op))
    const describe = t.mock.method(host.settings, 'describe')
    const mutate = t.mock.method(host.settings, 'mutate')
    host.servicesRead.length = 0

    const get = await dispatch(host.web, API_PATH, { peer: peer ?? null })
    const post = await dispatch(host.web, API_PATH, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ op: 'clear-legacy' }),
      onReadBody,
      peer: peer ?? null,
    })
    for (const response of [get, post]) {
      assert.equal(response.status, status, response.body)
      assert.equal(jsonBody(response).entries, undefined)
      assert.equal(jsonBody(response).view, undefined)
    }
    for (const call of [...fsCalls, describe, mutate, onReadConfig, onReadBody]) assert.equal(call.mock.callCount(), 0)
    assert.deepEqual(host.servicesRead, peer ? [] : ['connection', 'connection'])
    assert.deepEqual(host.fs.files(), files)
    assert.deepEqual(host.settings.userSection(), user)
  })
}

test('0.4 non-owner share-viewer peer gets 403 on GET and POST with zero roster reads, writes or locks', async t => {
  const files = { '/roster/reader.yaml': 'description: fixture role\n' }
  const user = { entries: { legacy: { description: 'fixture legacy role' } } }
  const host = makeHost({
    rosterFiles: files,
    user,
    connection: { admit: () => ({ peer: ownerPeer }) },
  })
  const fsCalls = (['readdir', 'readFile', 'mkdir', 'writeFile', 'rename', 'unlink'] as const)
    .map(op => t.mock.method(host.fs, op))
  const describe = t.mock.method(host.settings, 'describe')
  const mutate = t.mock.method(host.settings, 'mutate')
  const onReadConfig = t.mock.fn()
  const onReadBody = t.mock.fn()
  host.servicesRead.length = 0

  const shareViewer = { principal: { kind: 'share-viewer' } }
  const get = await dispatch(host.web, API_PATH, { peer: shareViewer })
  const post = await dispatch(host.web, API_PATH, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ op: 'clear-legacy' }),
    onReadBody,
    peer: shareViewer,
  })
  assert.equal(get.status, 403, get.body)
  assert.equal(jsonBody(get)['error'], 'forbidden')
  assert.equal(post.status, 403, post.body)
  assert.equal(jsonBody(post)['error'], 'forbidden')
  for (const call of [...fsCalls, describe, mutate, onReadConfig, onReadBody]) assert.equal(call.mock.callCount(), 0)
  assert.deepEqual(host.servicesRead, [], 'an explicit peer must not consult the legacy connection service')
  assert.deepEqual(host.fs.files(), files)
  assert.deepEqual(host.settings.userSection(), user)
})

test('0.4 aborted peer signal returns 401 before any roster access', async t => {
  const host = makeHost({
    baseEntries: { 'good-entry': { ...ENTRY } },
    connection: { admit: () => ({ peer: ownerPeer }) },
  })
  const controller = new AbortController()
  controller.abort()
  const peer = { principal: { kind: 'owner' }, signal: controller.signal }
  const fsCalls = (['readdir', 'readFile', 'mkdir', 'writeFile', 'rename', 'unlink'] as const)
    .map(op => t.mock.method(host.fs, op))
  const onReadBody = t.mock.fn()
  host.servicesRead.length = 0

  const get = await dispatch(host.web, API_PATH, { peer })
  const post = await dispatch(host.web, API_PATH, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ op: 'clear-legacy' }),
    onReadBody,
    peer,
  })
  for (const response of [get, post]) {
    assert.equal(response.status, 401, response.body)
    assert.equal(jsonBody(response)['error'], 'unauthorized')
  }
  for (const call of [...fsCalls, onReadBody]) assert.equal(call.mock.callCount(), 0)
  assert.deepEqual(host.servicesRead, [])
})

test('0.4 owner peer without signal remains accepted', async () => {
  const host = hostWith()
  const res = await dispatch(host.web, API_PATH, { peer: { principal: { kind: 'owner' } } })
  assert.equal(res.status, 200, res.body)
  assert.equal(jsonBody(res)['ok'], true)
})

test('settings admission precedes method and content-type checks', async () => {
  const host = makeHost({ connection: { admit: () => ({ rejection: 401 }) } })
  for (const method of ['PUT', 'POST']) {
    const res = await dispatch(host.web, API_PATH, { method, peer: null })
    assert.equal(res.status, 401, res.body)
  }
})

test('the required native route accepts an admitted owner without consulting the legacy service', async () => {
  const host = hostWith({ connection: { admit() { throw new Error('legacy service should not run') } } })
  assert.equal(host.web.routes.get(API_PATH)?.auth, 'required')
  assert.equal((await dispatch(host.web, API_PATH)).status, 200)
  const saved = await postJson(host.web, { op: 'save', entries: { 'good-entry': { description: 'updated' } } })
  assert.equal(saved.status, 200, saved.body)
  assert.equal(parseYaml(host.fs.files()['/roster/good-entry.yaml']).description, 'updated')
  assert.ok(!host.servicesRead.includes('connection'))
})

test('the old route looks up the current connection service on each request and accepts its owner', async () => {
  const options: HostOptions = { rosterFiles: { '/roster/reader.yaml': 'description: initial\n' } }
  const host = makeHost(options)
  const get = () => dispatch(host.web, API_PATH, { peer: null })
  assert.equal((await get()).status, 503)

  const service = {
    checks: 0,
    admit(req: IncomingMessage) {
      this.checks++
      assert.equal(req.method, this.checks === 1 ? 'GET' : 'POST')
      return { peer: ownerPeer }
    },
  }
  options.connection = service
  const open = await get()
  assert.equal(open.status, 200, open.body)
  const saved = await dispatch(host.web, API_PATH, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ op: 'save-entry', id: 'reader', expectedHash: jsonBody(open).hash, entry: { description: 'updated' } }),
    peer: null,
  })
  assert.equal(saved.status, 200, saved.body)
  assert.equal(service.checks, 2)
  assert.deepEqual(parseYaml(host.fs.files()['/roster/reader.yaml']), { description: 'updated' })

  options.connection = { admit: () => ({ rejection: 401 }) }
  assert.equal((await get()).status, 401)
  assert.equal(host.servicesRead.filter(name => name === 'connection').length, 4)
})

for (const profileName of [undefined, 'desktop', 'unsafe.']) {
  test(`catalog, group detail, delegation and settings GET perform no filesystem writes (${profileName ?? 'no profile'})`, async t => {
    const host = makeHost({
      profileName,
      subagentProviders: ['spawn'],
      baseEntries: { reader: { description: 'already migrated' } },
      rosterFiles: {
        '/roster/reader.yaml': 'description: reader\n',
        '/roster/_profiles/desktop/reader.yaml': 'inherit: true\n',
        '/roster/_groups/editors.yaml': 'description: editors\nmembers:\n  - slot: reviewer\n    role: reader\n',
      },
    })
    const writes = (['mkdir', 'writeFile', 'rename', 'unlink'] as const).map(op => t.mock.method(host.fs, op))
    const exec = { agent: { id: 'parent' }, signal: new AbortController().signal }
    const list = host.tools.get('list_subagents')!
    await list.execute({}, exec)
    await list.execute({ kind: 'groups' }, exec)
    await list.execute({ group_id: 'editors' }, exec)
    await host.tools.get('delegate')!.execute({ group_id: 'editors', slot: 'reviewer', prompt: 'read' }, exec)
    assert.equal(host.subagentStarts.length, 1)
    assert.equal((await dispatch(host.web, API_PATH)).status, 200)
    for (const write of writes) assert.equal(write.mock.callCount(), 0)
  })
}

test('maintenance rechecks missing roles, orphan overlays and stale bindings after acquiring the lock', async () => {
  const host = makeHost({
    profileName: 'desktop',
    baseEntries: { legacy: { description: 'old settings' } },
    rosterFiles: {
      '/roster/reader.yaml': 'description: reader\n',
      '/roster/_profiles/desktop/reader.yaml': 'model: outdated\nboundHash: deadbeefdeadbeef\n',
      '/roster/_profiles/other/revived.yaml': 'inherit: true\n',
      '/roster/_profiles/other/gone.yaml': 'inherit: true\n',
    },
  })
  const binding = routeBinding({ description: 'reader' })
  const newOverlay = `model: updated\nboundHash: ${binding}\n`
  const write = host.fs.writeFile.bind(host.fs)
  let locks = 0
  host.fs.writeFile = async (file, data, flag) => {
    if (flag === 'wx') {
      locks++
      await write('/roster/legacy.yaml', 'description: concurrent migration\n')
      await write('/roster/revived.yaml', 'description: concurrent creation\n')
      await write('/roster/_profiles/desktop/reader.yaml', newOverlay)
    }
    await write(file, data, flag)
  }
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200, res.body)
  const files = host.fs.files()
  assert.equal(files['/roster/legacy.yaml'], 'description: concurrent migration\n')
  assert.equal(files['/roster/_profiles/desktop/reader.yaml'], newOverlay)
  assert.equal(files['/roster/_profiles/other/revived.yaml'], 'inherit: true\n')
  assert.equal(files['/roster/_profiles/other/gone.yaml'], undefined)
  assert.equal((await dispatch(host.web, API_PATH)).status, 200)
  assert.equal(locks, 1)
})

test('a busy directory serves an ignored stale binding and cleans it when the writer leaves', async () => {
  const lock = '/roster/.roster-write.lock'
  const overlay = '/roster/_profiles/desktop/reader.yaml'
  const host = makeHost({ profileName: 'desktop', rosterFiles: {
    [lock]: 'another host',
    '/roster/reader.yaml': 'description: reader\nmodel: current\n',
    [overlay]: 'model: stale\nboundHash: deadbeefdeadbeef\n',
  } })
  const busy = await dispatch(host.web, API_PATH)
  assert.equal(busy.status, 200)
  const entries = jsonBody(busy)['entries'] as Record<string, { model: string }>
  assert.equal(entries.reader.model, 'current')
  assert.ok(host.fs.files()[overlay])
  assert.equal(host.fs.files()[lock], 'another host')
  await host.fs.unlink(lock)
  assert.equal((await dispatch(host.web, API_PATH)).status, 200)
  assert.equal(host.fs.files()[overlay], undefined)
})

test('GET returns the roster view and filters schema-invalid legacy ids out', async () => {
  // A hand-written key like `bad_key` passes z.dict but violates ENTRY_ID;
  // it must be hidden from every view (red-team finding #2).
  const host = hostWith({
    baseEntries: { 'good-entry': { ...ENTRY }, bad_key: { description: 'orphaned' } },
  })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body['ok'], true)
  assert.equal(body['writable'], true)
  assert.equal(typeof body['hash'], 'string')
  assert.equal(body['dir'], '/roster')
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>), ['good-entry'])
})

test('GET surfaces roster-file diagnostics alongside the surviving entries', async () => {
  const host = makeHost({
    rosterFiles: {
      '/roster/broken.yaml': 'description: [unclosed',
      '/roster/unknown-key.yaml': 'description: x\ntypo_field: y\n',
    },
  })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>), [])
  const diagnostics = body['diagnostics'] as Array<{ severity: string }>
  assert.equal(diagnostics.length, 2)
  assert.ok(diagnostics.every((item) => item.severity === 'error'))
})

test('GET marks a legacy row shadowed by a file with an info diagnostic', async () => {
  const host = makeHost({
    baseEntries: { shadowed: { description: 'old copy' } },
    rosterFiles: { '/roster/shadowed.yaml': 'description: new copy\n' },
  })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  const shadowed = (body['entries'] as Record<string, Record<string, unknown>>)['shadowed']
  assert.equal(shadowed?.['description'], 'new copy', 'the file wins')
  assert.equal(shadowed?.['source'], undefined, 'the shadowing row serves from the file, not legacy')
  const diagnostics = body['diagnostics'] as Array<{ severity: string, id?: string }>
  const info = diagnostics.find((item) => item.id === 'shadowed')
  assert.equal(info?.severity, 'info')
})

test('GET surfaces the settingsFailure diagnostic as 503 + message', async () => {
  const host = hostWith({ failRegister: true })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 503)
  const body = jsonBody(res)
  assert.equal(body['error'], 'not-ready')
  assert.match(String(body['message']), /注册失败/)
})

test('POST rejects a non-JSON content type (415)', async () => {
  const host = hostWith()
  const res = await dispatch(host.web, API_PATH, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', host: '127.0.0.1:3080' },
    body: '{}',
  })
  assert.equal(res.status, 415)
  assert.equal(jsonBody(res)['error'], 'content-type-json-required')
})

test('POST rejects a cross-origin write (403)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: {} }, { origin: 'https://evil.example' })
  assert.equal(res.status, 403)
  assert.equal(jsonBody(res)['error'], 'cross-origin-forbidden')
})

test('POST allows a missing Origin header (curl-style clients)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: { 'new-entry': { ...ENTRY } } })
  assert.equal(res.status, 200)
})

test('POST allows a loopback Origin even when the host header differs', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: { 'new-entry': { ...ENTRY } } }, { origin: 'http://127.0.0.1:9999' })
  assert.equal(res.status, 200)
})

test('POST rejects a body over the 1 MiB cap (413)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, Buffer.alloc((1 << 20) + 1, 0x78))
  assert.equal(res.status, 413)
  assert.equal(jsonBody(res)['error'], 'body-too-large')
})

test('POST rejects malformed JSON (400 bad-json)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, '{not json')
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'bad-json')
})

test('POST save requires an entries object (400 entries-object-required)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: [] })
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'entries-object-required')
})

test('POST save rejects schema-invalid entry ids (400 invalid-entry-id)', async () => {
  // `__proto__` must be an OWN key of the payload — an object literal would
  // set the prototype instead, so parse it from a JSON string.
  const cases: Array<Record<string, unknown>> = [
    JSON.parse('{"__proto__": {"description": "pollute"}}') as Record<string, unknown>,
    { 'bad_key': { ...ENTRY } },
    { BadKey: { ...ENTRY } },
    { '-leading-dash': { ...ENTRY } },
    { con: { ...ENTRY } },
    { [`${'a'.repeat(65)}`]: { ...ENTRY } },
  ]
  for (const entries of cases) {
    const host = hostWith()
    const res = await postJson(host.web, { op: 'save', entries })
    assert.equal(res.status, 400, JSON.stringify(entries))
    assert.equal(jsonBody(res)['error'], 'invalid-entry-id')
  }
})

test('POST save rejects entries failing the entry schema (400 rejected)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: { 'no-description': {} } })
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'rejected')
})

test('POST save rejects unknown fields loudly instead of dropping them (400 rejected)', async () => {
  // A typo'd field must not silently vanish into the default.
  const host = hostWith()
  const res = await postJson(host.web, {
    op: 'save',
    entries: { typo: { description: 'x', backgroundmode: 'continuable' } },
  })
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'rejected')
  assert.match(String(jsonBody(res)['message']), /backgroundmode/)
})

test('POST save snapshot writes files and unsets legacy rows absent from the payload', async () => {
  const host = hostWith({
    user: { subagentProvider: 'fork', entries: { 'stale-entry': { ...ENTRY } } },
  })
  const res = await postJson(host.web, { op: 'save', entries: { 'fresh-entry': { ...ENTRY } } })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>), ['fresh-entry'])
  // The fresh row became a roster file…
  const files = host.fs.files()
  const written = files['/roster/fresh-entry.yaml']
  assert.match(String(written), /description: fake role for tests/)
  // …and the stale legacy row was removed from settings (files win — a
  // surviving legacy copy would resurrect the entry on the next read).
  assert.equal((host.settings.userSection()?.['entries'] as Record<string, unknown>)?.['stale-entry'], undefined)
  // Other top-level user keys survive the legacy unset.
  assert.equal(host.settings.userSection()?.['subagentProvider'], 'fork')
})

test('POST save carries enabled:false into the file and the wire view', async () => {
  const host = hostWith()
  const res = await postJson(host.web, {
    op: 'save',
    entries: { sleeping: { ...ENTRY, enabled: false } },
  })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal((body['entries'] as Record<string, Record<string, unknown>>)['sleeping']?.['enabled'], false)
  const written = host.fs.files()['/roster/sleeping.yaml']
  assert.deepEqual(parseYaml(String(written) as string), {
    description: 'fake role for tests',
    enabled: false,
  })
})

test('POST save strips the editor provenance marker before persisting', async () => {
  const host = hostWith()
  const res = await postJson(host.web, {
    op: 'save',
    entries: { promoted: { ...ENTRY, source: 'legacy' } },
  })
  assert.equal(res.status, 200)
  const written = parseYaml(String(host.fs.files()['/roster/promoted.yaml']) as string) as Record<string, unknown>
  assert.equal(written['source'], undefined)
})

test('POST save accepts any toolFilter names — delegate-time restrict is the enforcement', async () => {
  // The harness keeps every model-facing tool on the agent plane (global layer
  // empty by design), and the set a child inherits depends on the parent at
  // delegate time; no host-plane probe can enumerate it exactly. tools.restrict
  // at child composition validates loudly with a precise "known global tools: …"
  // error, which is the real guard. A save-time pre-check produced false
  // rejections that broke the settings UI for legitimate deny lists
  // (0.2.2–0.2.4; removed in 0.2.5).
  const host = hostWith()
  const res = await postJson(host.web, {
    op: 'save',
    entries: {
      'reader-role': { ...ENTRY, toolFilter: { deny: ['write', 'edit', 'todo_write'] } },
      'maybe-typo': { ...ENTRY, toolFilter: { deny: ['ghost-tool'] } },
    },
  })
  assert.equal(res.status, 200)
  assert.equal(jsonBody(res)['ok'], true)
})

test('POST save with a stale expectedHash conflicts (409) and carries the fresh view', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: { 'new-entry': { ...ENTRY } }, expectedHash: 'stale-hash' })
  assert.equal(res.status, 409)
  const body = jsonBody(res)
  assert.equal(body['error'], 'conflict')
  // k3-helper review: the 409 must carry the fresh view (nested in `view`,
  // matching the client's writeView contract) so the editor can merge and
  // re-apply instead of blind-retrying.
  const view = body['view'] as Record<string, unknown>
  assert.ok((view['entries'] as Record<string, unknown>)['good-entry'] !== undefined)
  assert.equal(typeof view['hash'], 'string')
  assert.equal(typeof view['legacyCount'], 'number')
})

test('POST save ignores a non-string expectedHash (documented leniency)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'save', entries: { 'new-entry': { ...ENTRY } }, expectedHash: 0.5 })
  assert.equal(res.status, 200)
})

test('POST delete removes the file and the legacy copy; invalid ids are rejected', async () => {
  const host = hostWith({ baseEntries: {}, user: { entries: { doomed: { ...ENTRY } } }, rosterFiles: { '/roster/filed.yaml': 'description: x\n' } })
  const doomed = await postJson(host.web, { op: 'delete', id: 'doomed' })
  assert.equal(doomed.status, 200)
  assert.deepEqual(Object.keys(jsonBody(doomed)['entries'] as Record<string, unknown>), ['filed'])
  assert.equal((host.settings.userSection()?.['entries'] as Record<string, unknown>)?.['doomed'], undefined)

  const filed = await postJson(host.web, { op: 'delete', id: 'filed' })
  assert.equal(filed.status, 200)
  assert.deepEqual(Object.keys(jsonBody(filed)['entries'] as Record<string, unknown>), [])
  assert.equal(host.fs.files()['/roster/filed.yaml'], undefined)

  const bad = await postJson(host.web, { op: 'delete', id: '__proto__' })
  assert.equal(bad.status, 400)
  assert.equal(jsonBody(bad)['error'], 'invalid-id')
})

test('readonly settings no longer block roster writes; legacy-only deletes just skip the unset', async () => {
  // Files are not the settings service: FS errors surface per op (500), and a
  // read-only settings service only means the legacy copy cannot be unset.
  const host = hostWith({ writable: false })
  const save = await postJson(host.web, { op: 'save', entries: { 'new-entry': { ...ENTRY } } })
  assert.equal(save.status, 200)
  assert.ok(host.fs.files()['/roster/new-entry.yaml'] !== undefined)
})

test('clean no-legacy host: deleting an unknown id is a no-op success (004 gate)', async () => {
  // Platform gate: "从干净无 legacy 启动验证 no-op 删除" — verify a
  // successful response with no phantom entry and no legacy rows reported.
  const host = makeHost({ settingsShape: 'forms', formsRawOmitsDefaults: true, baseEntries: {} })
  const before = jsonBody(await dispatch(host.web, API_PATH))
  assert.equal(before['legacyCount'], 0)
  const res = await postJson(host.web, { op: 'delete', id: 'ghost' })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>), [])
  assert.equal(body['legacyCount'], 0)
})

test('delete answers exactly once and the readonly legacy warning survives to the client', async () => {
  // The delete branch used to fall through to the shared tail send, so the
  // warning-carrying response was immediately overwritten by a second bare
  // send (the real host would throw ERR_HTTP_HEADERS_SENT). The MockRes
  // double-send guard now turns any regression back into a loud failure.
  const host = hostWith({ writable: false, baseEntries: { doomed: { ...ENTRY } } })
  const res = await postJson(host.web, { op: 'delete', id: 'doomed' })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  const diagnostics = (body['diagnostics'] ?? []) as Array<{ severity: string, message: string }>
  assert.ok(diagnostics.some((d) => d.severity === 'warning'), 'the read-only legacy warning must not be overwritten')
})

test('POST clear-legacy unsets the migrated legacy copies and reports the count', async () => {
  // Legacy entries live in the settings user layer (the settings.yaml
  // document); the first read migrates them into roster files, so every
  // legacy copy is "shadowed" and safe to clear.
  const host = hostWith({ user: { entries: { alpha: { ...ENTRY }, beta: { description: 'beta role' } } } })
  const before = await dispatch(host.web, API_PATH)
  assert.equal((jsonBody(before)['legacyCount'] as number | undefined) ?? 0, 2, 'both legacy copies are shadowed by files')
  assert.ok(host.fs.files()['/roster/alpha.yaml'] !== undefined, 'migration exported alpha before clearing')

  const res = await postJson(host.web, { op: 'clear-legacy' })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body['legacyCount'], 0)
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>).sort(), ['alpha', 'beta'], 'the roster files keep serving')
  assert.deepEqual(host.settings.userSection()?.['entries'], {}, 'settings.yaml entries are now empty')
})

test('POST clear-legacy with read-only settings fails loudly (403 readonly)', async () => {
  // A silent 200 here would be a false success: the user believes the
  // rollback copies are gone when they are not (red team A7).
  const host = hostWith({ writable: false, baseEntries: { alpha: { ...ENTRY } } })
  const res = await postJson(host.web, { op: 'clear-legacy' })
  assert.equal(res.status, 403)
  assert.equal(jsonBody(res)['error'], 'readonly')
  assert.ok(host.fs.files()['/roster/alpha.yaml'] !== undefined)
})

// ── DSH ≥0.1.7 SettingsForms seam (profile entry id = `subagent-library`) ──

test('SettingsForms host: GET reads the profile entry and serves the roster', async () => {
  const host = makeHost({
    settingsShape: 'forms',
    baseEntries: { alpha: { ...ENTRY } },
    rosterFiles: { '/roster/alpha.yml': 'description: file copy\n' },
  })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(body['dir'], '/roster')
  // alpha is served by the .yml file; the legacy settings copy is shadowed.
  assert.equal((body['entries'] as Record<string, unknown>)['alpha'] !== undefined, true)
  assert.equal(body['legacyCount'], 1)
})

test('SettingsForms host: clear-legacy edits the profile patch via configEditor', async () => {
  const host = makeHost({
    settingsShape: 'forms',
    baseEntries: { alpha: { ...ENTRY } },
    rosterFiles: { '/roster/alpha.yml': 'description: file copy\n' },
  })
  const res = await postJson(host.web, { op: 'clear-legacy' })
  assert.equal(res.status, 200)
  assert.equal(jsonBody(res)['legacyCount'], 0)
  assert.deepEqual(host.forms.userEntries(), {}, 'legacy entries removed via configEditor')
  assert.equal(host.forms.revision() > 41, true, 'configEditor advanced the revision')
  // The roster file keeps serving.
  assert.equal((jsonBody(await dispatch(host.web, API_PATH))['entries'] as Record<string, unknown>)['alpha'] !== undefined, true)
})

test('SettingsForms host: read-only settings skips legacy unset with a warning diagnostic', async () => {
  const host = makeHost({
    settingsShape: 'forms',
    writable: false,
    baseEntries: { doomed: { ...ENTRY } },
    rosterFiles: { '/roster/doomed.yml': 'description: doomed\n' },
  })
  const res = await postJson(host.web, { op: 'delete', id: 'doomed' })
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  const diagnostics = (body['diagnostics'] ?? []) as Array<{ severity: string, message: string }>
  assert.ok(diagnostics.some((item) => item.severity === 'warning' && /旧副本/.test(item.message)), 'the resurrection risk must be surfaced')
  // Under read-only settings the legacy copy survives and LEGITIMATELY keeps
  // serving — that is exactly what the warning diagnostic declares.
  assert.equal((body['entries'] as Record<string, unknown>)['doomed'] !== undefined, true)
  assert.equal(host.forms.userEntries()['doomed'] !== undefined, true, 'legacy copy untouched under read-only')
})

test('.yml row with identical content still converges on save (no skip-deadlock)', async () => {
  // Red team #3: an unchanged-content retry after a failed convergence used
  // to hit skip-identical forever, leaving the duplicate-id error in place.
  const host = makeHost({ rosterFiles: { '/roster/reader.yml': 'description: original file\n' } })
  const res = await postJson(host.web, { op: 'save', entries: { reader: { description: 'original file' } } })
  assert.equal(res.status, 200)
  assert.equal(host.fs.files()['/roster/reader.yml'], undefined, 'the .yml must be converged away')
  assert.match(String(host.fs.files()['/roster/reader.yaml']), /description: original file/)
  const diagnostics = (jsonBody(res)['diagnostics'] ?? []) as Array<{ message: string }>
  assert.ok(!diagnostics.some((item) => /相同 id/.test(item.message)))
})

// ── SUB-COMPAT-017-002: sweep failures are surfaced, never swallowed ────────

/** Wrap the host FsPort's unlink so removing `pathSuffix` keeps failing until
 *  `release()` is called (simulating a persistent Windows AV lock). */
function withStuckUnlink(host: MockHost, pathSuffix: string): { release: () => void } {
  const original = host.fs.unlink.bind(host.fs)
  let stuck = true
  const flaky = async (path: string): Promise<void> => {
    if (stuck && path.replaceAll('\\', '/').endsWith(pathSuffix)) {
      throw Object.assign(new Error('EPERM: file locked'), { code: 'EPERM' })
    }
    return original(path)
  }
  ;(host.fs as { unlink: typeof flaky }).unlink = flaky
  return {
    release() {
      ;(host.fs as { unlink: typeof flaky }).unlink = original
    },
  }
}

test('convergence write failing under a persistent lock fails the save loudly (500)', async () => {
  const host = makeHost({ rosterFiles: { '/roster/stuck.yml': 'description: same\n' } })
  const lock = withStuckUnlink(host, 'stuck.yml')
  const res = await postJson(host.web, { op: 'save', entries: { stuck: { description: 'same' } } })
  assert.equal(res.status, 500)
  assert.equal(jsonBody(res)['error'], 'write-failed')
  // The canonical .yaml WAS written before the sweep failed — a dual-file
  // state that loadRoster reports as a duplicate-id conflict (visible, never
  // silent).
  assert.ok(host.fs.files()['/roster/stuck.yaml'] !== undefined)
  assert.ok(host.fs.files()['/roster/stuck.yml'] !== undefined)
})

test('after the fault clears, the next identical save converges via the skip path', async () => {
  const host = makeHost({ rosterFiles: { '/roster/stuck.yml': 'description: same\n' } })
  const lock = withStuckUnlink(host, 'stuck.yml')
  await postJson(host.web, { op: 'save', entries: { stuck: { description: 'same' } } })
  lock.release()
  // Previous save left dual files; this retry finds the canonical .yaml row
  // with identical content → skip path → sweep now succeeds → residue gone,
  // no warning.
  const res = await postJson(host.web, { op: 'save', entries: { stuck: { description: 'same' } } })
  assert.equal(res.status, 200)
  assert.equal(host.fs.files()['/roster/stuck.yml'], undefined)
  const diagnostics = (jsonBody(res)['diagnostics'] ?? []) as Array<{ message: string }>
  assert.ok(!diagnostics.some((item) => /残留清除失败/.test(item.message)))
})

test('a skip-path sweep failure surfaces as a warning while the save itself succeeds', async () => {
  const host = makeHost({
    rosterFiles: {
      '/roster/stuck.yaml': 'description: same\n',
      '/roster/stuck.yml': 'description: old residue\n',
    },
  })
  const lock = withStuckUnlink(host, 'stuck.yml')
  const res = await postJson(host.web, { op: 'save', entries: { stuck: { description: 'same' } } })
  assert.equal(res.status, 200)
  const diagnostics = (jsonBody(res)['diagnostics'] ?? []) as Array<{ severity: string, message: string }>
  assert.ok(diagnostics.some((item) => item.severity === 'warning' && /残留清除失败/.test(item.message)), 'must not be silent')
  assert.equal(host.fs.files()['/roster/stuck.yml'] !== undefined, true)
  lock.release()
})

test('POST save skips byte-identical rows — untouched files keep hand-written comments', async () => {
  // Red team A1: a settings-page save used to rewrite EVERY file as generated
  // YAML, destroying hand-written comments in rows the user never opened.
  const host = makeHost({
    rosterFiles: {
      '/roster/keep.yaml': '# 手写注释：别动我的排版\ndescription: keep me\n',
      '/roster/touch.yaml': 'description: old text\n',
    },
  })
  const res = await postJson(host.web, {
    op: 'save',
    entries: {
      keep: { description: 'keep me' },
      touch: { description: 'new text' },
    },
  })
  assert.equal(res.status, 200)
  assert.match(String(host.fs.files()['/roster/keep.yaml']), /# 手写注释/, 'unchanged row must not be rewritten')
  assert.match(String(host.fs.files()['/roster/touch.yaml']), /description: new text/)
})

// ── SUB-ROSTER-YML-001 regression: .yml entries must share the .yaml lifecycle ──

test('.yml entry can be deleted directly — no resurrection on re-read', async () => {
  // The platform's minimal repro: a .yml-only entry returned HTTP 200 on
  // delete but the file survived and the entry reappeared on the next GET.
  const host = makeHost({ rosterFiles: { '/roster/reader.yml': 'description: original file\n' } })
  const view = jsonBody(await dispatch(host.web, API_PATH))
  assert.ok((view['entries'] as Record<string, unknown>)['reader'] !== undefined)
  const res = await postJson(host.web, { op: 'delete', id: 'reader', expectedHash: view['hash'] })
  assert.equal(res.status, 200)
  assert.equal(host.fs.files()['/roster/reader.yml'], undefined)
  assert.equal(host.fs.files()['/roster/reader.yaml'], undefined)
  const after = jsonBody(await dispatch(host.web, API_PATH))
  assert.deepEqual(Object.keys(after['entries'] as Record<string, unknown>), [], 'must not resurrect')
})

test('full-snapshot save {} removes a .yml-only entry', async () => {
  const host = makeHost({ rosterFiles: { '/roster/reader.yml': 'description: original file\n' } })
  const res = await postJson(host.web, { op: 'save', entries: {} })
  assert.equal(res.status, 200)
  assert.deepEqual(Object.keys(jsonBody(res)['entries'] as Record<string, unknown>), [])
  assert.equal(host.fs.files()['/roster/reader.yml'], undefined)
})

test('editing a .yml entry converges to a single .yaml; delete then sticks', async () => {
  const host = makeHost({ rosterFiles: { '/roster/reader.yml': 'description: original file\n' } })
  const res = await postJson(host.web, { op: 'save', entries: { reader: { description: 'updated' } } })
  assert.equal(res.status, 200)
  assert.equal(host.fs.files()['/roster/reader.yml'], undefined, 'the .yml sibling must be converged away')
  assert.match(String(host.fs.files()['/roster/reader.yaml']), /description: updated/)
  const diagnostics = (jsonBody(res)['diagnostics'] ?? []) as Array<{ message: string }>
  assert.ok(!diagnostics.some((item) => /相同 id/.test(item.message)), 'no duplicate-id conflict may appear')
  const del = await postJson(host.web, { op: 'delete', id: 'reader' })
  assert.equal(del.status, 200)
  assert.deepEqual(Object.keys(jsonBody(del)['entries'] as Record<string, unknown>), [])
  assert.equal(host.fs.files()['/roster/reader.yaml'], undefined, 'no resurrection after delete')
})

test('.yml file coexisting with a legacy copy: save converges and keeps one file', async () => {
  const host = makeHost({
    user: { entries: { reader: { description: 'legacy copy' } } },
    rosterFiles: { '/roster/reader.yml': 'description: file copy\n' },
  })
  const res = await postJson(host.web, { op: 'save', entries: { reader: { description: 'edited' } } })
  assert.equal(res.status, 200)
  assert.equal(host.fs.files()['/roster/reader.yml'], undefined)
  assert.match(String(host.fs.files()['/roster/reader.yaml']), /description: edited/)
  const diagnostics = (jsonBody(res)['diagnostics'] ?? []) as Array<{ message: string }>
  assert.ok(!diagnostics.some((item) => /相同 id/.test(item.message)))
})

test('POST rejects an unknown op (400 unknown-op)', async () => {
  const host = hostWith()
  const res = await postJson(host.web, { op: 'explode' })
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'unknown-op')
})

test('unsupported methods get 405', async () => {
  const host = hostWith()
  const res = await dispatch(host.web, API_PATH, { method: 'PUT', headers: { host: '127.0.0.1:3080' } })
  assert.equal(res.status, 405)
  assert.equal(jsonBody(res)['error'], 'method-not-allowed')
})

const workerGroup = { description: 'Two tasks', members: [
  { slot: 'first', role: 'worker', assignment: 'Review' }, { slot: 'second', role: 'worker' },
] }
const openView = async (host: MockHost) => jsonBody(await dispatch(host.web, API_PATH))
const writeCurrent = async (host: MockHost, payload: Record<string, unknown>) =>
  postJson(host.web, { expectedHash: (await openView(host)).hash, ...payload })

test('group writes require versions, preserve slot order and never rewrite role files', async () => {
  const worker = '# hand written\ndescription: worker\n'
  const host = makeHost({ rosterFiles: { '/roster/worker.yaml': worker }, subagentProviders: ['spawn'] })
  for (const op of ['save-group', 'delete-group', 'save-entry']) {
    const response = await postJson(host.web, { op, id: 'crew' })
    assert.equal(response.status, 400)
    assert.equal(jsonBody(response).error, 'expected-hash-required')
  }
  const saved = await writeCurrent(host, { op: 'save-group', id: 'crew', group: workerGroup })
  assert.equal(saved.status, 200, saved.body)
  const view = jsonBody(saved)
  const group = (view.groups as Record<string, typeof workerGroup>).crew
  assert.deepEqual(group.members, workerGroup.members.map(m => ({ ...m, launchable: true })))
  assert.deepEqual(view.roleUsages, { worker: [{ groupId: 'crew', slot: 'first' }, { groupId: 'crew', slot: 'second' }] })
  assert.deepEqual(parseYaml(host.fs.files()['/roster/_groups/crew.yaml']), workerGroup)
  const echoed = await writeCurrent(host, { op: 'save-group', id: 'crew', group })
  assert.equal(echoed.status, 200, echoed.body)
  assert.deepEqual(parseYaml(host.fs.files()['/roster/_groups/crew.yaml']), workerGroup)
  const removed = await writeCurrent(host, { op: 'delete-group', id: 'crew' })
  assert.equal(removed.status, 200)
  assert.deepEqual(host.fs.files(), { '/roster/worker.yaml': worker })
})

test('disabled groups protect direct and snapshot deletes before any row is written', async () => {
  const host = makeHost({ rosterFiles: { '/roster/worker.yaml': 'description: worker\n' } })
  await writeCurrent(host, { op: 'save-group', id: 'crew', group: { ...workerGroup, enabled: false } })
  const files = host.fs.files()
  for (const body of [{ op: 'save', entries: { fresh: ENTRY } }, { op: 'delete', id: 'worker' }]) {
    const res = await postJson(host.web, body)
    assert.equal(res.status, 409)
    assert.equal(jsonBody(res).error, 'role-in-use')
    assert.deepEqual(jsonBody(res).references, [{ groupId: 'crew', slot: 'first' }, { groupId: 'crew', slot: 'second' }])
    assert.ok(jsonBody(res).view)
    assert.deepEqual(host.fs.files(), files)
  }
  assert.equal((await writeCurrent(host, { op: 'save-entry', id: 'worker', entry: { ...ENTRY, enabled: false } })).status, 200)
})

test('new references must exist; a remaining dangling slot stays editable', async () => {
  const host = makeHost({ rosterFiles: { '/roster/worker.yaml': 'description: worker\n' } })
  const invalid = await writeCurrent(host, { op: 'save-group', id: 'crew', group: { ...workerGroup, members: [{ slot: 'x', role: 'missing' }] } })
  assert.equal(invalid.status, 400)
  assert.equal(jsonBody(invalid).error, 'invalid-reference')
  await writeCurrent(host, { op: 'save-group', id: 'crew', group: workerGroup })
  await host.fs.unlink('/roster/worker.yaml')
  const repaired = await writeCurrent(host, { op: 'save-group', id: 'crew', group: { ...workerGroup, members: [workerGroup.members[1]] } })
  assert.equal(repaired.status, 200)
  const result = jsonBody(repaired).groups as Record<string, {members: {launchable: boolean, reason: string}[]}>
  assert.equal(result.crew.members[0].launchable, false)
  assert.match(result.crew.members[0].reason, /worker/)
})

test('unreadable groups and broken roles with legacy copies block destructive updates', async () => {
  const host = makeHost({ baseEntries: { damaged: ENTRY }, rosterFiles: {
    '/roster/_groups/crew.yaml': 'bad: [\n', '/roster/worker.yaml': 'description: worker\n',
    '/roster/damaged.yaml': 'bad: [\n', '/roster/_profiles/desktop/damaged.yaml': 'provider: saved\n',
  } })
  const view = await openView(host)
  const files = host.fs.files()
  assert.equal((view.entries as Record<string, {launchable: boolean}>).damaged.launchable, false)
  for (const body of [
    { op: 'delete', id: 'worker' }, { op: 'save', entries: { fresh: ENTRY } },
    { op: 'save-group', id: 'crew', group: workerGroup },
    { op: 'save-group', id: 'other', group: { ...workerGroup, members: [{ slot: 'x', role: 'damaged' }] } },
    { op: 'save-entry', id: 'damaged', entry: ENTRY },
  ]) {
    const res = await postJson(host.web, { ...body, expectedHash: view.hash })
    assert.equal(res.status, 503, res.body)
    assert.equal(jsonBody(res).error, 'references-unreadable')
    assert.deepEqual(host.fs.files(), files)
  }
})

test('role edits preserve old mode and tool scope until explicitly cleared', async () => {
  const host = makeHost({ rosterFiles: {
    '/roster/worker.yaml': 'description: saved\ntoolFilter:\n  deny: [edit]\nbackgroundMode: continuable\n',
  } })
  const files = host.fs.files()
  const rejected = await postJson(host.web, { op: 'save', entries: { first: ENTRY, worker: ENTRY } })
  assert.equal(rejected.status, 409)
  assert.equal(jsonBody(rejected).error, 'tool-filter-protected')
  assert.deepEqual(host.fs.files(), files)
  const saved = await writeCurrent(host, { op: 'save-entry', id: 'worker', entry: ENTRY })
  assert.equal(saved.status, 200, saved.body)
  assert.deepEqual(parseYaml(host.fs.files()['/roster/worker.yaml']), { ...ENTRY, backgroundMode: 'continuable', toolFilter: { deny: ['edit'] } })
  const cleared = await writeCurrent(host, { op: 'save-entry', id: 'worker', entry: ENTRY, clearToolFilter: true })
  assert.equal(cleared.status, 200)
  assert.equal(parseYaml(host.fs.files()['/roster/worker.yaml']).toolFilter, undefined)
})

test('explicit inherit pins only this profile and conflicted edits include a fresh view', async () => {
  const shared = '# hand edited\ndescription: worker\nprovider: other\n'
  const host = makeHost({ profileName: 'desktop', rosterFiles: { '/roster/worker.yaml': shared } })
  const before = await openView(host)
  await host.fs.writeFile('/roster/_profiles/web/worker.yaml', 'provider: another\n')
  const pin = await postJson(host.web, { op: 'save-entry', id: 'worker', expectedHash: before.hash, entry: { description: 'worker' }, route: { inherit: true } })
  assert.equal(pin.status, 200, pin.body)
  const overlay = host.fs.files()['/roster/_profiles/desktop/worker.yaml']
  assert.equal(parseYaml(overlay).inherit, true)
  assert.equal(host.fs.files()['/roster/worker.yaml'], shared)
  const renamed = await writeCurrent(host, { op: 'save-entry', id: 'worker', entry: { description: 'new', provider: 'echo' } })
  assert.equal(renamed.status, 200)
  assert.equal(host.fs.files()['/roster/_profiles/desktop/worker.yaml'], overlay)
  assert.equal(parseYaml(host.fs.files()['/roster/worker.yaml']).provider, 'other')
  await host.fs.writeFile('/roster/_profiles/desktop/worker.yaml', 'provider: 9\n')
  const stale = await postJson(host.web, { op: 'save-entry', id: 'worker', entry: ENTRY, expectedHash: jsonBody(renamed).hash })
  assert.equal(stale.status, 409)
  const broken = (jsonBody(stale).view as Record<string, unknown>).hash
  await host.fs.writeFile('/roster/_profiles/desktop/worker.yaml', 'provider: 8\n')
  assert.notEqual((await openView(host)).hash, broken)
})

test('two plugin instances sharing a directory serialize concurrent group creation and role deletion', async () => {
  const a = makeHost({ rosterFiles: { '/roster/worker.yaml': 'description: initial\n' } })
  const b = makeHost()
  Object.assign(b.fs, a.fs)
  const expectedHash = (await openView(a)).hash
  const result = await Promise.all([
    postJson(a.web, { op: 'save-group', id: 'crew', group: workerGroup, expectedHash }),
    postJson(b.web, { op: 'delete', id: 'worker', expectedHash }),
  ])
  assert.deepEqual(result.map(r => r.status).sort(), [200, 409])
  const files = a.fs.files()
  if (files['/roster/_groups/crew.yaml']) assert.ok(files['/roster/worker.yaml'])
  assert.equal(files['/roster/.roster-write.lock'], undefined)
})

test('guardWrite normalizes default ports and host casing, and rejects non-HTTP or foreign origins', async () => {
  const host = hostWith()
  for (const headers of [
    { origin: 'https://dsh.example.com', host: 'dsh.example.com:443' },
    { origin: 'https://dsh.example.com:443', host: 'DSH.EXAMPLE.COM' },
    { origin: 'http://dsh.example.com:80', host: 'dsh.example.com' },
    { origin: 'http://localhost', host: '127.0.0.1:3080' },
  ]) {
    const ok = await postJson(host.web, { op: 'save', entries: { 'good-entry': { ...ENTRY } } }, headers)
    assert.equal(ok.status, 200, `expected 200 for ${JSON.stringify(headers)}, got ${ok.status}: ${ok.body}`)
  }
  for (const headers of [
    { origin: 'file://', host: '127.0.0.1:3080' },
    { origin: 'null', host: '127.0.0.1:3080' },
    { origin: 'https://evil.example.com', host: 'dsh.example.com:443' },
    { origin: 'http://dsh.example.com:443', host: 'dsh.example.com' },
    { origin: 'http://localhost', host: 'dsh.example.com' },
    { origin: 'http://127.0.0.1:3000', host: 'dsh.example.com:443' },
    { origin: 'https://evil@dsh.example.com', host: 'dsh.example.com' },
    { origin: 'https://dsh.example.com/', host: 'dsh.example.com' },
    { origin: 'https://dsh.example.com/path', host: 'dsh.example.com' },
    { origin: 'https://dsh.example.com', host: 'evil@dsh.example.com' },
  ]) {
    const blocked = await postJson(host.web, { op: 'save', entries: { 'good-entry': { ...ENTRY } } }, headers)
    assert.equal(blocked.status, 403, `expected 403 for ${JSON.stringify(headers)}, got ${blocked.status}`)
    assert.equal(jsonBody(blocked)['error'], 'cross-origin-forbidden')
  }
})

test('POST rejects JSON arrays as bad-json', async () => {
  const host = hostWith()
  const res = await postJson(host.web, '[]')
  assert.equal(res.status, 400)
  assert.equal(jsonBody(res)['error'], 'bad-json')
})

test('default entriesDir uses profileContext.home when entriesDir is unset', async () => {
  const host = makeHost({
    rosterDir: '',
    profileName: 'web',
    profileHome: '/isolated-dsh',
    rosterFiles: { '/isolated-dsh/subagents/worker.yaml': 'description: isolated role\n' },
  })
  const res = await dispatch(host.web, API_PATH)
  assert.equal(res.status, 200)
  const body = jsonBody(res)
  assert.equal(String(body['dir']).replaceAll('\\', '/'), '/isolated-dsh/subagents')
  assert.deepEqual(Object.keys(body['entries'] as Record<string, unknown>), ['worker'])
})
