/** Host theme tokens keep the roster at home in both desktop color schemes. */
const TOKEN = {
  primary: 'var(--dsw-alias-label-primary, currentColor)',
  secondary: 'var(--dsw-alias-label-secondary, #737780)',
  muted: 'var(--dsw-alias-label-tertiary, #858993)',
  border: 'var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
  borderStrong: 'var(--dsw-alias-border-l3, rgba(128,128,128,0.32))',
  divider: 'var(--dsw-alias-border-l1, rgba(128,128,128,0.12))',
  surface: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,0.035))',
  inset: 'var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.07))',
  hover: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.08))',
  accent: 'var(--dsw-alias-state-business-primary, #4176e6)',
  accentFill: 'var(--dsw-alias-brand-primary-new-colorprimary-new-color, #4176e6)',
  accentSoft: 'var(--dsw-alias-state-business-tertiary, rgba(65,118,230,0.12))',
  success: 'var(--dsw-alias-state-success-primary, #16a34a)',
  successSoft: 'var(--dsw-alias-state-success-tertiary, rgba(22,163,74,0.12))',
  warn: 'var(--dsw-alias-state-warn-label, #b45309)',
  warnSoft: 'var(--dsw-alias-state-warn-tertiary, rgba(217,119,6,0.12))',
  danger: 'var(--dsw-alias-state-error-primary, #dc2626)',
  dangerSoft: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 12%, transparent)',
  dangerBorder: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #dc2626) 32%, transparent)',
} as const

const MONO = 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace'

const button: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  minHeight: 32, padding: '5px 12px', fontSize: 12.5, lineHeight: 1.5,
  fontFamily: 'inherit', fontWeight: 500, borderRadius: 8,
  border: `1px solid ${TOKEN.border}`, background: 'transparent',
  color: TOKEN.secondary, cursor: 'pointer', whiteSpace: 'nowrap',
  transition: 'background-color 140ms ease, border-color 140ms ease, color 140ms ease, filter 140ms ease',
}

const chip: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'baseline', gap: 4,
  maxWidth: '100%', padding: '2px 7px', borderRadius: 5,
  fontSize: 11.5, lineHeight: 1.5, color: TOKEN.secondary,
  background: TOKEN.inset, overflowWrap: 'anywhere',
}

