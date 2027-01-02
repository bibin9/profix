import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Extension, mergeAttributes } from '@tiptap/core'
import { Document } from '@tiptap/extension-document'
import { ListItem } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extension-placeholder'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Fragment, Slice } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PmNode } from '@tiptap/pm/model'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Heading, Italic, Link2, List, ListOrdered, Strikethrough, Underline } from 'lucide-react'
import { t, tAttr, tf } from '../lib/i18n'
import { readRich, safeHref, writeRich, type RichFormat } from '../lib/richText'
import { fromDoc, toDoc, type DocNode } from '../lib/richDoc'
import { autoCorrect, ENDS, hideNote, showNote } from '../lib/spellCheck'
import type { RichTextProps } from './RichText'

/* The rich text box itself. It is loaded the first time a screen needs it (see RichText.tsx), so the app opens as fast as before. */

const docOf = (value: string, format: RichFormat, inline?: boolean) => toDoc(readRich(inline ? value.replace(/\n+/g, ' ') : value, format).map(l => inline ? { ...l, kind: 'p' as const } : l), format === 'doc')
const textOf = (doc: PmNode, format: RichFormat) => writeRich(fromDoc(doc.toJSON() as DocNode), format)
/** What is written before the cursor in its own line; null while something is selected. */
const beforeCaret = (s: EditorState) => s.selection.empty ? s.selection.$from.parent.textBetween(0, s.selection.$from.parentOffset, undefined, '\ufffc') : null

/** Common slips put right as they are typed, the way every other description box does it (lib/spellCheck). */
const Correct = Extension.create({
  name: 'correct',
  addProseMirrorPlugins() {
    const kept = new Set<string>()
    let last: { doc: PmNode; from: number; to: number; word: string } | null = null
    const fix = (view: EditorView, end: string, type: boolean): boolean => {
      const { state } = view, before = beforeCaret(state), at = state.selection.from
      if (before === null) return false
      const c = autoCorrect(before + end, before.length + 1, kept)
      if (!c) return false
      const from = at - c.from.length, tr = state.tr
      if (type) tr.insertText(end, at)
      tr.insertText(c.to, from, at)
      view.dispatch(tr.scrollIntoView())
      const mark = () => { last = { doc: view.state.doc, from, to: from + c.to.length, word: c.from } }
      if (type) mark(); else setTimeout(mark, 0)
      showNote(view.dom, `Corrected “${c.from}” to “${c.to}”. Backspace to undo`)
      return true
    }
    return [new Plugin({ key: new PluginKey('correct'), props: {
      handleTextInput: (view, from, to, text) => from === to && text !== '\n' && ENDS.has(text) && !view.composing && fix(view, text, true),
      handleKeyDown(view, e) {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing) { fix(view, '\n', false); return false }
        const l = last
        if (l && e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey && view.state.doc.eq(l.doc)) {
          last = null; kept.add(l.word.toLowerCase())
          view.dispatch(view.state.tr.insertText(l.word, l.from, l.to))
          showNote(view.dom, `Kept “${l.word}” as typed`)
          return true
        }
        if (e.key !== 'Shift' && l) { last = null; if (e.key !== 'Backspace') hideNote() }
        return false
      },
      handleDOMEvents: { blur: () => { last = null; hideNote(); return false } },
    } })]
  },
})
/** One level of list, so Tab still moves to the next box. */
const Item = ListItem.extend({ content: 'paragraph', addKeyboardShortcuts() { return { Enter: () => this.editor.commands.splitListItem(this.name) } } })
const OneLine = Document.extend({ content: 'paragraph' })

