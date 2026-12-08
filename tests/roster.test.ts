/**
 * Roster store tests (SUB-TEST-001): id validation, directory scanning,
 * diagnostics for broken files, hash stability, atomic-write retries and the
 * per-entry idempotent legacy migration — all against the in-memory FsPort.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import * as path from 'node:path'
import { parse as parseYaml } from 'yaml'
import {
  deleteEntryFile,
  loadRoster,
  MAX_ID_LENGTH,
  migrateLegacyEntries,
  parseEntryDocument,
  resolveEntriesDir,
  serializeEntry,
  unlinkWithRetry,
  validateEntryId,
  WIN_RETRY_DELAYS,
  writeEntryFile,
  type Entry,
  type FsPort,
} from '../src/roster.ts'
import { makeMemFs } from './helpers.ts'
import { loadGroups, lockRoster, parseGroup } from '../src/groups.ts'

const ENTRY: Entry = {
  description: 'fake role',
  provider: 'fake-provider',
  model: 'fake-model',
  reasoningEffort: 'max',
  persona: '你是假角色',
  backgroundMode: 'continuable',
}

test('roster unlock retries transient Windows locks and accepts an already absent lock', async () => {
  const fs = makeMemFs()
  const unlock = await lockRoster('/roster', fs)
  const unlink = fs.unlink.bind(fs)
  const errors = ['EPERM', 'EBUSY']
  let attempts = 0
  fs.unlink = async file => {
    const code = errors[attempts++]
    if (code) throw Object.assign(new Error(code), { code })
    await unlink(file)
  }
  await unlock()
  assert.equal(attempts, 3)
  assert.deepEqual(fs.files(), {})
  const second = await lockRoster('/roster', fs)
  await unlink('/roster/.roster-write.lock')
  await second()
  assert.equal(attempts, 3, 'already-absent lock skips redundant unlink retries')
  await unlinkWithRetry('/roster/.roster-write.lock', fs)
  assert.equal(attempts, 4, 'ENOENT needs no retry')
})

test('validateEntryId enforces the roster file constraints', () => {
  assert.equal(validateEntryId('a'), undefined)
  assert.equal(validateEntryId('glm-reader-2'), undefined)
  assert.match(validateEntryId('Bad') ?? '', /must match/)
  assert.match(validateEntryId('-lead') ?? '', /must match/)
  assert.match(validateEntryId('a_b') ?? '', /must match/)
  assert.match(validateEntryId('a'.repeat(MAX_ID_LENGTH + 1)) ?? '', /exceeds/)
  assert.equal(validateEntryId('a'.repeat(MAX_ID_LENGTH)), undefined)
  // Windows reserved device names: `con.yaml` is an illegal file name.
  assert.match(validateEntryId('con') ?? '', /reserved/)
  assert.match(validateEntryId('nul') ?? '', /reserved/)
  assert.match(validateEntryId('com1') ?? '', /reserved/)
})

test('resolveEntriesDir expands ~, anchors relative paths at ~/.dsh, keeps absolutes', () => {
  const home = homedir()
  assert.equal(resolveEntriesDir(undefined, home), path.join(home, '.dsh', 'subagents'))
  assert.equal(resolveEntriesDir('', home), path.join(home, '.dsh', 'subagents'))
  assert.equal(resolveEntriesDir('~', home), home)
  assert.equal(resolveEntriesDir('~/roster', home), path.join(home, 'roster'))
  assert.equal(resolveEntriesDir('subs', home), path.join(home, '.dsh', 'subs'))
  assert.equal(resolveEntriesDir('/abs/dir', home), path.win32.isAbsolute('/abs/dir') ? '/abs/dir' : path.join(home, '.dsh', '/abs/dir'))
})

test('parseEntryDocument validates, rejects unknown keys, and applies schema defaults', () => {
  const { entry, enabled } = parseEntryDocument({ description: 'x', enabled: false })
  assert.equal(entry.description, 'x')
  assert.equal(enabled, false)

  const defaulted = parseEntryDocument({ description: 'x' })
  assert.equal(defaulted.enabled, true)
  assert.equal(defaulted.entry.backgroundMode, undefined)

  assert.throws(() => parseEntryDocument({ typo_field: 'x' }), /未知字段/)
  assert.throws(() => parseEntryDocument({ description: 'x', enabled: 'yes' }), /enabled/)
  assert.throws(() => parseEntryDocument('nope'), /对象/)
  assert.throws(() => parseEntryDocument({}), /description/)
  // reasoningEffort must look like an adapter effort id, not prose (A4).
  assert.throws(() => parseEntryDocument({ description: 'x', reasoningEffort: '最大 力度' }), /reasoningEffort/)
  const effort = parseEntryDocument({ description: 'x', reasoningEffort: 'max' })
  assert.equal((effort.entry as Entry & { reasoningEffort?: string }).reasoningEffort, 'max')
})

test('serializeEntry omits defaults and round-trips through YAML', () => {
  const text = serializeEntry(ENTRY, true)
  assert.match(text, /backgroundMode: continuable/)
  assert.match(text, /reasoningEffort: max/)
  assert.doesNotMatch(text, /enabled/)
  const back = parseEntryDocument(parseYaml(text))
  assert.equal(back.enabled, true)
  assert.deepEqual(back.entry, ENTRY)

  // Existing explicit modes remain available to a downgraded reader.
  const plain = serializeEntry({ ...ENTRY, backgroundMode: 'one-shot' }, true)
  assert.match(plain, /backgroundMode: one-shot/)
  assert.doesNotMatch(serializeEntry({ description: 'new' }), /backgroundMode/)
  assert.doesNotMatch(plain, /enabled/)

  const disabled = serializeEntry(ENTRY, false)
  assert.match(disabled, /enabled: false/)
  const backDisabled = parseEntryDocument(parseYaml(disabled))
  assert.equal(backDisabled.enabled, false)
  assert.deepEqual(backDisabled.entry, ENTRY)
})

test('loadRoster skips `_`-prefixed names silently (backups, drafts)', async () => {
  // readdir lists directories too: `_backups/` sits next to the roster files,
  // and agents may drop `_draft.yaml`-style files — all non-roster content
  // that must never surface as diagnostics noise.
  const fs = makeMemFs({
    '/roster/_backups/old.yaml': 'description: backup copy\n',
    '/roster/_draft.yaml': 'description: draft\n',
    '/roster/real.yaml': 'description: real entry\n',
  })
  const baseReaddir = fs.readdir.bind(fs)
  fs.readdir = async (dir: string) => [...await baseReaddir(dir), '_backups']
  const view = await loadRoster({ dir: '/roster', fs })
  assert.deepEqual(Object.keys(view.entries), ['real'])
  assert.equal(view.diagnostics.length, 0)
})

test('writeEntryFile converges a .yml sibling; deleteEntryFile removes both spellings (YML-001)', async () => {
  const fs = makeMemFs({
    '/roster/reader.yml': 'description: old\n',
    '/roster/reader.yaml': 'description: old\n',
  })
  await writeEntryFile({ dir: '/roster', id: 'reader', entry: ENTRY, fs })
  assert.equal(fs.files()['/roster/reader.yml'], undefined, 'the .yml sibling must be converged away on save')
  assert.match(String(fs.files()['/roster/reader.yaml']), /fake role/)
  await deleteEntryFile('/roster', 'reader', fs)
  assert.equal(fs.files()['/roster/reader.yaml'], undefined)
})

test('writeEntryFile on a fresh id must not touch unrelated files (YML-001 guard)', async () => {
  const fs = makeMemFs({ '/roster/other.yml': 'description: unrelated\n' })
  await writeEntryFile({ dir: '/roster', id: 'reader', entry: ENTRY, fs })
  assert.equal(fs.files()['/roster/other.yml'], 'description: unrelated\n')
})

test('loadRoster escalates broken-file + legacy overlap to a loud error (A2)', async () => {
  // The silent-stale-config trap: the file is broken, the legacy copy serves,
  // delegate succeeds — the user believes their edit is live. Must be loud.
  const fs = makeMemFs({ '/roster/broken.yaml': 'description: [oops\n' })
  const view = await loadRoster({ dir: '/roster', legacy: { broken: { description: 'old copy' } }, fs })
  assert.equal(view.entries['broken']?.source, 'legacy')
  const escalated = view.diagnostics.find((item) => item.severity === 'error' && /兜底/.test(item.message))
  assert.ok(escalated !== undefined, 'the fallback must be escalated to its own loud error')
  assert.match(escalated?.message ?? '', /旧配置/)
})

test('loadRoster strips only the file SUFFIX, not inner .yaml substrings', async () => {
  const fs = makeMemFs({ '/roster/a.yaml1.yaml': 'description: tricky\n' })
  const view = await loadRoster({ dir: '/roster', fs })
  assert.deepEqual(Object.keys(view.entries), [])
  assert.match(view.diagnostics[0]?.message ?? '', /must match/)
})

test('loadRoster reads files sorted, skips broken ones with diagnostics', async () => {
  const fs = makeMemFs({
    '/roster/b-reader.yaml': 'description: reader\n',
    '/roster/a-worker.yaml': 'description: worker\nprovider: qwen\n',
    '/roster/broken.yaml': 'description: [unclosed\n',
    '/roster/unknown.yaml': 'description: x\nnope: y\n',
    '/roster/Foo.yaml': 'description: bad case\n',
    '/roster/notes.md': 'not a roster file\n',
  })
  const view = await loadRoster({ dir: '/roster', fs })
  assert.deepEqual(Object.keys(view.entries), ['a-worker', 'b-reader'])
  assert.equal(view.entries['a-worker']?.source, 'file')
  assert.equal(view.entries['a-worker']?.file, 'a-worker.yaml')
  const byFile = new Map(view.diagnostics.map((item) => [item.file, item]))
  assert.equal(byFile.get('broken.yaml')?.severity, 'error')
  assert.match(byFile.get('broken.yaml')?.message ?? '', /解析或校验失败/)
  assert.equal(byFile.get('unknown.yaml')?.severity, 'error')
  assert.match(byFile.get('unknown.yaml')?.message ?? '', /nope/)
  assert.equal(byFile.get('Foo.yaml')?.severity, 'warning')
  assert.match(byFile.get('Foo.yaml')?.message ?? '', /小写/)
  assert.ok(!view.diagnostics.some((item) => item.file === 'notes.md'))
})

test('loadRoster: duplicate ids across .yaml/.yml keep one winner with a loud loser', async () => {
  const fs = makeMemFs({
    '/roster/dup.yaml': 'description: winner\n',
    '/roster/dup.yml': 'description: loser\n',
  })
  const view = await loadRoster({ dir: '/roster', fs })
  assert.equal(view.entries['dup']?.entry.description, 'winner')
  assert.match(view.diagnostics[0]?.message ?? '', /相同 id/)
})

test('loadRoster tolerates a missing directory and merges legacy entries beneath files', async () => {
  const fs = makeMemFs()
  const legacy = { 'legacy-only': { ...ENTRY }, shadowed: { description: 'old copy' } }
  const empty = await loadRoster({ dir: '/absent', legacy, fs })
  assert.deepEqual(Object.keys(empty.entries), ['legacy-only', 'shadowed'])
  assert.ok(empty.diagnostics.every((item) => item.severity !== 'error'))

  // Now the shadowing file appears: file wins, legacy keeps serving the rest,
  // and the shadowed legacy row gets an informational diagnostic.
  const fs2 = makeMemFs({ '/roster/shadowed.yaml': 'description: new copy\n' })
  const populated = await loadRoster({ dir: '/roster', legacy, fs: fs2 })
  assert.equal(populated.entries['shadowed']?.entry.description, 'new copy')
  assert.equal(populated.entries['legacy-only']?.source, 'legacy')
  const info = populated.diagnostics.find((item) => item.id === 'shadowed')
  assert.equal(info?.severity, 'info')
})

test('loadRoster ignores legacy keys that fail ENTRY_ID (unchanged red-team posture)', async () => {
  const fs = makeMemFs()
  const view = await loadRoster({ dir: '/roster', legacy: { bad_key: { description: 'x' } } as never, fs })
  assert.deepEqual(Object.keys(view.entries), [])
})

test('hash: content-addressed, file-name and order independent, change-sensitive', async () => {
  const a = await loadRoster({ dir: '/r', legacy: { one: { ...ENTRY }, two: { description: 'two' } }, fs: makeMemFs() })
  const b = await loadRoster({ dir: '/r', legacy: { two: { description: 'two' }, one: { ...ENTRY } }, fs: makeMemFs() })
  assert.equal(a.hash, b.hash)
  const fs = makeMemFs({ '/r/one.yaml': `${serializeEntry(ENTRY)}\n` })
  const c = await loadRoster({ dir: '/r', legacy: { two: { description: 'two' } }, fs })
  assert.equal(c.hash, b.hash, 'promoting a legacy row to an identical file must not change the hash')
  const fsChanged = makeMemFs({ '/r/one.yaml': 'description: changed\n' })
  const d = await loadRoster({ dir: '/r', legacy: { two: { description: 'two' } }, fs: fsChanged })
  assert.notEqual(d.hash, c.hash)
})

test('writeEntryFile lands atomically; transient rename locks are retried with backoff', async () => {
  const fs = makeMemFs()
  const waits: number[] = []
  let failures = 0
  const flaky: FsPort = {
    ...fs,
    async rename(from, to) {
      if (failures < 2) {
        failures += 1
        throw Object.assign(new Error('EPERM: file locked by indexer'), { code: 'EPERM' })
      }
      return fs.rename(from, to)
    },
  }
  await writeEntryFile({ dir: '/roster', id: 'reader', entry: ENTRY, fs: flaky, delay: async (ms) => { waits.push(ms) } })
  assert.match(String(fs.files()['/roster/reader.yaml']), /fake role/)
  assert.deepEqual(waits, [50, 150])

  const doomed = makeMemFs()
  const hopeless: FsPort = {
    ...doomed,
    rename: async () => { throw Object.assign(new Error('EPERM forever'), { code: 'EPERM' }) },
  }
  await assert.rejects(
    () => writeEntryFile({ dir: '/roster', id: 'reader', entry: ENTRY, fs: hopeless, delay: async () => {} }),
    /EPERM forever/,
  )
  // The temp file is cleaned up after the final failure — no litter in the dir.
  assert.deepEqual(Object.keys(doomed.files()), [])
})

test('deleteEntryFile removes the file and tolerates a missing one', async () => {
  const fs = makeMemFs({ '/roster/doomed.yaml': 'description: x\n' })
  await deleteEntryFile('/roster', 'doomed', fs)
  assert.equal(fs.files()['/roster/doomed.yaml'], undefined)
  await deleteEntryFile('/roster', 'never-existed', fs)
})

test('migrateLegacyEntries is per-entry idempotent and never overwrites existing files', async () => {
  const fs = makeMemFs({ '/roster/manual.yaml': 'description: hand written\n' })
  const legacy = {
    alpha: { ...ENTRY },
    manual: { description: 'legacy copy' },
    Bad_Key: { description: 'invalid id' },
    con: { description: 'reserved' },
  } as unknown as Record<string, Entry>
  const first = await migrateLegacyEntries({ dir: '/roster', legacy, fs })
  assert.deepEqual(first.imported.sort(), ['alpha'])
  assert.deepEqual(first.skipped.map((item) => item.id).sort(), ['Bad_Key', 'con', 'manual'])
  assert.deepEqual(parseYaml(String(fs.files()['/roster/alpha.yaml'])), {
    description: ENTRY.description,
    provider: ENTRY.provider,
    model: ENTRY.model,
    reasoningEffort: ENTRY.reasoningEffort,
    persona: ENTRY.persona,
    backgroundMode: 'continuable',
  })

  // Second run: nothing to do — the migration is idempotent across restarts.
  const second = await migrateLegacyEntries({ dir: '/roster', legacy, fs })
  assert.deepEqual(second.imported, [])
  assert.equal(second.skipped.length, 4)
  assert.equal(fs.files()['/roster/manual.yaml'], 'description: hand written\n', 'hand-written files are never clobbered')
})

test('migrateLegacyEntries records per-entry write failures instead of aborting the batch', async () => {
  const base = makeMemFs()
  const broken: FsPort = {
    ...base,
    async writeFile(path, data) {
      if (path.includes('cursed')) throw new Error('disk full')
      return base.writeFile(path, data)
    },
  }
  const result = await migrateLegacyEntries({ dir: '/roster', legacy: { cursed: { ...ENTRY }, fine: { description: 'ok' } }, fs: broken })
  assert.deepEqual(result.imported, ['fine'])
  assert.match(result.diagnostics[0]?.message ?? '', /disk full/)
  assert.ok(base.files()['/roster/fine.yaml'] !== undefined)
})

test('group schema rejects invalid IDs, unknown properties, duplicate and empty slots', () => {
  const base = { description: 'Shared work', members: [{ slot: 'first', role: 'worker' }] }
  for (const input of [
    { ...base, provider: 'extra' }, { ...base, description: ' ' }, { ...base, enabled: 0 }, { ...base, members: [] },
    { ...base, members: [...base.members, ...base.members] },
    ...[{ role: 'bad_id' }, { slot: '../x' }, { assignment: 1 }, { transport: 'fork' }]
      .map(fields => ({ ...base, members: [{ ...base.members[0], ...fields }] })),
  ]) assert.throws(() => parseGroup(input))
  assert.deepEqual(parseGroup(base), base)
})

test('broken and case-colliding groups stay isolated while healthy groups remain readable', async () => {
  const valid = 'description: work\nmembers:\n  - slot: first\n    role: constructor\n'
  const fs = makeMemFs({
    '/roster/_groups/ok.yaml': valid, '/roster/_groups/broken.yaml': 'bad: [\n',
    '/roster/_groups/DUAL.yaml': valid, '/roster/_groups/dual.yaml': valid,
  })
  const { groups, groupDiagnostics } = await loadGroups('/roster', fs)
  assert.deepEqual(Object.keys(groups), ['ok'])
  assert.deepEqual(groupDiagnostics.map(d => d.id).sort(), ['broken', 'dual'])
  assert.equal(groups.ok.members[0].role, 'constructor')
})

test('resolveEntriesDir anchors default and relative paths to dshHome when provided', () => {
  assert.equal(resolveEntriesDir(undefined, '/home/u', '/isolated/dsh'), path.join('/isolated/dsh', 'subagents'))
  assert.equal(resolveEntriesDir('custom/roles', '/home/u', '/isolated/dsh'), path.join('/isolated/dsh', 'custom/roles'))
  assert.equal(resolveEntriesDir('~/roles', '/home/u', '/isolated/dsh'), path.join('/home/u', 'roles'))
  assert.equal(resolveEntriesDir('/abs/roles', '/home/u', '/isolated/dsh'), '/abs/roles')
})

test('lockRoster reclaims dead-PID locks, preserves aged live main/reap and foreign locks, and serializes concurrent writers', async () => {
  const deadPidFs = makeMemFs({
    '/roster/.roster-write.lock': JSON.stringify({ pid: process.pid + 12345, started: new Date().toISOString() }),
  })
  const unlockDead = await lockRoster('/roster', deadPidFs, 500, () => false)
  assert.ok(deadPidFs.files()['/roster/.roster-write.lock'])
  await unlockDead()
  assert.equal(deadPidFs.files()['/roster/.roster-write.lock'], undefined)

  // Aged live main lock owned by the current process must NEVER be reclaimed by age.
  const agedOwnLock = JSON.stringify({ pid: process.pid, started: new Date(Date.now() - 10 * 60_000).toISOString(), token: 'own-live' })
  const agedOwnFs = makeMemFs({ '/roster/.roster-write.lock': agedOwnLock })
  await assert.rejects(() => lockRoster('/roster', agedOwnFs, 60, () => false), { code: 'ROSTER_BUSY' })
  assert.equal(agedOwnFs.files()['/roster/.roster-write.lock'], agedOwnLock)

  // Aged live main lock owned by another live PID must NEVER be reclaimed by age.
  const agedPeerLock = JSON.stringify({ pid: process.pid + 1, started: '2020-01-01T00:00:00.000Z', token: 'peer-live' })
  const liveFs = makeMemFs({ '/roster/.roster-write.lock': agedPeerLock })
  await assert.rejects(() => lockRoster('/roster', liveFs, 60, () => true), { code: 'ROSTER_BUSY' })
  assert.equal(liveFs.files()['/roster/.roster-write.lock'], agedPeerLock)

  // Aged live .reap guard (current PID or another live PID) must NEVER be stolen, even alongside a dead main lock.
  const deadMain = JSON.stringify({ pid: process.pid + 22222, started: '2020-01-01T00:00:00.000Z' })
  for (const [reapPid, aliveFn] of [
    [process.pid, () => false],
    [process.pid + 33333, (pid: number) => pid === process.pid + 33333],
  ] as const) {
    const liveReap = JSON.stringify({ pid: reapPid, started: '2020-01-01T00:00:00.000Z', token: 'live-reaper' })
    const liveReapFs = makeMemFs({
      '/roster/.roster-write.lock': deadMain,
      '/roster/.roster-write.lock.reap': liveReap,
    })
    await assert.rejects(() => lockRoster('/roster', liveReapFs, 60, aliveFn), { code: 'ROSTER_BUSY' })
    assert.equal(liveReapFs.files()['/roster/.roster-write.lock'], deadMain, 'dead main lock must stay intact while a live reaper holds .reap')
    assert.equal(liveReapFs.files()['/roster/.roster-write.lock.reap'], liveReap, 'live .reap lock must never be stolen by age')
  }

  // A .reap guard left behind by a provably dead PID is recovered along with the dead main lock.
  const deadReapFs = makeMemFs({
    '/roster/.roster-write.lock': deadMain,
    '/roster/.roster-write.lock.reap': JSON.stringify({ pid: process.pid + 44444, started: '2020-01-01T00:00:00.000Z' }),
  })
  const unlockAfterDeadReap = await lockRoster('/roster', deadReapFs, 500, () => false)
  await unlockAfterDeadReap()
  assert.equal(deadReapFs.files()['/roster/.roster-write.lock'], undefined)
  assert.equal(deadReapFs.files()['/roster/.roster-write.lock.reap'], undefined)

  // Locks from another machine (mismatched host fingerprint) or foreign non-JSON locks are never reclaimed.
  const foreignHostLock = JSON.stringify({ pid: process.pid + 55555, host: 'other-host-fingerprint', started: '2020-01-01T00:00:00.000Z' })
  const foreignHostFs = makeMemFs({ '/roster/.roster-write.lock': foreignHostLock })
  await assert.rejects(() => lockRoster('/roster', foreignHostFs, 60, () => false), { code: 'ROSTER_BUSY' })
  assert.equal(foreignHostFs.files()['/roster/.roster-write.lock'], foreignHostLock)

  const foreignFs = makeMemFs({ '/roster/.roster-write.lock': 'another host' })
  await assert.rejects(() => lockRoster('/roster', foreignFs, 60, () => false), { code: 'ROSTER_BUSY' })
  assert.equal(foreignFs.files()['/roster/.roster-write.lock'], 'another host')

  // Concurrent live writers must serialize cleanly even when the first lock's timestamp is aged.
  const agedConcurrentFs = makeMemFs()
  const unlockFirst = await lockRoster('/roster', agedConcurrentFs, 500)
  const backdated = JSON.stringify({ ...JSON.parse(agedConcurrentFs.files()['/roster/.roster-write.lock']!), started: '2020-01-01T00:00:00.000Z' })
  const rawRead = agedConcurrentFs.readFile.bind(agedConcurrentFs)
  const originalPayload = agedConcurrentFs.files()['/roster/.roster-write.lock']!
  // Simulate slow I/O / sleep resume: expose an aged started timestamp while holder 1 is still active, then release.
  let firstActive = true
  let secondEnteredWhileFirstActive = false
  let firstReleased = false
  const origWrite = agedConcurrentFs.writeFile.bind(agedConcurrentFs)
  const slowFs: FsPort = {
    ...agedConcurrentFs,
    async readFile(filePath) {
      const buf = await rawRead(filePath)
      if (!firstReleased && filePath.replaceAll('\\', '/') === '/roster/.roster-write.lock' && buf.toString('utf8') === originalPayload) {
        return Buffer.from(backdated, 'utf8')
      }
      return buf
    },
    writeFile: origWrite,
  }
  const secondPromise = lockRoster('/roster', slowFs, 1000).then(async unlockSecond => {
    if (firstActive) secondEnteredWhileFirstActive = true
    await unlockSecond()
  })
  await new Promise(resolve => setTimeout(resolve, 90))
  assert.equal(secondEnteredWhileFirstActive, false, 'second writer must not steal an aged lock held by an active writer')
  firstActive = false
  firstReleased = true
  await unlockFirst()
  await secondPromise
  assert.equal(agedConcurrentFs.files()['/roster/.roster-write.lock'], undefined)

  const base = makeMemFs()
  let epermOnce = true
  const winFlaky: FsPort = {
    ...base,
    async writeFile(filePath, data, flag) {
      if (flag === 'wx' && epermOnce) {
        epermOnce = false
        throw Object.assign(new Error('EPERM: transient NTFS lock'), { code: 'EPERM' })
      }
      return base.writeFile(filePath, data, flag)
    },
  }
  const unlockWin = await lockRoster('/roster', winFlaky, 500)
  await unlockWin()
  assert.equal(base.files()['/roster/.roster-write.lock'], undefined)

  // Dead lock whose unlink fails permanently must honor waitMs (never hang) and leave no .reap files.
  const stuckBase = makeMemFs({
    '/roster/.roster-write.lock': JSON.stringify({ pid: process.pid + 54321, started: '2020-01-01T00:00:00.000Z' }),
  })
  const stuckFs: FsPort = {
    ...stuckBase,
    async unlink(filePath) {
      if (filePath.replaceAll('\\', '/') === '/roster/.roster-write.lock') {
        throw Object.assign(new Error('EACCES: locked'), { code: 'EACCES' })
      }
      return stuckBase.unlink(filePath)
    },
  }
  await assert.rejects(() => lockRoster('/roster', stuckFs, 0, () => false), { code: 'ROSTER_BUSY' })
  assert.deepEqual(
    Object.keys(stuckBase.files()).filter(name => name.includes('.reap')),
    [],
    'reap guard must be cleaned up on failure',
  )

  // Two concurrent callers racing to reap dead main + dead legacy .reap + dead gen-0 .reap must serialize (maxOverlap === 1).
  const deadMainHash = createHash('sha256').update(deadMain).digest('hex').slice(0, 12)
  const deadGen0 = JSON.stringify({ pid: process.pid + 66666, started: '2020-01-01T00:00:00.000Z' })
  const raceFs = makeMemFs({
    '/roster/.roster-write.lock': deadMain,
    '/roster/.roster-write.lock.reap': JSON.stringify({ pid: process.pid + 77777, started: '2020-01-01T00:00:00.000Z' }),
    [`/roster/.roster-write.lock.reap.${deadMainHash}.0`]: deadGen0,
  })
  let inCritical = 0
  let maxOverlap = 0
  const raceReadOrig = raceFs.readFile.bind(raceFs)
  let readGateCount = 0
  let releaseReadGate: (() => void) | undefined
  const readGate = new Promise<void>(resolve => { releaseReadGate = resolve })
  const interleavedRaceFs: FsPort = {
    ...raceFs,
    async readFile(filePath) {
      const buf = await raceReadOrig(filePath)
      if (filePath.replaceAll('\\', '/').endsWith(`.reap.${deadMainHash}.0`)) {
        readGateCount += 1
        if (readGateCount === 2) releaseReadGate?.()
        await Promise.race([readGate, new Promise(resolve => setTimeout(resolve, 60))])
      }
      return buf
    },
  }
  const runWriter = async () => {
    const unlock = await lockRoster('/roster', interleavedRaceFs, 1500, pid => pid === process.pid)
    inCritical += 1
    maxOverlap = Math.max(maxOverlap, inCritical)
    await new Promise(resolve => setTimeout(resolve, 40))
    inCritical -= 1
    await unlock()
  }
  await Promise.all([runWriter(), runWriter()])
  assert.equal(maxOverlap, 1, 'concurrent dead-reap race must never admit two concurrent lock holders')
  assert.deepEqual(raceFs.files(), {})

  // Mid-retry live takeover safety: if a new live writer replaces a dead lock during transient EPERM backoff, reaper must NOT unlink it.
  const takeoverBase = makeMemFs({ '/roster/.roster-write.lock': deadMain })
  const replacementLive = JSON.stringify({ pid: process.pid, started: new Date().toISOString(), token: 'external-live' })
  let injectedTakeover = false
  const takeoverFs: FsPort = {
    ...takeoverBase,
    async unlink(filePath) {
      if (!injectedTakeover && filePath.replaceAll('\\', '/') === '/roster/.roster-write.lock') {
        injectedTakeover = true
        await takeoverBase.unlink(filePath)
        await takeoverBase.writeFile(filePath, replacementLive, 'wx')
        throw Object.assign(new Error('EPERM: transient'), { code: 'EPERM' })
      }
      return takeoverBase.unlink(filePath)
    },
  }
  await assert.rejects(() => lockRoster('/roster', takeoverFs, 120, pid => pid === process.pid), { code: 'ROSTER_BUSY' })
  assert.equal(takeoverBase.files()['/roster/.roster-write.lock'], replacementLive, 'reaper retry must re-verify bytes and preserve new live lock')
  assert.deepEqual(Object.keys(takeoverBase.files()).filter(name => name.includes('.reap')), [])

  // Finally cleanup of .reap retries transient Windows readFile EPERM/EBUSY so live .reap is never orphaned.
  const flakyReapBase = makeMemFs({ '/roster/.roster-write.lock': deadMain })
  const flakyReapRead = flakyReapBase.readFile.bind(flakyReapBase)
  let reapFinallyReadErrors = 2
  const flakyReapFs: FsPort = {
    ...flakyReapBase,
    async readFile(filePath) {
      if (filePath.replaceAll('\\', '/').includes(`.reap.${deadMainHash}.`) && reapFinallyReadErrors > 0) {
        reapFinallyReadErrors -= 1
        throw Object.assign(new Error('EBUSY: AV scan'), { code: reapFinallyReadErrors === 1 ? 'EPERM' : 'EBUSY' })
      }
      return flakyReapRead(filePath)
    },
  }
  const unlockAfterFlakyReap = await lockRoster('/roster', flakyReapFs, 500, () => false)
  assert.equal(reapFinallyReadErrors, 0)
  assert.deepEqual(Object.keys(flakyReapBase.files()).filter(name => name.includes('.reap')), [])
  await unlockAfterFlakyReap()
  assert.deepEqual(flakyReapBase.files(), {})

  // Persistent EPERM during unlock() must stop after exactly WIN_RETRY_DELAYS.length + 1 attempts (no nested 5x5 amplification).
  const capFs = makeMemFs()
  const unlockCap = await lockRoster('/roster', capFs, 500)
  let capUnlinks = 0
  capFs.unlink = async () => {
    capUnlinks += 1
    throw Object.assign(new Error('EPERM: stuck'), { code: 'EPERM' })
  }
  await assert.rejects(() => unlockCap(), { code: 'EPERM' })
  assert.equal(capUnlinks, WIN_RETRY_DELAYS.length + 1)

  // Real defaultIsProcessAlive (no custom callback): recovers provably non-existent OS PID, fails closed on >INT32_MAX PID.
  const defaultDeadFs = makeMemFs({
    '/roster/.roster-write.lock': JSON.stringify({ pid: 99_999_997, started: '2020-01-01T00:00:00.000Z' }),
  })
  const unlockDefaultDead = await lockRoster('/roster', defaultDeadFs, 500)
  await unlockDefaultDead()
  assert.deepEqual(defaultDeadFs.files(), {})

  const overflowPidLock = JSON.stringify({ pid: 0x80000000, started: '2020-01-01T00:00:00.000Z' })
  const overflowPidFs = makeMemFs({ '/roster/.roster-write.lock': overflowPidLock })
  await assert.rejects(() => lockRoster('/roster', overflowPidFs, 60), { code: 'ROSTER_BUSY' })
  assert.equal(overflowPidFs.files()['/roster/.roster-write.lock'], overflowPidLock)

  // Non-transient ENOTDIR must fail fast without sleeping through retry delays.
  const delays: number[] = []
  const enotdirFs: FsPort = {
    ...makeMemFs(),
    async unlink() { throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' }) },
  }
  await assert.rejects(() => unlinkWithRetry('/roster/_profiles/README.txt/a.yaml', enotdirFs, async ms => { delays.push(ms) }), { code: 'ENOTDIR' })
  assert.deepEqual(delays, [])
})
