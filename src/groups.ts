import { createHash, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { deleteEntryFile, removeYmlSibling, validateEntryId, WIN_RETRY_DELAYS, writeYamlFile, type FsPort, type RosterDiagnostic } from './roster.ts'

export interface GroupMember {
  slot: string
  role: string
  assignment?: string
}

export interface Group {
  name?: string
  description: string
  enabled?: boolean
  instructions?: string
  members: GroupMember[]
}

function record(value: unknown, fields: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('需要对象')
  const unknown = Object.keys(value).filter(key => !fields.includes(key))
  if (unknown.length) throw new Error(`未知字段：${unknown.join(', ')}`)
  return value as Record<string, unknown>
}

function idField(value: unknown, key: string): string {
  if (typeof value !== 'string' || validateEntryId(value)) throw new Error(`${key}无效，请使用小写字母、数字或短横线，以字母或数字开头，最长 64 个字符，并避开系统保留名称。`)
  return value
}

export function parseGroup(value: unknown, fromSettingsView = false): Group {
  const raw = record(value, ['name', 'description', 'enabled', 'instructions', 'members'])
  if (typeof raw.description !== 'string' || !raw.description.trim()) throw new Error('description 需要非空文字')
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') throw new Error('enabled 需要布尔值')
  for (const key of ['name', 'instructions']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') throw new Error(`${key} 需要文字`)
  }
  if (!Array.isArray(raw.members) || !raw.members.length) throw new Error('请至少添加一名编队成员')
  const slots = new Set<string>()
  const memberFields = ['slot', 'role', 'assignment']
  if (fromSettingsView) memberFields.push('launchable', 'reason')
  const members = raw.members.map((value): GroupMember => {
    const item = record(value, memberFields)
    const slot = idField(item.slot, '成员代号')
    if (slots.has(slot)) throw new Error(`成员代号 "${slot}" 在这个编队里已被使用，请换一个`)
    slots.add(slot)
    if (item.assignment !== undefined && typeof item.assignment !== 'string') throw new Error('assignment 需要文字')
    return { slot, role: idField(item.role, '角色 ID'), ...(item.assignment !== undefined && { assignment: item.assignment }) }
  })
  return {
    ...(typeof raw.name === 'string' && { name: raw.name }),
    description: raw.description,
    ...(raw.enabled !== undefined && { enabled: raw.enabled }),
    ...(typeof raw.instructions === 'string' && { instructions: raw.instructions }),
    members,
  }
}

export async function loadGroups(dir: string, fs: FsPort) {
  const groupDir = join(dir, '_groups')
  const groups: Record<string, Group> = Object.create(null)
  const groupDiagnostics: RosterDiagnostic[] = []
  const revision = createHash('sha256')
  let names: string[] = []
  try {
    names = (await fs.readdir(groupDir)).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      groupDiagnostics.push({ severity: 'error', file: '_groups', message: `编队目录不可读：${String(error)}` })
    }
  }
  const seen = new Set<string>()
  for (const name of names) {
    if (!/\.ya?ml$/i.test(name) || name.startsWith('_')) continue
    const id = name.replace(/\.ya?ml$/i, '').toLowerCase()
    const file = `_groups/${name}`
    revision.update(JSON.stringify(name))
    try {
      if (name !== name.toLowerCase()) throw new Error('文件名必须全小写')
      const invalid = validateEntryId(id)
      if (invalid) throw new Error(invalid)
      const data = (await fs.readFile(join(groupDir, name))).toString('utf8')
      revision.update(JSON.stringify(data))
      if (seen.has(id)) throw new Error('同名编队文件重复')
      seen.add(id)
      groups[id] = parseGroup(parse(data))
    } catch (error) {
      groupDiagnostics.push({ severity: 'error', id, file, message: `编队 ${file} 无法使用：${String(error)}` })
    }
  }
  for (const problem of groupDiagnostics) if (problem.id) delete groups[problem.id]
  revision.update(JSON.stringify(groupDiagnostics))
  return { groups, groupDiagnostics, groupRevision: revision.digest('hex') }
}

