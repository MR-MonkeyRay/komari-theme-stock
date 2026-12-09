const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

export interface ShortcutTarget {
  tagName?: string
  isContentEditable?: boolean
  contentEditable?: string
}

export interface ShortcutEvent {
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  getModifierState?: (key: string) => boolean
  target?: EventTarget | ShortcutTarget | null
}

/** Returns true when `target` is an interactive text control (`input`, `textarea`, `select`, or `contenteditable`). */
export function isEditableTarget(target: EventTarget | ShortcutTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as ShortcutTarget
  if (typeof el.tagName === 'string' && EDITABLE_TAGS.has(el.tagName.toUpperCase())) return true
  if (typeof el.isContentEditable === 'boolean') return el.isContentEditable
  if (typeof el.contentEditable === 'string') {
    const ce = el.contentEditable.toLowerCase()
    return ce === '' || ce === 'true' || ce === 'plaintext-only'
  }
  return false
}

/**
 * Returns true for unhandled, non-IME keydown events outside editable elements.
 * Permits `Shift`, `Option` (`altKey`), and Windows `AltGr` (`ctrlKey` + `altKey` with `AltGraph`)
 * so non-US keyboard layouts can type `/`, `[`, and `]`, while rejecting `Meta` and standard `Ctrl` chords.
 */
export function isPlainShortcut(e: ShortcutEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false
  if (e.metaKey) return false
  if (e.ctrlKey && !e.getModifierState?.('AltGraph')) return false
  return !isEditableTarget(e.target)
}
