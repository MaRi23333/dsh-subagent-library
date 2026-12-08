import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { entryIdIssue, MAX_ID_LENGTH, memberCodeErrors } from '../entry-id.ts'
import type { LibraryView, ModelProvider, RoleUsage, StoredEntry } from './index.tsx'
import { emptyMember, own, suggestSlot, type Form, type GroupForm, type RoleForm } from './editor-state.ts'
import { BANNER, S } from './settings-theme.ts'

export function Action({ action, tone = 'button', children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  action: string
  tone?: 'button' | 'primary' | 'ghost' | 'danger'
}): React.ReactElement {
  return <button {...props} type="button" data-action={action} data-tone={tone} style={{ ...S[tone], ...props.style }}>{children}</button>
}

function Field({ label, name, value, change, multiline, prose, hint, describedBy, ...props }: {
  label: string
  name: string
  value: string
  change?: (value: string) => void
  multiline?: boolean
  prose?: boolean
  hint?: string
  describedBy?: string
  placeholder?: string
  min?: number
  readOnly?: boolean
}): React.ReactElement {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const description = [describedBy, hintId].filter(Boolean).join(' ') || undefined
  return <div style={S.field}><label htmlFor={id} style={S.fieldLabel}>{label}</label>
    {multiline
      ? <textarea id={id} aria-describedby={description} data-field={name} value={value}
          rows={name === 'persona' ? 5 : name === 'instructions' ? 3 : name === 'assignment' ? 1 : 2}
          placeholder={props.placeholder} onChange={e => change?.(e.target.value)} style={S.prose} />
      : <input {...props} id={id} aria-describedby={description} data-field={name} type={props.min === undefined ? 'text' : 'number'} value={value}
          onChange={e => change?.(e.target.value)} style={prose ? S.textInput : S.input} />}
    {hint && <span id={hintId} className="library-field-note" style={S.hint}>{hint}</span>}
  </div>
}

export function References({ refs, view, jump, title }: {
  refs: RoleUsage[]
  view: LibraryView
  jump: (ref: RoleUsage) => void
  title: string
}): React.ReactElement {
  return <div className="library-refs"><strong>{title}</strong><ul>{refs.map(ref =>
    <li key={ref.groupId + '/' + ref.slot}><Action action="jump" data-group={ref.groupId} data-slot-id={ref.slot}
      className="library-link" onClick={() => jump(ref)}>{own(view.groups, ref.groupId)?.name || ref.groupId} / <code>{ref.slot}</code></Action></li>
  )}</ul></div>
}

export function availability(role: StoredEntry | undefined): string {
  if (!role) return '角色缺失'
  if (role.enabled === false) return '角色已停用'
  if (role.toolFilter) return '旧工具限制'
  if (role.launchable === false) {
    if (role.routeNote === 'profile-missing') return '当前 Provider 未注册'
    if (role.routeNote === 'overlay-broken') return '当前路由无法读取'
    if (role.maxDepth === 0 || role.reason?.startsWith('maxDepth is 0')) return '深度上限为 0'
    if (role.reason?.includes('native named activations')) return '宿主缺少原生具名派遣支持'
    if (role.reason?.startsWith('subagent transport provider')) return '传输层未注册'
    if (role.reason?.startsWith('Transport ')) return '传输层无法执行当前配置'
    return '暂时无法派遣'
  }
  return ''
}

export function memberState(view: LibraryView, form: GroupForm, member: GroupForm['members'][number], isNew = false): string {
  if (!form.enabled) return '编队已停用'
  if (!member.role) return ''
  const reason = availability(own(view.entries, member.role))
  if (reason) return reason
  const saved = isNew ? undefined : own(view.groups, form.id)
  if (saved && saved.enabled !== false && saved.members.some(m =>
    m.slot === member.slot && m.role === member.role && m.launchable === false)) return '暂时无法派遣'
  return ''
}

const notes: Record<NonNullable<StoredEntry['routeNote']>, string> = {
  'profile': '使用当前 profile 的独立路由。',
  'inherit': '当前 profile 已设为跟随主会话模型（派遣时与主会话一致）。',
  'foreign-ignored': '共享 Provider 未在此 profile 注册，当前跟随主会话模型。',
  'profile-missing': '当前 profile 的 Provider 尚未注册，可更换 Provider 或改为跟随主会话模型。',
  'overlay-broken': '当前 profile 的路由无法读取，可重新设置或设为跟随主会话模型。',
}

