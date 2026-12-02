import { describe, expect, it } from 'vitest'
import { isEditableTarget, isPlainShortcut, type ShortcutEvent } from './keys'

function keyEvent(overrides: ShortcutEvent = {}): ShortcutEvent {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    defaultPrevented: false,
    target: { tagName: 'DIV', isContentEditable: false, contentEditable: 'inherit' },
    ...overrides,
  }
}

describe('isEditableTarget', () => {
  it('returns false for missing or non-editable targets', () => {
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget(undefined)).toBe(false)
    expect(isEditableTarget({})).toBe(false)
    expect(isEditableTarget({ tagName: 'BODY', isContentEditable: false, contentEditable: 'inherit' })).toBe(false)
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: 'false' })).toBe(false)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: 'inherit' })).toBe(false)
  })

  it('detects input, textarea and select regardless of tag case', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'input' })).toBe(true)
    expect(isEditableTarget({ tagName: 'textarea' })).toBe(true)
    expect(isEditableTarget({ tagName: 'select' })).toBe(true)
  })

  it('detects contenteditable targets via isContentEditable and contentEditable', () => {
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true)
    expect(isEditableTarget({ tagName: 'SPAN', isContentEditable: true })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: '' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: 'true' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: 'TRUE' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', contentEditable: 'plaintext-only' })).toBe(true)
    // Explicit isContentEditable: false wins (e.g. a non-editable island inside an editable host).
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: false, contentEditable: 'false' })).toBe(false)
  })
})

describe('isPlainShortcut', () => {
  it('accepts plain keys as well as Shift, Option and AltGr used to type characters', () => {
    expect(isPlainShortcut(keyEvent())).toBe(true)
    expect(isPlainShortcut(keyEvent({ target: null }))).toBe(true)
    expect(isPlainShortcut(keyEvent({ shiftKey: true }))).toBe(true)
    expect(isPlainShortcut(keyEvent({ altKey: true }))).toBe(true)
    expect(isPlainShortcut(keyEvent({ ctrlKey: true, altKey: true, getModifierState: (k) => k === 'AltGraph' }))).toBe(true)
  })

  it('rejects Meta, Ctrl and Ctrl+Alt chords without AltGraph', () => {
    expect(isPlainShortcut(keyEvent({ metaKey: true }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ ctrlKey: true }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ ctrlKey: true, altKey: true }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ ctrlKey: true, altKey: true, getModifierState: () => false }))).toBe(false)
  })

  it('rejects IME composition and already-handled events', () => {
    expect(isPlainShortcut(keyEvent({ isComposing: true }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ defaultPrevented: true }))).toBe(false)
  })

  it('rejects editable targets', () => {
    expect(isPlainShortcut(keyEvent({ target: { tagName: 'INPUT' } }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ target: { tagName: 'TEXTAREA' } }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ target: { tagName: 'SELECT' } }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ target: { tagName: 'DIV', isContentEditable: true } }))).toBe(false)
    expect(isPlainShortcut(keyEvent({ target: { tagName: 'DIV', contentEditable: 'true' } }))).toBe(false)
  })
})