const size = 16
export default function RichEditor({ value, onChange, format = 'doc', inline, maxLength, placeholder, rows = 3, readOnly, autoFocus, box, onCaret, onKey, name, required, 'data-testid': testid }: RichTextProps & { name: string; required: boolean }) {
  const doc = format === 'doc'
  const now = useRef({ value, onChange, onCaret, onKey, name, required, placeholder, maxLength, sent: value }); Object.assign(now.current, { value, onChange, onCaret, onKey, name, required, placeholder, maxLength })
  const [full, setFull] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const editor = useEditor({
    editable: !readOnly, autofocus: autoFocus ? 'end' : false, textDirection: 'auto', enableInputRules: ['bulletList', 'orderedList', 'heading'], enablePasteRules: false,
    coreExtensionOptions: { clipboardTextSerializer: { blockSeparator: '\n' } },
    content: docOf(value, format, inline), parseOptions: { preserveWhitespace: 'full' },
    extensions: [
      StarterKit.configure({ blockquote: false, code: false, codeBlock: false, horizontalRule: false, dropcursor: false, gapcursor: false, trailingNode: false, listItem: false, listKeymap: false,
        ...(inline ? { document: false as const, hardBreak: false as const, bulletList: false as const, orderedList: false as const } : {}),
        heading: doc && !inline ? { levels: [2] } : false, underline: doc ? {} : false, strike: doc ? false : {},
        link: doc ? { openOnClick: false, linkOnPaste: true, isAllowedUri: u => safeHref(u) === u, shouldAutoLink: u => /^https?:\/\//i.test(u) } : false }),
      ...(inline ? [OneLine] : [Item]), Correct,
      Placeholder.configure({ placeholder: () => now.current.placeholder ?? '', showOnlyWhenEditable: false }),
      Extension.create({ name: 'limit', addProseMirrorPlugins: () => [new Plugin({ key: new PluginKey('limit'), filterTransaction(tr, state) {
        const max = now.current.maxLength
        if (!max || !tr.docChanged || tr.getMeta('preventUpdate')) return true
        const n = textOf(tr.doc, format).length
        const ok = n <= max || n < textOf(state.doc, format).length
        setTimeout(() => setFull(!ok), 0)
        return ok
      } })] }),
    ],
    editorProps: {
      attributes: () => mergeAttributes({ class: 'rt-box', role: 'textbox', 'aria-multiline': inline ? 'false' : 'true', 'aria-label': now.current.name, spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', style: `--rows:${inline ? 1 : rows}` },
        testid ? { 'data-testid': testid } : {}, now.current.required ? { 'aria-required': 'true' } : {}, readOnly ? { readonly: '', 'aria-readonly': 'true', tabindex: '0' } : {}) as Record<string, string>,
      clipboardTextParser: (text, _at, _plain, view) => {
        const node = view.state.schema.nodeFromJSON(docOf(text, format, inline))
        const one = node.childCount === 1 && node.firstChild!.type.name === 'paragraph'
        return one ? new Slice(Fragment.from(node.firstChild!), 1, 1) : new Slice(node.content, node.firstChild!.type.name === 'paragraph' ? 1 : 0, node.lastChild!.type.name === 'paragraph' ? 1 : 0)
      },
      handleKeyDown: (_v, e) => {
        if (now.current.onKey?.(e)) return true
        return !!inline && e.key === 'Enter'
      },
      // Ctrl+A saves the form everywhere in PROfixs (components/TallyKeys): the box leaves that key to it
      handleDOMEvents: { keydown: (_v, e) => (e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyA' },
    },
    onUpdate: ({ editor: ed }) => { const v = textOf(ed.state.doc, format); now.current.sent = v; now.current.onChange?.(v) },
    onTransaction: ({ editor: ed }) => now.current.onCaret?.(beforeCaret(ed.state)),
  }, [format, inline, readOnly])
  // the screen gave the box other words (a template was chosen, the note was added): show them
  useEffect(() => {
    if (!editor || value === now.current.sent) return
    now.current.sent = value; setFull(false)
    editor.commands.setContent(docOf(value, format, inline), { emitUpdate: false })
  }, [editor, value, format, inline])
  useImperativeHandle(box, () => ({
    focus: () => { editor?.commands.focus() },
    insert: words => { editor?.chain().focus().insertContent({ type: 'text', text: words }).run() },
    replaceBefore: (n, words) => { if (editor) { const at = editor.state.selection.from; editor.chain().focus().insertContentAt({ from: at - n, to: at }, { type: 'text', text: words }).run() } },
  }), [editor])
  const on = useEditorState({ editor, selector: ({ editor: ed }) => ({ bold: ed.isActive('bold'), italic: ed.isActive('italic'), underline: ed.isActive('underline'), strike: ed.isActive('strike'), heading: ed.isActive('heading'), bulletList: ed.isActive('bulletList'), orderedList: ed.isActive('orderedList'), link: ed.isActive('link') }) })
  if (!editor) return null

  const run = () => editor.chain().focus()
  const tools: [keyof typeof on, string, typeof Bold, () => void][] = [
    ['bold', 'Bold', Bold, () => run().toggleBold().run()], ['italic', 'Italic', Italic, () => run().toggleItalic().run()],
    ...(doc ? [['underline', 'Underline', Underline, () => run().toggleUnderline().run()]] as [keyof typeof on, string, typeof Bold, () => void][] : [['strike', 'Strikethrough', Strikethrough, () => run().toggleStrike().run()]] as [keyof typeof on, string, typeof Bold, () => void][]),
    ...(doc && !inline ? [['heading', 'Heading', Heading, () => run().toggleHeading({ level: 2 }).run()]] as [keyof typeof on, string, typeof Bold, () => void][] : []),
    ...(!inline ? [['bulletList', 'Bulleted list', List, () => run().toggleBulletList().run()], ['orderedList', 'Numbered list', ListOrdered, () => run().toggleOrderedList().run()]] as [keyof typeof on, string, typeof Bold, () => void][] : []),
    ...(doc ? [['link', 'Link', Link2, () => { setBad(false); setAddress(a => a === null ? String(editor.getAttributes('link').href ?? '').replace(/^(mailto|tel):/, '') : null) }]] as [keyof typeof on, string, typeof Bold, () => void][] : []),
  ]
  const link = () => {
    const href = safeHref(address ?? '')
    if (!address?.trim()) { run().extendMarkRange('link').unsetLink().run(); setAddress(null); return }
    if (!href) { setBad(true); return }
    if (editor.state.selection.empty && !on.link) run().insertContent({ type: 'text', text: address.trim(), marks: [{ type: 'link', attrs: { href } }] }).run()
    else run().extendMarkRange('link').setLink({ href }).run()
    setAddress(null)
  }
  return <>
    <EditorContent editor={editor} className="rt-wrap" />
    {!readOnly && <div className="rt-bar" role="toolbar" aria-label={tAttr('Formatting')} ref={bar} onKeyDown={e => {
      const all = Array.from(bar.current?.querySelectorAll('button') ?? []), i = all.indexOf(document.activeElement as HTMLButtonElement)
      if (i < 0 || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
      e.preventDefault(); e.stopPropagation(); all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]!.focus()
    }}>{tools.map(([key, label, Icon, go], i) =>
      <button key={key} type="button" className={on[key] ? 'on' : ''} aria-pressed={on[key]} aria-label={tAttr(label)} title={tAttr(label)} tabIndex={i ? -1 : 0} data-testid={`rt-${key}`}
        onMouseDown={e => e.preventDefault()} onClick={go}><Icon size={size} aria-hidden="true" /></button>)}
    </div>}
    {address !== null && <div className="rt-link" data-testid="rt-link-box">
      <input autoFocus inputMode="url" value={address} placeholder="https://" aria-label={tAttr('Web address, email or phone')} aria-invalid={bad} data-testid="rt-link-url" onChange={e => { setAddress(e.target.value); setBad(false) }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); link() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setAddress(null); editor.commands.focus() } }} />
      <button type="button" className="btn btn-sm" data-testid="rt-link-ok" onClick={link}>{address.trim() || !on.link ? t('Add link') : t('Remove link')}</button>
      {bad && <span className="field-hint" role="alert">{t('Type a web address, an email address or a phone number.')}</span>}
    </div>}
    {full && maxLength && <span className="field-hint rt-full" role="status" data-testid="rt-full">{tf('This is full: {n} characters at most.', { n: maxLength })}</span>}
  </>
}