export function roleUsages(groups: Record<string, Group>): Record<string, Array<{ groupId: string, slot: string }>> {
  const result: ReturnType<typeof roleUsages> = Object.create(null)
  for (const [groupId, group] of Object.entries(groups)) {
    for (const { slot, role } of group.members) (result[role] ??= []).push({ groupId, slot })
  }
  return result
}

export async function writeGroup(dir: string, id: string, group: Group, fs: FsPort): Promise<void> {
  const groupDir = join(dir, '_groups')
  await writeYamlFile(groupDir, id, stringify(group, { lineWidth: 0 }), fs)
  await removeYmlSibling(groupDir, id, fs)
}

export const deleteGroup = (dir: string, id: string, fs: FsPort): Promise<void> =>
  deleteEntryFile(join(dir, '_groups'), id, fs)

const HOST_ID = createHash('sha256').update(`${process.platform}:${hostname()}`).digest('hex').slice(0, 16)
const MAX_REAP_GENS = 16
const TRANSIENT_LOCK_CODES = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])
const TRANSIENT_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EMFILE', 'ENFILE'])

function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/**
 * Return true only when the lock belongs to this host+platform (or a legacy lock without `host`)
 * and its holder PID is provably dead. A live process's lock is never reclaimed by age.
 */
function isProvablyDeadLock(
  raw: string,
  isProcessAlive: (pid: number) => boolean,
  currentHost = HOST_ID,
): boolean {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false
    const { pid, host, started } = parsed as { pid?: unknown, host?: unknown, started?: unknown }
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false
    if (typeof started !== 'string' || !Number.isFinite(Date.parse(started))) return false
    if (host !== undefined && (typeof host !== 'string' || host !== currentHost)) return false
    if (pid === process.pid) return false
    return !isProcessAlive(pid)
  } catch {
    return false
  }
}

/**
 * Re-read and verify lock contents before every unlink attempt so retries on
 * transient Windows errors never blindly delete a lock acquired by a new writer.
 */
async function unlinkVerified(
  file: string,
  shouldUnlink: (currentRaw: string) => boolean,
  fs: FsPort,
  maxRetries: number = WIN_RETRY_DELAYS.length,
  throwOnError = false,
): Promise<'unlinked' | 'mismatch' | 'absent' | 'failed'> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const current = (await fs.readFile(file)).toString('utf8')
      if (!shouldUnlink(current)) return 'mismatch'
      await fs.unlink(file)
      return 'unlinked'
    } catch (error) {
      const errCode = (error as NodeJS.ErrnoException).code ?? ''
      if (errCode === 'ENOENT') return 'absent'
      if (!TRANSIENT_RETRY_CODES.has(errCode) || attempt >= maxRetries) {
        if (throwOnError) throw error
        return 'failed'
      }
      await new Promise(resolve => setTimeout(resolve, WIN_RETRY_DELAYS[attempt]!))
    }
  }
}

async function checkLegacyReap(
  legacyReapFile: string,
  fs: FsPort,
  isProcessAlive: (pid: number) => boolean,
): Promise<{ status: 'absent' } | { status: 'dead', raw: string } | { status: 'blocked' }> {
  try {
    const raw = (await fs.readFile(legacyReapFile)).toString('utf8')
    return isProvablyDeadLock(raw, isProcessAlive) ? { status: 'dead', raw } : { status: 'blocked' }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { status: 'absent' } : { status: 'blocked' }
  }
}

/**
 * Serialize dead-lock reclamation via append-only generational reap slots scoped
 * to the observed dead main lock bytes. Dead `.reap` slots are never unlinked
 * before acquiring mutual exclusion (`wx`), preventing TOCTOU double-reap races.
 */