interface CatalogOption {
  key: string
  kind: 'inherit' | 'model'
  provider: string
  providerName: string
  model: string
  modelName: string
  unlisted?: boolean
}

function ModelRoutePicker({ provider, model, models, readOnly, onSelect, onInherit, onManual }: {
  provider: string
  model: string
  models: ModelProvider[]
  readOnly: boolean
  onSelect: (provider: string, model: string) => void
  onInherit: () => void
  onManual: () => void
}): React.ReactElement {
  const baseId = useId()
  const labelId = `${baseId}-label`
  const listboxId = `${baseId}-listbox`
  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const scrollOnMove = useRef(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)

  const cleanProvider = provider.trim()
  const cleanModel = model.trim()
  const inCatalog = Boolean(cleanProvider && cleanModel && models.some(g => g.id === cleanProvider && g.models.some(m => m.id === cleanModel)))
  const groups = models.map(g => ({
    id: g.id,
    name: g.name,
    models: g.models.map(m => ({ id: m.id, name: m.name, unlisted: false })),
  }))
  if (cleanProvider && cleanModel && !inCatalog) {
    const existing = groups.find(g => g.id === cleanProvider)
    if (existing) existing.models.unshift({ id: cleanModel, name: cleanModel, unlisted: true })
    else groups.unshift({ id: cleanProvider, name: cleanProvider, models: [{ id: cleanModel, name: cleanModel, unlisted: true }] })
  }

  const routeKey = (p: string, m: string) => JSON.stringify([p, m])
  const currentKey = cleanProvider && cleanModel ? routeKey(cleanProvider, cleanModel)
    : cleanProvider || cleanModel ? '__partial__'
    : '__inherit__'
  const currentGroup = groups.find(g => g.id === cleanProvider)
  const currentModel = currentGroup?.models.find(m => m.id === cleanModel)

  const search = query.trim().toLowerCase()
  const filteredGroups = groups.map(g => ({
    ...g,
    models: g.models.filter(m => !search || [g.id, g.name, m.id, m.name].some(s => s.toLowerCase().includes(search))),
  })).filter(g => g.models.length > 0)

  const flatOptions: CatalogOption[] = [
    ...(!search ? [{
      key: '__inherit__', kind: 'inherit' as const,
      provider: '', providerName: '', model: '', modelName: '跟随主会话模型',
    }] : []),
    ...filteredGroups.flatMap(g => g.models.map(m => ({
      key: routeKey(g.id, m.id), kind: 'model' as const,
      provider: g.id, providerName: g.name, model: m.id, modelName: m.name, unlisted: m.unlisted,
    }))),
  ]

  const clampedIndex = flatOptions.length ? Math.min(activeIndex, flatOptions.length - 1) : -1
  const activeOption = clampedIndex >= 0 ? flatOptions[clampedIndex] : undefined

  const openPicker = () => {
    if (readOnly) return
    setQuery('')
    const allKeys = ['__inherit__', ...groups.flatMap(g => g.models.map(m => routeKey(g.id, m.id)))]
    const idx = allKeys.indexOf(currentKey)
    setActiveIndex(idx >= 0 ? idx : 0)
    setOpen(true)
    requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true })
      listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    })
  }

  const closePicker = (restoreFocus: boolean) => {
    setOpen(false)
    setQuery('')
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }))
  }

  const pickOption = (opt: CatalogOption) => {
    if (opt.kind === 'inherit') onInherit()
    else onSelect(opt.provider, opt.model)
    closePicker(true)
  }

  useEffect(() => { if (readOnly && open) setOpen(false) }, [readOnly, open])
  useEffect(() => {
    if (!open) return
    const doc = wrapperRef.current?.ownerDocument ?? document
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false)
    }
    doc.addEventListener('pointerdown', onPointerDown)
    return () => doc.removeEventListener('pointerdown', onPointerDown)
  }, [open])
  useEffect(() => {
    if (!open || clampedIndex < 0 || !scrollOnMove.current) return
    scrollOnMove.current = false
    listRef.current?.querySelector<HTMLElement>(`[data-opt-idx="${clampedIndex}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [open, clampedIndex])

  let optionCursor = !search ? 1 : 0

  return <div style={{ ...S.field, gridColumn: '1 / -1' }}>
    <div className="library-field-head">
      <span id={labelId} style={{ ...S.fieldLabel, marginBottom: 0 }}>Provider 与模型</span>
      {!readOnly && <Action action="manual-model-route" className="library-link" style={{ fontSize: 12 }}
        onClick={() => { setOpen(false); onManual() }}>手动填写 ID</Action>}
    </div>
    <div ref={wrapperRef} className="library-combobox" onBlur={e => {
      if (open && e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget as Node)) setOpen(false)
    }} onKeyDown={e => {
      if (!open || e.key !== 'Escape') return
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      e.nativeEvent.stopPropagation()
      closePicker(true)
    }}>
      <button ref={triggerRef} type="button" className="library-combobox-trigger" data-field="model-route"
        aria-labelledby={labelId} aria-haspopup="listbox" aria-expanded={open} disabled={readOnly}
        onClick={() => open ? closePicker(false) : openPicker()}
        onKeyDown={e => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            openPicker()
          }
        }}>
        <span className="library-combobox-value">
          {cleanProvider && cleanModel ? <>
            <code className="library-combo-model">{cleanModel}</code>
            {currentModel && currentModel.name !== cleanModel && <span className="library-combo-name">{currentModel.name}</span>}
            <span className="library-combo-provider">{currentGroup && currentGroup.name !== cleanProvider ? `${currentGroup.name} (${cleanProvider})` : cleanProvider}</span>
            {!inCatalog && <span className="library-combo-tag">未在当前目录</span>}
          </> : cleanProvider || cleanModel ? <>
            <code className="library-combo-model">{cleanProvider || '未填 Provider'} / {cleanModel || '未填模型'}</code>
            <span className="library-combo-warn">路由不完整</span>
          </> : <span className="library-combo-placeholder">跟随主会话（点击选择固定模型）</span>}
        </span>
        <span aria-hidden="true" className="library-combo-caret" style={{ transform: open ? 'rotate(180deg)' : undefined }}>▾</span>
      </button>
      {open && <div className="library-combobox-popover" onMouseDown={e => {
        if (e.target !== searchRef.current) e.preventDefault()
      }}>
        <div className="library-combobox-search">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></svg>
          <input ref={searchRef} role="combobox" aria-label="搜索模型或供应商" aria-expanded="true"
            aria-controls={listboxId} aria-activedescendant={activeOption ? `${baseId}-opt-${clampedIndex}` : undefined}
            data-field="model-search" value={query} autoComplete="off" spellCheck={false}
            placeholder="搜索模型 ID、名称或供应商…"
            onChange={e => { setQuery(e.target.value); setActiveIndex(0) }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                scrollOnMove.current = true
                setActiveIndex(i => flatOptions.length ? Math.min(flatOptions.length - 1, i + 1) : 0)
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                scrollOnMove.current = true
                setActiveIndex(i => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (activeOption) pickOption(activeOption)
              }
            }} />
          {query && <Action action="clear-model-search" tone="ghost" aria-label="清空搜索"
            style={{ minHeight: 22, padding: '0 6px', fontSize: 12 }}
            onMouseDown={e => e.preventDefault()} onClick={() => { setQuery(''); setActiveIndex(0); searchRef.current?.focus() }}>×</Action>}
        </div>
        <ul ref={listRef} id={listboxId} role="listbox" aria-labelledby={labelId} className="library-combobox-list">
          {!search && <li id={`${baseId}-opt-0`} data-opt-idx={0} data-route="__inherit__" role="option"
            className="library-combobox-option" aria-selected={currentKey === '__inherit__'}
            data-active={clampedIndex === 0 || undefined}
            onMouseEnter={() => { scrollOnMove.current = false; setActiveIndex(0) }} onMouseDown={e => e.preventDefault()}
            onClick={() => pickOption(flatOptions[0]!)}>
            <span className="library-combobox-option-main">
              <span>跟随主会话模型</span>
              <span className="library-combo-provider">派遣时与当前主会话保持一致</span>
            </span>
            {currentKey === '__inherit__' && <span className="library-opt-check" aria-hidden="true">✓</span>}
          </li>}
          {filteredGroups.map(g => <li key={g.id} role="presentation">
            <div className="library-combobox-group">
              <span>{g.name}</span>{g.name !== g.id && <code>{g.id}</code>}
            </div>
            <ul role="group" aria-label={g.name} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {g.models.map(m => {
                const idx = optionCursor++
                const opt = flatOptions[idx]!
                const selected = currentKey === opt.key
                return <li key={opt.key} id={`${baseId}-opt-${idx}`} data-opt-idx={idx}
                  data-route={`${g.id}/${m.id}`} role="option" className="library-combobox-option"
                  aria-selected={selected} data-active={clampedIndex === idx || undefined}
                  onMouseEnter={() => { scrollOnMove.current = false; setActiveIndex(idx) }} onMouseDown={e => e.preventDefault()}
                  onClick={() => pickOption(opt)}>
                  <span className="library-combobox-option-main">
                    <code className="library-combo-model">{m.id}</code>
                    {m.name !== m.id && <span className="library-combo-name">{m.name}</span>}
                    {m.unlisted && <span className="library-combo-tag">未在当前目录</span>}
                  </span>
                  {selected && <span className="library-opt-check" aria-hidden="true">✓</span>}
                </li>
              })}
            </ul>
          </li>)}
          {!flatOptions.length && <li role="presentation" className="library-combobox-empty">
            <span>没有匹配的模型或供应商</span>
            {!readOnly && <Action action="manual-from-empty" className="library-link" style={{ fontSize: 12 }}
              onMouseDown={e => e.preventDefault()} onClick={() => { setOpen(false); onManual() }}>手动填写 Provider 与模型 ID</Action>}
          </li>}
        </ul>
      </div>}
    </div>
  </div>
}

export function RoleFields({ form, isNew, change, view, refs, jump, models, disabled, message }: {
  form: RoleForm
  isNew: boolean
  change: (next: Form) => void
  view: LibraryView
  models?: ModelProvider[]
  disabled?: boolean
  refs: RoleUsage[]
  jump: (ref: RoleUsage) => void
  message?: string
}): React.ReactElement {
  const patch = (values: Partial<RoleForm>) => change({ ...form, ...values })
  const route = (field: 'provider' | 'model' | 'reasoningEffort' | 'maxTokens', value: string) => patch({ [field]: value, inherit: false })
  const saved = isNew ? undefined : own(view.entries, form.id)
  const routeReadOnly = Boolean(disabled || view.routeWriteProblem)
  const hasRoute = [form.provider, form.model, form.reasoningEffort, form.maxTokens].some(value => value.trim())
  const savedHasRoute = Boolean(saved && [saved.provider, saved.model, saved.reasoningEffort, saved.maxTokens].some(v => v !== undefined && String(v).trim()))
  const needsPin = form.routeNote === 'overlay-broken' || form.routeNote === 'foreign-ignored'
  const pendingInherit = form.inherit || (!hasRoute && savedHasRoute)
  const alreadyInherit = !hasRoute && !savedHasRoute && !needsPin
  const inheritLabel = pendingInherit ? '保存后跟随主会话模型'
    : alreadyInherit ? '已跟随主会话模型'
    : hasRoute ? '改为跟随主会话模型'
    : '设为跟随主会话模型'
  const [manualRoute, setManualRoute] = useState<boolean>()
  const clearRoute = (inherit: boolean) => {
    setManualRoute(undefined)
    patch({ inherit, provider: '', model: '', reasoningEffort: '', maxTokens: '' })
  }
  const advancedSummary = [
    form.subagentProvider.trim() && `传输层 ${form.subagentProvider.trim()}`,
    form.maxDepth.trim() && `深度 ${form.maxDepth.trim()}`,
  ].filter(Boolean).join(' · ')
  const advancedAlert = Boolean(
    message?.includes('深度上限')
    || saved?.reason?.startsWith('maxDepth is 0')
    || saved?.reason?.startsWith('subagent transport provider')
    || saved?.reason?.startsWith('Transport '),
  )
  const [advancedOpen, setAdvancedOpen] = useState(advancedAlert)
  useEffect(() => { if (advancedAlert) setAdvancedOpen(true) }, [advancedAlert])
  const partialRoute = Boolean(form.provider.trim()) !== Boolean(form.model.trim())
  const hasModels = Boolean(models?.some(group => group.models.length > 0))
  const useManualRoute = !hasModels || (manualRoute ?? partialRoute)
  return <>
    {saved?.launchable === false && saved.enabled !== false && !saved.toolFilter && <div style={BANNER.warn}>
      <strong>{availability(saved)}</strong>{saved.reason && <span>{saved.reason}</span>}</div>}
    {isNew && <Field name="id" label="角色 ID" value={form.id} change={id => patch({ id })} placeholder="reviewer" />}
    <Field name="description" label="角色描述" multiline value={form.description} change={description => patch({ description })} />
    <div><h3>{view.profile || routeReadOnly ? '默认模型' : '共享默认模型'}{view.profile && <span style={S.hint}> · {view.profile}</span>}</h3>
      <p style={S.hint}>{view.routeWriteProblem ?? (view.profile
        ? (form.routeNote ? notes[form.routeNote] : '模型与思考档位按当前 profile 保存；派遣时也可按需临时切换其他授权模型。')
        : '这里编辑角色的共享默认模型。全部留空后保存，共享默认将跟随主会话模型。共享路由变更后，绑定旧默认路由的 profile 需重新设置。')}</p></div>
    <div className="library-grid" style={S.grid}>
      {useManualRoute ? <div style={{ ...S.field, gridColumn: '1 / -1' }}>
        <div className="library-grid" style={S.grid}>
          <Field name="provider" label="Provider" value={form.provider} change={v => { setManualRoute(true); route('provider', v) }} readOnly={routeReadOnly} placeholder="跟随主会话" />
          <Field name="model" label="模型" value={form.model} change={v => { setManualRoute(true); route('model', v) }} readOnly={routeReadOnly} placeholder="跟随主会话" />
        </div>
        {hasModels && !routeReadOnly && <div className="library-field-actions">
          <Action action="catalog-model-route" className="library-link" style={{ fontSize: 12 }} onClick={() => setManualRoute(false)}>从模型目录选择</Action>
        </div>}
      </div> : <ModelRoutePicker provider={form.provider} model={form.model} models={models!} readOnly={routeReadOnly}
        onSelect={(provider, model) => patch({ provider, model, inherit: false })}
        onInherit={() => clearRoute(Boolean(view.profile))}
        onManual={() => setManualRoute(true)} />}
      <Field name="reasoningEffort" label="思考档位" value={form.reasoningEffort} change={v => route('reasoningEffort', v)} readOnly={routeReadOnly} placeholder="例如 high" />
      <Field name="maxTokens" label="输出上限" value={form.maxTokens} change={v => route('maxTokens', v)} readOnly={routeReadOnly} min={1} placeholder="tokens" />
    </div>
    {!view.routeWriteProblem && <div>{view.profile
      ? <Action action="inherit" disabled={pendingInherit || alreadyInherit} onClick={() => clearRoute(true)}>{inheritLabel}</Action>
      : <Action action="clear-shared-route" disabled={!hasRoute} onClick={() => clearRoute(false)}>清空共享路由</Action>}</div>}
    <Field name="persona" label="角色人设" multiline value={form.persona} change={persona => patch({ persona })} placeholder="定义这个角色的工作方式、检查视角或边界约束" />
    <details className="library-advanced" open={advancedOpen} onToggle={e => setAdvancedOpen(e.currentTarget.open)}>
      <summary><span>高级选项</span><span style={S.hint}>{advancedSummary || '传输层、深度上限'}</span></summary>
      <div className="library-advanced-body"><div className="library-grid" style={S.grid}>
        <Field name="subagentProvider" label="传输层" value={form.subagentProvider} change={subagentProvider => patch({ subagentProvider })}
          placeholder="spawn（默认）" hint="留空使用默认 spawn（独立上下文）；填 fork 可继承父会话历史。" />
        <Field name="maxDepth" label="深度上限" value={form.maxDepth} change={maxDepth => patch({ maxDepth })} min={0} placeholder="跟随宿主"
          hint="留空时跟随宿主。填写后使用宿主与角色上限中较低的值，填 0 禁止派遣。" />
      </div></div>
    </details>
    {form.filter && <div style={BANNER.warn}><strong>旧工具限制</strong>
      <span>这个角色的工具限制无法在当前宿主执行。解除限制后可按宿主的权限派遣。</span>
      {form.filter.allow && <span>允许：<code>{form.filter.allow.join(', ') || '空列表'}</code></span>}
      {form.filter.deny && <span>禁用：<code>{form.filter.deny.join(', ') || '空列表'}</code></span>}
      <label><input type="checkbox" data-field="clearToolFilter" checked={form.clearToolFilter}
        onChange={e => patch({ clearToolFilter: e.target.checked })} /> 保存时解除旧工具限制</label>
    </div>}
    {refs.length > 0 && <div style={form.enabled ? BANNER.info : BANNER.warn}>
      <References refs={refs} view={view} jump={jump} title={form.enabled ? '使用此角色的编队成员' : '停用角色后，以下成员将无法派遣'} />
    </div>}
  </>
}

function copySelection(id: string, doc: Document): boolean {
  const focused = doc.activeElement as HTMLElement | null
  const input = doc.createElement('textarea')
  input.value = id
  input.readOnly = true
  Object.assign(input.style, { position: 'fixed', inset: '0 auto auto 0', opacity: '0', pointerEvents: 'none' })
  doc.body.append(input)
  try {
    input.focus({ preventScroll: true })
    input.select()
    return doc.execCommand('copy')
  } catch {
    return false
  } finally {
    input.remove()
    focused?.focus({ preventScroll: true })
  }
}

function RoleIdCopy({ id }: { id: string }): React.ReactElement {
  const [status, setStatus] = useState<'copied' | 'manual'>()
  const manualInput = useRef<HTMLInputElement | null>(null)
  const trigger = useRef<HTMLButtonElement>()
  const selectId = useCallback((input: HTMLInputElement | null) => {
    manualInput.current = input
    // Keep focus where the user moved it while awaiting clipboard permission.
    if (trigger.current?.matches(':focus')) {
      input?.focus({ preventScroll: true })
      input?.select()
    }
  }, [])

  async function copy(event: React.MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget
    trigger.current = button
    try {
      await navigator.clipboard.writeText(id)
      setStatus('copied')
      return
    } catch {
      if (!button.isConnected) return
    }
    if (copySelection(id, button.ownerDocument)) { setStatus('copied'); return }
    setStatus('manual')
    selectId(manualInput.current)
  }

  return <>
    <div className="library-field-actions">
      <Action action="copy-role-id" className="library-link" aria-label={`复制角色 ID ${id}`} onClick={copy}>复制 ID</Action>
      <span style={S.hint} role="status">{status === 'copied' ? '已复制' : status === 'manual' ? '请手动复制下方 ID' : ''}</span>
    </div>
    {status === 'manual' && <input ref={selectId} data-field="role-id" aria-label="角色 ID" style={S.input}
      value={id} readOnly onFocus={event => event.currentTarget.select()} />}
  </>
}

export function GroupFields({ form, isNew, change, view, message }: {
  form: GroupForm
  isNew: boolean
  change: (next: Form) => void
  view: LibraryView
  message?: string
}): React.ReactElement {
  const id = useId()
  const rulesId = `${id}-slot-rules`
  const list = useRef<HTMLOListElement>(null)
  const addButton = useRef<HTMLDivElement>(null)
  const slots = form.members.map(member => member.slot)
  const slotErrors = memberCodeErrors(slots)
  const usedSlots = new Set(slots.map(slot => slot.trim()))
  const patch = (values: Partial<GroupForm>) => change({ ...form, ...values })
  const patchMember = (i: number, values: Partial<GroupForm['members'][number]>) =>
    patch({ members: form.members.map((member, index) => index === i ? { ...member, ...values } : member) })
  const focus = (i: number) => requestAnimationFrame(() => {
    const input = list.current?.children[i]?.querySelector<HTMLInputElement>('[data-field="slot"]')
    const target = input ?? addButton.current?.querySelector('button')
    target?.focus()
  })
  function move(i: number, to: number) {
    const members = [...form.members]
    const [member] = members.splice(i, 1)
    members.splice(to, 0, member)
    patch({ members })
    focus(to)
  }
  return <>
    <div style={BANNER.warn}>
      <span id={rulesId} data-slot-rules>{isNew ? '编队 ID 和成员代号' : '成员代号'}请用小写字母、数字或短横线，最多 {MAX_ID_LENGTH} 个字符。中间不能有空格，开头不能用短横线。组内代号不能重复。</span>
      {message && <strong role="alert">{message}</strong>}
    </div>
    <div className="library-grid" style={S.grid}>
      <Field name="name" label="编队名称" prose value={form.name} change={name => patch({ name })} placeholder="留空时使用编队 ID" />
      <Field name="id" label="编队 ID" value={form.id} change={id => patch({ id })} describedBy={isNew ? rulesId : undefined} readOnly={!isNew} placeholder="change-review" />
    </div>
    <Field name="description" label="编队描述" multiline value={form.description} change={description => patch({ description })} />
    <Field name="instructions" label="共享说明" multiline value={form.instructions} change={instructions => patch({ instructions })} />
    <div className="library-members-head" ref={addButton}><h3>编队成员</h3>
      <Action action="add-slot" onClick={() => { patch({ members: [...form.members, emptyMember()] }); focus(form.members.length) }}>＋ 添加成员</Action>
    </div>
    {!form.members.length && <div style={S.empty}>添加至少一名成员。</div>}
    <ol className="library-members" ref={list}>{form.members.map((member, i) => {
      const role = own(view.entries, member.role)
      const state = memberState(view, form, member, isNew)
      const slotId = `${id}-slot-${i}`
      const error = (member.slot || member.role) && slotErrors[i]
      const errorId = `${slotId}-error`
      const canUseRoleId = role && !member.slot.trim() && !entryIdIssue(member.role)
      const roleIdUsed = canUseRoleId && usedSlots.has(member.role)
      return <li key={i} data-slot={i} data-slot-key={member.slot}>
        <div className="library-member-head"><strong>成员 {i + 1}</strong>
          {state && <span style={S.dirtyChip}>{state}</span>}
          <span style={S.spacer} />
          <Action action="up" aria-label={`上移成员 ${i + 1}`} title="上移" disabled={i === 0} onClick={() => move(i, i - 1)}>↑</Action>
          <Action action="down" aria-label={`下移成员 ${i + 1}`} title="下移" disabled={i + 1 === form.members.length} onClick={() => move(i, i + 1)}>↓</Action>
          <Action action="remove" tone="danger" aria-label={`移除成员 ${i + 1}`} onClick={() => {
            patch({ members: form.members.filter((_, n) => n !== i) }); focus(Math.min(i, form.members.length - 2))
          }}>移除</Action>
        </div>
        <div className="library-grid" style={S.grid}>
          <div style={S.field}>
            <label htmlFor={slotId} style={S.fieldLabel}>成员代号</label>
            <input id={slotId} style={S.input} data-field="slot" value={member.slot} placeholder="例如 review"
              autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!!error || undefined}
              aria-describedby={error ? `${rulesId} ${errorId}` : rulesId} onChange={e => patchMember(i, { slot: e.target.value })} />
            <span id={errorId} data-slot-error className="library-field-error" aria-live="polite">{error}</span>
            {canUseRoleId && <div className="library-field-actions">
              <Action action="use-role-id" className="library-link" disabled={roleIdUsed}
                onClick={() => { patchMember(i, { slot: member.role }); focus(i) }}>用角色 ID</Action>
              {roleIdUsed && <span style={S.hint}>此代号已使用</span>}
            </div>}
          </div>
          <div style={S.field}>
            <label htmlFor={`${slotId}-role`} style={S.fieldLabel}>角色</label>
            <select id={`${slotId}-role`} style={S.input} data-field="role" value={member.role} onChange={e => {
              const nextRole = e.target.value
              const autoSlot = !member.slot.trim() && nextRole && own(view.entries, nextRole)
                ? suggestSlot(nextRole, slots.filter((_, index) => index !== i))
                : ''
              patchMember(i, autoSlot ? { role: nextRole, slot: autoSlot } : { role: nextRole })
            }}>
              <option value="">选择名册中的角色</option>
              {member.role && !role && <option value={member.role}>{member.role} · 角色缺失</option>}
              {Object.entries(view.entries).map(([id, row]) => <option key={id} value={id}>{id}{availability(row) && ' · ' + availability(row)}</option>)}
            </select>
            {member.role && <RoleIdCopy key={member.role} id={member.role} />}
          </div>
        </div>
        <Field name="assignment" label="默认分工" multiline value={member.assignment}
          change={assignment => patchMember(i, { assignment })} placeholder="例如：检查这次改动会不会影响已有功能" />
      </li>
    })}</ol>
  </>
}