export const S = {
  root: {
    display: 'flex', flexDirection: 'column', gap: 14,
    width: '100%', minWidth: 0, maxWidth: 880,
    boxSizing: 'border-box', padding: '6px 4px 14px', color: TOKEN.primary,
    containerType: 'inline-size', containerName: 'dsh-library',
  },
  headingRow: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  heading: { fontSize: 19, lineHeight: 1.35, fontWeight: 650, letterSpacing: '-0.02em', margin: 0 },
  banner: {
    fontSize: 12.5, lineHeight: 1.65, padding: '10px 12px', borderRadius: 9,
    display: 'flex', flexDirection: 'column', gap: 6, overflowWrap: 'anywhere',
  },

  bar: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  search: {
    display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 220px',
    minWidth: 0, minHeight: 34, padding: '6px 10px',
    borderRadius: 8,
  },
  searchInput: {
    flex: 1, minWidth: 0, border: 'none', outline: 'none', padding: 0,
    background: 'transparent', color: 'inherit', fontSize: 13, fontFamily: 'inherit',
  },

  list: { display: 'flex', flexDirection: 'column', gap: 10 },
  head: { display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 16px 2px 12px' },
  disclosure: {
    display: 'flex', alignItems: 'flex-start', flex: 1, minWidth: 0, gap: 6,
    minHeight: 28, padding: '2px 0', textAlign: 'left', font: 'inherit',
    border: 0, borderRadius: 4, color: TOKEN.primary, background: 'transparent', cursor: 'pointer',
    transition: 'color 140ms ease',
  },
  titleRow: { display: 'flex', flex: 1, minWidth: 0, alignItems: 'center', gap: '5px 8px', flexWrap: 'wrap' },
  chevron: {
    flex: 'none', width: 18, height: 22, display: 'inline-flex', alignItems: 'center',
    justifyContent: 'center', color: TOKEN.muted,
    transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), color 140ms ease',
  },
  id: { fontSize: 14, lineHeight: 1.55, fontWeight: 650, fontFamily: MONO, overflowWrap: 'anywhere', minWidth: 0 },
  headToggle: {
    display: 'flex', alignItems: 'center', flex: 'none', gap: 7,
    minHeight: 28, fontSize: 11.5, color: TOKEN.muted, cursor: 'pointer', userSelect: 'none',
  },
  overview: { display: 'flex', flexDirection: 'column', gap: 8, padding: '1px 16px 13px 36px', minWidth: 0 },
  excerpt: {
    display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
    margin: 0, fontSize: 13, lineHeight: 1.65, color: TOKEN.secondary, overflowWrap: 'anywhere',
  },
  route: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '3px 8px', minWidth: 0 },
  metaLabel: { fontSize: 11.5, color: TOKEN.muted, flexShrink: 0 },
  model: { fontFamily: MONO, fontSize: 12.5, fontWeight: 500, color: TOKEN.primary, overflowWrap: 'anywhere', minWidth: 0, maxWidth: '100%' },
  provider: { fontFamily: MONO, fontSize: 11.5, color: TOKEN.muted, paddingLeft: 8, borderLeft: `1px solid ${TOKEN.border}`, overflowWrap: 'anywhere', minWidth: 0, maxWidth: '100%' },
  glyph: chip,
  dirtyChip: { ...chip, fontSize: 11, color: TOKEN.warn, background: TOKEN.warnSoft },
  body: { display: 'flex', flexDirection: 'column', gap: 13, padding: '13px 15px 14px', borderTop: `1px solid ${TOKEN.divider}` },
  fieldLabel: { fontSize: 12, fontWeight: 500, color: TOKEN.secondary, marginBottom: 6, display: 'block' },
  field: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, alignItems: 'start' },
  actions: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 12, borderTop: `1px solid ${TOKEN.divider}` },
  spacer: { flex: 1 },

  input: {
    width: '100%', minHeight: 35, boxSizing: 'border-box', fontSize: 13, fontFamily: MONO,
    lineHeight: 1.5, padding: '6px 9px',
    borderRadius: 7, background: 'transparent', color: 'inherit',
  },
  textInput: {
    width: '100%', minHeight: 35, boxSizing: 'border-box', fontSize: 13, fontFamily: 'inherit',
    lineHeight: 1.5, padding: '6px 9px',
    borderRadius: 7, background: 'transparent', color: 'inherit',
  },
  prose: {
    width: '100%', minHeight: 64, boxSizing: 'border-box', fontSize: 13, fontFamily: 'inherit',
    lineHeight: 1.7, padding: '8px 10px',
    borderRadius: 7, background: 'transparent', color: 'inherit', resize: 'vertical',
    whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
  },
  button,
  primary: { ...button, padding: '5px 13px', border: '1px solid transparent', background: TOKEN.accentFill, color: '#fff' },
  danger: { ...button, border: `1px solid ${TOKEN.dangerBorder}`, color: TOKEN.danger },
  ghost: { ...button, border: '1px solid transparent', color: TOKEN.muted },
  hint: { fontSize: 11.5, lineHeight: 1.65, color: TOKEN.muted, margin: 0, overflowWrap: 'anywhere' },
  empty: { padding: '28px 16px', textAlign: 'center', fontSize: 13, lineHeight: 1.7, color: TOKEN.muted, border: `1px dashed ${TOKEN.border}`, borderRadius: 10 },
  footer: { padding: '2px 0 4px', color: TOKEN.muted, minWidth: 0, overflowWrap: 'anywhere' },
  footerNote: { fontSize: 11.5, lineHeight: 1.7, color: TOKEN.muted, margin: '4px 0 0', paddingLeft: 18, overflowWrap: 'anywhere' },
} satisfies Record<string, React.CSSProperties>