async function tryReapDeadLock(
  file: string,
  observedRaw: string,
  fs: FsPort,
  isProcessAlive: (pid: number) => boolean,
  reapUnlinkRetries: number,
): Promise<boolean> {
  const legacyReapFile = `${file}.reap`
  const initialLegacy = await checkLegacyReap(legacyReapFile, fs, isProcessAlive)
  if (initialLegacy.status === 'blocked') return false

  const deadHash = createHash('sha256').update(observedRaw).digest('hex').slice(0, 12)
  const slotPath = (gen: number): string => `${file}.reap.${deadHash}.${gen}`
  const reapPayload = JSON.stringify({ pid: process.pid, host: HOST_ID, started: new Date().toISOString(), token: randomUUID() })

  let acquiredSlot: string | undefined
  const deadPredecessors: Array<{ path: string, raw: string }> = []
  for (let gen = 0; gen < MAX_REAP_GENS; gen += 1) {
    const candidate = slotPath(gen)
    try {
      await fs.writeFile(candidate, reapPayload, 'wx')
      acquiredSlot = candidate
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false
      try {
        const slotRaw = (await fs.readFile(candidate)).toString('utf8')
        if (!isProvablyDeadLock(slotRaw, isProcessAlive)) return false
        deadPredecessors.push({ path: candidate, raw: slotRaw })
      } catch {
        return false
      }
    }
  }
  if (acquiredSlot === undefined) return false

  try {
    const legacy = await checkLegacyReap(legacyReapFile, fs, isProcessAlive)
    if (legacy.status === 'blocked') return false
    const outcome = await unlinkVerified(
      file,
      current => current === observedRaw && isProvablyDeadLock(current, isProcessAlive),
      fs,
      reapUnlinkRetries,
    )
    if (outcome !== 'unlinked') return false
    // Clean up dead predecessor slots and dead legacy `.reap` only AFTER the dead main lock is gone.
    for (const prev of deadPredecessors) {
      await unlinkVerified(prev.path, current => current === prev.raw && isProvablyDeadLock(current, isProcessAlive), fs, WIN_RETRY_DELAYS.length)
    }
    if (legacy.status === 'dead') {
      await unlinkVerified(legacyReapFile, current => current === legacy.raw && isProvablyDeadLock(current, isProcessAlive), fs, WIN_RETRY_DELAYS.length)
    }
    return true
  } finally {
    await unlinkVerified(acquiredSlot, current => current === reapPayload, fs, WIN_RETRY_DELAYS.length)
  }
}

/** All participating hosts use the same exclusive file. Reclaims locks only when the holder PID is provably dead, never live locks. */
export async function lockRoster(
  dir: string,
  fs: FsPort,
  waitMs = 3000,
  isProcessAlive: (pid: number) => boolean = defaultIsProcessAlive,
): Promise<() => Promise<void>> {
  const file = join(dir, '.roster-write.lock')
  await fs.mkdir(dir, { recursive: true })
  const deadline = Date.now() + waitMs
  const reapUnlinkRetries = waitMs > 0 ? WIN_RETRY_DELAYS.length : 0
  let reapedOnce = false
  for (;;) {
    const payload = JSON.stringify({ pid: process.pid, host: HOST_ID, started: new Date().toISOString(), token: randomUUID() })
    try {
      await fs.writeFile(file, payload, 'wx')
      return async () => {
        await unlinkVerified(file, current => current === payload, fs, WIN_RETRY_DELAYS.length, true)
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (!TRANSIENT_LOCK_CODES.has(code)) throw error
      if (code === 'EEXIST' && !reapedOnce) {
        let reaped = false
        try {
          const raw = (await fs.readFile(file)).toString('utf8')
          if (isProvablyDeadLock(raw, isProcessAlive)) {
            reaped = await tryReapDeadLock(file, raw, fs, isProcessAlive, reapUnlinkRetries)
          }
        } catch { /* lock disappeared or unreadable; fall through to deadline/retry */ }
        if (reaped) {
          reapedOnce = true
          continue
        }
      }
      if (Date.now() >= deadline) throw Object.assign(new Error(`名册写锁正被占用：${file}。请重试；若宿主异常退出，确认无写入者后可移除该锁文件。`), { code: 'ROSTER_BUSY' })
      await new Promise(resolve => setTimeout(resolve, 35))
    }
  }
}