export const BANNER = {
  ok: { ...S.banner, background: TOKEN.successSoft, color: TOKEN.success },
  error: { ...S.banner, background: TOKEN.dangerSoft, color: TOKEN.danger },
  warn: { ...S.banner, background: TOKEN.warnSoft },
  info: { ...S.banner, background: TOKEN.inset, border: `1px solid ${TOKEN.divider}` },
} as const

/** Scoped styles travel with the client bundle; no extra host CSS loader. */
export const SETTINGS_CSS = `
.dsh-library *, .dsh-library *::before { box-sizing: border-box; }
.dsh-library button:disabled { cursor: default !important; opacity: .48; }
.dsh-library :is(button, summary):focus-visible {
  outline: 2px solid ${TOKEN.accent}; outline-offset: 2px;
}
.dsh-library .dsh-library-switch:focus-visible {
  outline: 2px solid ${TOKEN.accent}; outline-offset: 2px;
}
.dsh-library .library-search {
  border: 1px solid ${TOKEN.border};
  background: var(--dsw-alias-bg-base, transparent);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.dsh-library .library-search svg { color: ${TOKEN.muted}; flex: none; }
.dsh-library .library-search:focus-within {
  border-color: ${TOKEN.accent};
  box-shadow: 0 0 0 2px ${TOKEN.accentSoft};
}
.dsh-library .library-search input:focus-visible { outline: none; }
.dsh-library .library-panel {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0;
}
.dsh-library .library-banner code {
  font-family: ${MONO}; font-size: 0.92em; padding: 1px 5px; border-radius: 4px;
  background: var(--dsw-alias-bg-base, rgba(128,128,128,0.1));
}
.dsh-library .library-footer code {
  font-family: ${MONO}; font-size: 0.92em; padding: 1px 5px; border-radius: 4px;
  background: ${TOKEN.inset};
}
.dsh-library .library-tabs { display: flex; gap: 18px; border-bottom: 1px solid ${TOKEN.divider}; }
.dsh-library .library-tabs button {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 2px 9px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent;
  background: transparent; color: ${TOKEN.secondary}; font: inherit; font-size: 13px; font-weight: 600;
  cursor: pointer; transition: color 140ms ease, border-color 140ms ease;
}
.dsh-library .library-tabs button[aria-selected=true] { color: ${TOKEN.accent}; border-bottom-color: currentColor; }
.dsh-library .library-tab-count {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; corner-shape: round;
  font-size: 11px; font-weight: 550; line-height: 1;
  background: ${TOKEN.inset}; color: ${TOKEN.muted};
  transition: background-color 140ms ease, color 140ms ease;
}
.dsh-library .library-tabs button[aria-selected=true] .library-tab-count {
  background: ${TOKEN.accentSoft}; color: ${TOKEN.accent};
}
.dsh-library .library-tab-dot {
  width: 6px; height: 6px; border-radius: 50%; corner-shape: round; background: ${TOKEN.warn}; flex: none;
}
.dsh-library .dsh-library-card {
  min-width: 0; border: 1px solid ${TOKEN.border}; border-radius: 12px;
  background: ${TOKEN.surface}; overflow: hidden;
  transition: border-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
              box-shadow 160ms cubic-bezier(0.22, 1, 0.36, 1),
              background-color 160ms ease;
}
.dsh-library .dsh-library-card[data-disabled] {
  background: transparent; border-color: ${TOKEN.divider};
}
.dsh-library .dsh-library-card[data-disabled] .library-card-title,
.dsh-library .dsh-library-card[data-disabled] .library-card-overview {
  opacity: .68;
}
.dsh-library .dsh-library-card[data-open] {
  overflow: visible;
  border-color: ${TOKEN.accent};
  box-shadow: 0 0 0 1px ${TOKEN.accentSoft}, 0 2px 10px rgba(0, 0, 0, 0.04);
}
.dsh-library .dsh-library-card:has(.library-combobox-popover) {
  position: relative;
  z-index: 40;
}
.dsh-library .dsh-library-card[data-open] .library-card-head { padding-bottom: 11px; }
.dsh-library .dsh-library-card[data-open] .library-card-title { opacity: 1; }
.dsh-library .library-editor { min-width: 0; border: 0; margin: 0; }
.dsh-library .library-editor :is(input:not([type=checkbox]), textarea, select) {
  border: 1px solid ${TOKEN.border};
  background: var(--dsw-alias-bg-base, transparent);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.dsh-library .library-editor :is(input:not([type=checkbox]), textarea, select):focus {
  outline: none;
  border-color: ${TOKEN.accent};
  box-shadow: 0 0 0 2px ${TOKEN.accentSoft};
}
.dsh-library h3 { margin: 0; font-size: 13px; font-weight: 650; }
.dsh-library .library-editor textarea { min-height: 51px !important; }
.dsh-library .library-editor [data-field=assignment] { min-height: 35px !important; }
.dsh-library .library-editor [data-field=instructions] { min-height: 76px !important; }
.dsh-library .library-editor [data-field=persona] { min-height: 118px !important; }
.dsh-library .library-editor input:read-only { background: ${TOKEN.inset} !important; color: ${TOKEN.secondary}; }
.dsh-library .library-advanced {
  border: 1px solid ${TOKEN.divider}; border-radius: 8px;
  padding: 8px 11px; background: var(--dsw-alias-bg-base, transparent);
}
.dsh-library .library-advanced > summary,
.dsh-library .library-footer > summary {
  display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px 6px;
  cursor: pointer; list-style: none; user-select: none; border-radius: 4px;
}
.dsh-library .library-advanced > summary { font-size: 12px; font-weight: 550; color: ${TOKEN.secondary}; }
.dsh-library .library-footer > summary { font-size: 11.5px; color: ${TOKEN.muted}; padding: 2px 4px 2px 0; transition: color 140ms ease; }
.dsh-library .library-advanced > summary::-webkit-details-marker,
.dsh-library .library-footer > summary::-webkit-details-marker { display: none; }
.dsh-library .library-advanced > summary::before,
.dsh-library .library-footer > summary::before {
  content: '❯'; font-size: 9.5px; color: ${TOKEN.muted};
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1); display: inline-block; width: 12px; text-align: center;
}
.dsh-library .library-advanced[open] > summary::before,
.dsh-library .library-footer[open] > summary::before { transform: rotate(90deg); }
.dsh-library .library-advanced-body { padding-top: 10px; margin-top: 8px; border-top: 1px solid ${TOKEN.divider}; }
.dsh-library .library-member-chip { font-family: ${MONO}; font-size: 11px; }
.dsh-library .library-members-head {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
  gap: 5px 10px; padding-top: 8px; border-top: 1px solid ${TOKEN.divider};
}
.dsh-library .library-members { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.dsh-library .library-members li {
  display: grid; gap: 7px; min-width: 0; padding: 9px 11px 11px;
  border: 1px solid ${TOKEN.border}; border-radius: 9px; background: var(--dsw-alias-bg-base, transparent);
}
.dsh-library .library-member-head { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 12px; }
.dsh-library .library-member-head button { min-height: 27px !important; padding: 2px 6px !important; }
.dsh-library .library-link {
  border: 0 !important; padding: 0 !important; min-height: 0 !important; display: inline !important;
  color: ${TOKEN.accent} !important; white-space: normal !important; text-align: left; text-decoration: underline; overflow-wrap: anywhere;
  background: transparent !important;
}
.dsh-library .library-field-head {
  display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap;
  gap: 4px 10px; margin-bottom: 6px;
}
.dsh-library .library-combobox { position: relative; min-width: 0; }
.dsh-library .library-combobox-trigger {
  width: 100%; min-height: 35px; padding: 6px 10px; border-radius: 7px;
  border: 1px solid ${TOKEN.border}; background: var(--dsw-alias-bg-base, transparent);
  color: ${TOKEN.primary}; font: inherit; font-size: 13px; text-align: left;
  display: flex; align-items: center; gap: 6px; min-width: 0; cursor: pointer;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.dsh-library .library-combobox-trigger[aria-expanded=true] {
  border-color: ${TOKEN.accent}; box-shadow: 0 0 0 2px ${TOKEN.accentSoft};
}
.dsh-library .library-combobox-value {
  display: flex; align-items: baseline; flex: 1; min-width: 0; gap: 6px; flex-wrap: wrap;
}
.dsh-library .library-combo-model { font-family: ${MONO}; font-size: 13px; font-weight: 500; color: ${TOKEN.primary}; overflow-wrap: anywhere; }
.dsh-library .library-combo-name { font-size: 12px; color: ${TOKEN.secondary}; overflow-wrap: anywhere; }
.dsh-library .library-combo-provider { font-family: ${MONO}; font-size: 11.5px; color: ${TOKEN.muted}; overflow-wrap: anywhere; }
.dsh-library .library-combo-placeholder { font-size: 13px; color: ${TOKEN.muted}; }
.dsh-library .library-combo-tag {
  font-size: 11px; line-height: 1.4; padding: 1px 6px; border-radius: 4px;
  background: ${TOKEN.inset}; color: ${TOKEN.secondary}; flex: none;
}
.dsh-library .library-combo-warn {
  font-size: 11px; line-height: 1.4; padding: 1px 6px; border-radius: 4px;
  background: ${TOKEN.warnSoft}; color: ${TOKEN.warn}; flex: none;
}
.dsh-library .library-combo-caret {
  flex: none; margin-left: auto; font-size: 11px; color: ${TOKEN.muted};
  transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dsh-library .library-combobox-popover {
  position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 30;
  border: 1px solid ${TOKEN.borderStrong}; border-radius: 9px;
  background: var(--dsw-alias-bg-base, Canvas);
  box-shadow: 0 8px 24px rgba(15, 20, 30, 0.16);
  overflow: hidden; display: flex; flex-direction: column;
}
.dsh-library .library-combobox-search {
  display: flex; align-items: center; gap: 7px; padding: 7px 10px;
  border-bottom: 1px solid ${TOKEN.divider}; background: var(--dsw-alias-bg-base, Canvas);
}
.dsh-library .library-combobox-search svg { color: ${TOKEN.muted}; flex: none; }
.dsh-library .library-combobox-search input {
  flex: 1; min-width: 0; border: 0 !important; box-shadow: none !important; outline: none !important;
  padding: 2px 0; background: transparent !important; color: ${TOKEN.primary}; font: inherit; font-size: 12.5px;
}
.dsh-library .library-combobox-list {
  max-height: 228px; overflow-y: auto; padding: 4px; margin: 0; list-style: none;
}
.dsh-library .library-combobox-group {
  padding: 7px 8px 3px; font-size: 11px; font-weight: 600; color: ${TOKEN.muted};
  display: flex; align-items: baseline; gap: 6px; user-select: none;
}
.dsh-library .library-combobox-group code { font-family: ${MONO}; font-weight: 400; font-size: 10.5px; }
.dsh-library .library-combobox-option {
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px;
  border-radius: 6px; cursor: pointer; font-size: 12.5px; color: ${TOKEN.primary};
}
.dsh-library .library-combobox-option[data-active] { background: ${TOKEN.hover}; }
.dsh-library .library-combobox-option[aria-selected=true] { background: ${TOKEN.accentSoft}; }
.dsh-library .library-combobox-option-main { display: flex; align-items: baseline; flex: 1; min-width: 0; gap: 6px; flex-wrap: wrap; }
.dsh-library .library-opt-check { flex: none; margin-left: auto; color: ${TOKEN.accent}; font-weight: 650; font-size: 12px; }
.dsh-library .library-combobox-empty {
  padding: 14px 10px; text-align: center; font-size: 12px; color: ${TOKEN.muted};
  display: flex; flex-direction: column; align-items: center; gap: 6px;
}
.dsh-library .library-field-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; padding-top: 2px; }
.dsh-library .library-field-actions > button { min-height: 24px !important; }
.dsh-library .library-field-note { padding-top: 4px; }
.dsh-library .library-field-error { color: ${TOKEN.danger}; font-size: 11.5px; line-height: 1.65; overflow-wrap: anywhere; }
.dsh-library .library-field-error:not(:empty) { margin-top: 4px; }
.dsh-library [data-field=slot][aria-invalid=true] { border-color: ${TOKEN.danger} !important; box-shadow: 0 0 0 2px ${TOKEN.dangerSoft} !important; }
.dsh-library [data-field=role-id] { user-select: text; }
.dsh-library .library-refs ul { padding-inline-start: 19px; margin: 4px 0; }
.dsh-library .library-dialog {
  width: min(540px, calc(100% - 32px)); max-height: calc(100% - 32px); padding: 17px;
  border: 1px solid ${TOKEN.borderStrong}; border-radius: 12px; background: var(--dsw-alias-bg-base, Canvas);
  color: var(--dsw-alias-label-primary, CanvasText); box-shadow: 0 8px 30px #13182633; font: inherit; font-size: 13px;
}
.dsh-library .library-dialog::backdrop { background: #10152260; }
.dsh-library .library-compare { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; margin-top: 10px; }
.dsh-library .library-compare article { background: ${TOKEN.inset}; padding: 8px; border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-library .library-compare dl { margin: 5px 0 0; }
.dsh-library .library-compare dt, .dsh-library .library-compare dd { display: inline; margin: 0; }
.dsh-library .library-compare dt { font-weight: 600; margin-inline-end: 5px; }
.dsh-library select option { background: var(--dsw-alias-bg-base, Canvas); color: ${TOKEN.primary}; }
.dsh-library-switch {
  appearance: none; position: relative; display: inline-block; flex: none;
  width: 30px; height: 18px; margin: 0; border: 1px solid ${TOKEN.borderStrong};
  border-radius: 999px; corner-shape: round; background: ${TOKEN.hover}; cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}
.dsh-library-switch::before {
  content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px;
  border-radius: 50%; corner-shape: round; background: ${TOKEN.muted};
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 160ms ease;
}
.dsh-library-switch:checked { background: ${TOKEN.accentFill}; border-color: transparent; }
.dsh-library-switch:checked::before { transform: translateX(12px); background: #fff; }
@container dsh-library (max-width: 285px) {
  .dsh-library .library-grid, .dsh-library .library-compare { grid-template-columns: minmax(0, 1fr) !important; }
}
@media (hover: hover) {
  .dsh-library .dsh-library-card:not([data-open]):hover { border-color: ${TOKEN.borderStrong}; }
  .dsh-library .dsh-library-disclosure:hover { color: ${TOKEN.accent} !important; }
  .dsh-library .dsh-library-disclosure:hover .library-card-chevron { color: ${TOKEN.accent} !important; }
  .dsh-library .library-tabs button:not([aria-selected=true]):hover { color: ${TOKEN.primary}; }
  .dsh-library .library-search:not(:focus-within):hover { border-color: ${TOKEN.borderStrong}; }
  .dsh-library .library-editor :is(input:not([type=checkbox]):not(:read-only), textarea, select):not(:focus):hover,
  .dsh-library .library-combobox-trigger:not(:disabled):not([aria-expanded=true]):hover {
    border-color: ${TOKEN.borderStrong};
  }
  .dsh-library .library-footer > summary:hover { color: ${TOKEN.secondary}; }
  .dsh-library button[data-tone=button]:not(:disabled):not(.library-link):hover {
    background: ${TOKEN.hover} !important; border-color: ${TOKEN.borderStrong} !important; color: ${TOKEN.primary} !important;
  }
  .dsh-library button[data-tone=primary]:not(:disabled):hover { filter: brightness(.93); }
  .dsh-library button[data-tone=danger]:not(:disabled):hover { background: ${TOKEN.dangerSoft} !important; border-color: ${TOKEN.danger} !important; }
  .dsh-library button[data-tone=ghost]:not(:disabled):hover { background: ${TOKEN.hover} !important; color: ${TOKEN.primary} !important; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-library *, .dsh-library *::before { transition: none !important; }
}
@media (forced-colors: active) {
  .dsh-library-switch { appearance: auto; }
  .dsh-library-switch::before { display: none; }
}
`
