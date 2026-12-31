import { type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { openFenceBefore } from './fences.js'

/**
 * Source highlighting from carve-grammars' Prism grammar, the same grammar the
 * reading view highlights `carve` fences with. A hand-written tokenizer here
 * drifted from the language and scanned some lines in cubic time; this one
 * reuses the maintained grammar and adds only Obsidian's wikilinks on top.
 */

interface PrismToken { type: string; alias?: string | string[]; content: PrismStream; length: number }
type PrismStream = string | PrismToken | Array<string | PrismToken>
export interface TokenizingPrism {
  languages: Record<string, unknown>
  tokenize(text: string, grammar: unknown): Array<string | PrismToken>
  hooks?: { run(name: string, env: object): void }
}

export interface TokenRange { from: number; to: number; className: string }

/** Edits settle for this long before the visible window is tokenized again. */
export const HIGHLIGHT_DEBOUNCE_MS = 150
/** Text tokenized beyond each side of the viewport, so a short scroll stays colored. */
export const HIGHLIGHT_MARGIN = 20_000
/** Below this offset the window starts at the top, so fences and front matter keep their context. */
export const HIGHLIGHT_FULL_CONTEXT = 50_000

// Constructs whose text is literal: a `[[...]]` inside one is not a wikilink.
const LITERAL = /(?:^| )carve-tok-(?:code|code-block|comment|front-matter|metadata-block|attributes|raw|math|url|include-directive|autolink|escape)(?: |$)/
const WIKILINK = /!?\[\[[^\]\n]+\]\]|:wiki\[[^\]\n]+\](?:\{embed\})?/g

function classesOf(token: PrismToken): string {
  const aliases = token.alias === undefined ? [] : Array.isArray(token.alias) ? token.alias : [token.alias]
  return [token.type, ...aliases].map((name) => `carve-tok-${name}`).join(' ')
}

function languageGrammar(prism: TokenizingPrism, language: string): object | undefined {
  const grammar = Object.hasOwn(prism.languages, language) ? prism.languages[language] : undefined
  return grammar !== null && typeof grammar === 'object' ? grammar : undefined
}

function isCodeBlock(token: PrismToken): boolean {
  return token.type === 'code-block' || token.alias === 'code-block' || Array.isArray(token.alias) && token.alias.includes('code-block')
}

function languageRanges(text: string, prism: TokenizingPrism, grammar: object): TokenRange[] {
  const ranges: TokenRange[] = []
  let at = 0
  const walk = (stream: PrismStream, classes: string): void => {
    if (typeof stream === 'string') {
      if (stream.length) ranges.push({ from: at, to: at + stream.length, className: classes })
      at += stream.length
    } else if (Array.isArray(stream)) {
      for (const part of stream) walk(part, classes)
    } else {
      const aliases = stream.alias === undefined ? [] : Array.isArray(stream.alias) ? stream.alias : [stream.alias]
      walk(stream.content, `${classes} ${[stream.type, ...aliases].map((name) => `carve-lang-${name}`).join(' ')}`.trim())
    }
  }
  walk(prism.tokenize(text, grammar), '')
  return ranges
}

function quoteCodeRanges(parts: PrismStream, start: number, prism: TokenizingPrism, target: WeakMap<PrismToken, TokenRange[]>): void {
  if (!Array.isArray(parts)) return
  let at = start
  let grammar: object | undefined
  let indent = ' '
  let group: Array<{ token: PrismToken; from: number; text: string; prefix: number }> = []
  const flush = (): void => {
    if (!grammar || !group.length) { group = []; return }
    const joined = group.map((item) => item.text).join('\n')
    const ranges = languageRanges(joined, prism, grammar)
    let position = 0
    let rangeIndex = 0
    for (const item of group) {
      const startInJoined = position
      const endInJoined = position + item.text.length
      while (rangeIndex < ranges.length && ranges[rangeIndex].to <= startInJoined) rangeIndex++
      const mapped: TokenRange[] = item.prefix ? [{ from: item.from - item.prefix, to: item.from, className: 'carve-tok-blockquote carve-tok-code-block' }] : []
      for (let index = rangeIndex; index < ranges.length && ranges[index].from < endInJoined; index++) {
        const range = ranges[index]
        mapped.push({
          from: item.from + Math.max(range.from, startInJoined) - startInJoined,
          to: item.from + Math.min(range.to, endInJoined) - startInJoined,
          className: `carve-tok-blockquote carve-tok-code-block${range.className ? ` ${range.className}` : ''}`,
        })
      }
      target.set(item.token, mapped)
      position = endInJoined + 1
    }
    group = []
  }
  for (const part of parts) {
    if (typeof part === 'string') { at += part.length; continue }
    if (isCodeBlock(part)) {
      const content = part.content
      const language = Array.isArray(content) ? content.find((child): child is PrismToken => typeof child !== 'string' && child.type === 'language') : undefined
      if (language && typeof language.content === 'string') {
        flush()
        grammar = languageGrammar(prism, language.content.toLowerCase())
        const punctuation = Array.isArray(content) ? content.find((child): child is PrismToken => typeof child !== 'string' && child.type === 'punctuation') : undefined
        indent = punctuation && typeof punctuation.content === 'string' ? /^[ \t]*/.exec(punctuation.content)?.[0] ?? ' ' : ' '
      }
      else if (typeof content === 'string' && grammar) {
        const prefix = indent && content.startsWith(indent) ? indent.length : 0
        group.push({ token: part, from: at + prefix, text: content.slice(prefix), prefix })
      }
      else if (Array.isArray(content) && content.some((child) => typeof child !== 'string' && child.type === 'punctuation' && typeof child.content === 'string' && child.content.includes('```'))) { flush(); grammar = undefined }
    }
    at += part.length
  }
  flush()
}

/**
 * One range per run of text, carrying the classes of every token around it,
 * so a bold run inside a quote keeps both colors. Offsets are relative to
 * `text` plus `offset`.
 */
export function carveTokenRanges(text: string, prism: TokenizingPrism, offset = 0): TokenRange[] {
  const grammar = prism.languages.carve
  if (grammar === undefined || grammar === null) return []
  return new SourceTokenizer(text, prism, offset).tokenize(grammar)
}

class SourceTokenizer {
  private at: number
  private fenceGrammar: object | undefined
  private readonly ranges: TokenRange[] = []
  private readonly quotedRanges = new WeakMap<PrismToken, TokenRange[]>()

  constructor(private readonly text: string, private readonly prism: TokenizingPrism, private readonly offset: number) {
    this.at = offset
  }

  tokenize(grammar: unknown): TokenRange[] {
    // As Prism.highlight does: the grammar corrects its tokens in hooks.
    const env = { code: this.text, grammar, language: 'carve', tokens: [] as Array<string | PrismToken> }
    this.prism.hooks?.run('before-tokenize', env)
    env.tokens = this.prism.tokenize(env.code, env.grammar)
    this.prism.hooks?.run('after-tokenize', env)
    this.walk(env.tokens, '')
    return this.ranges
  }

  private push(from: number, to: number, className: string): void {
    if (className && to > from) this.ranges.push({ from, to, className })
  }

  private plain(value: string, className: string): void {
    let index = 0
    if (!LITERAL.test(className)) {
      const wiki = className ? `${className} carve-tok-wikilink` : 'carve-tok-wikilink'
      for (const match of value.matchAll(WIKILINK)) {
        this.push(this.at + index, this.at + match.index, className)
        this.push(this.at + match.index, this.at + match.index + match[0].length, wiki)
        index = match.index + match[0].length
      }
    }
    this.push(this.at + index, this.at + value.length, className)
    this.at += value.length
  }

  private walk(stream: PrismStream, className: string): void {
    if (typeof stream === 'string') { this.plain(stream, className); return }
    if (Array.isArray(stream)) { for (const part of stream) this.walk(part, className); return }
    const own = classesOf(stream)
    const wiki = stream.type === 'extension' && this.text.startsWith(':wiki[', this.at - this.offset) ? ' carve-tok-wikilink' : ''
    if (isCodeBlock(stream)) { this.walkCodeBlock(stream, className, own); return }
    if (stream.type === 'blockquote') quoteCodeRanges(stream.content, this.at, this.prism, this.quotedRanges)
    this.walk(stream.content, `${className ? `${className} ` : ''}${own}${wiki}`)
    if (stream.type === 'blockquote') this.fenceGrammar = undefined
  }

  private walkCodeBlock(stream: PrismToken, className: string, own: string): void {
    const codeClass = `${className ? `${className} ` : ''}${own}`
    const quoted = this.quotedRanges.get(stream)
    if (quoted) { this.ranges.push(...quoted); this.at += stream.length; return }
    if (typeof stream.content === 'string') {
      this.walkCodeText(stream.content, codeClass, this.fenceGrammar)
    } else if (Array.isArray(stream.content)) {
      const content = stream.content
      const languageIndex = content.findIndex((part) => typeof part !== 'string' && part.type === 'language')
      const language = languageIndex < 0 ? undefined : content[languageIndex] as PrismToken
      if (language && typeof language.content === 'string') this.fenceGrammar = languageGrammar(this.prism, language.content.toLowerCase())
      // An indented fence keeps its opener as text, cut where a title, a label or attributes begin.
      const opener = languageIndex < 0 && typeof content[0] === 'string' ? /^([ \t]*)`{3,}[ \t]*([\w-]+)[^\r\n]*$/.exec(content[0]) : null
      if (opener) this.fenceGrammar = languageGrammar(this.prism, opener[2].toLowerCase())
      let inInfo = languageIndex >= 0 || opener !== null
      const lineStart = this.text.lastIndexOf('\n', this.at - this.offset - 1) + 1
      const markerIndent = stream.type === 'code-block-on-marker-line' ? ' '.repeat(this.at - this.offset - lineStart) : opener?.[1] ?? ''
      for (const [index, part] of content.entries()) {
        if (typeof part === 'string') {
          this.walkCodeText(part, codeClass, this.fenceGrammar, inInfo && index > languageIndex, markerIndent)
          if (/[\r\n]/.test(part)) inInfo = false
        }
        else this.walk(part, codeClass)
      }
      if (content.some((part, index) => index > languageIndex && (typeof part === 'string' ? /\n[ \t]*`{3,}[ \t]*$/.test(part) : part.type === 'punctuation' && typeof part.content === 'string' && part.content.includes('```')))) this.fenceGrammar = undefined
    } else {
      this.walk(stream.content, codeClass)
    }
    if (!className.includes('carve-tok-blockquote')) this.fenceGrammar = undefined
  }

  private walkLanguage(stream: PrismStream, className: string): void {
    if (typeof stream === 'string') { this.push(this.at, this.at + stream.length, className); this.at += stream.length; return }
    if (Array.isArray(stream)) { for (const part of stream) this.walkLanguage(part, className); return }
    const aliases = stream.alias === undefined ? [] : Array.isArray(stream.alias) ? stream.alias : [stream.alias]
    const own = [stream.type, ...aliases].map((name) => `carve-lang-${name}`).join(' ')
    this.walkLanguage(stream.content, `${className} ${own}`)
  }

  private walkDedented(value: string, className: string, grammar: object, indent: string): void {
    const lines = value.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)?.filter(Boolean) ?? []
    const pieces: Array<{ from: number; text: string; prefix: number; joinedFrom: number }> = []
    let sourceAt = this.at
    let joinedAt = 0
    for (const line of lines) {
      const prefix = indent && line.startsWith(indent) ? indent.length : 0
      const content = line.slice(prefix)
      pieces.push({ from: sourceAt + prefix, text: content, prefix, joinedFrom: joinedAt })
      sourceAt += line.length
      joinedAt += content.length
    }
    const tokenRanges = languageRanges(pieces.map((piece) => piece.text).join(''), this.prism, grammar)
    let rangeIndex = 0
    for (const piece of pieces) {
      if (piece.prefix) this.push(piece.from - piece.prefix, piece.from, className)
      const end = piece.joinedFrom + piece.text.length
      while (rangeIndex < tokenRanges.length && tokenRanges[rangeIndex].to <= piece.joinedFrom) rangeIndex++
      for (let index = rangeIndex; index < tokenRanges.length && tokenRanges[index].from < end; index++) {
        const range = tokenRanges[index]
        this.push(piece.from + Math.max(range.from, piece.joinedFrom) - piece.joinedFrom,
          piece.from + Math.min(range.to, end) - piece.joinedFrom,
          `${className}${range.className ? ` ${range.className}` : ''}`)
      }
    }
    this.at = sourceAt
  }

  private walkCodeText(value: string, className: string, grammar: object | undefined, info = false, indent = ''): void {
    if (info) {
      const newline = value.search(/[\r\n]/)
      if (newline < 0) { this.plain(value, className); return }
      const bodyStart = newline + (value[newline] === '\r' && value[newline + 1] === '\n' ? 2 : 1)
      this.plain(value.slice(0, bodyStart), className)
      value = value.slice(bodyStart)
    }
    const opener = /^([ \t]*`{3,}[ \t]*)([\w-]+)[^\r\n]*(\r\n|\r|\n)/.exec(value)
    if (opener) {
      const prefix = opener[0]
      this.plain(prefix, className)
      const bodyGrammar = languageGrammar(this.prism, opener[2].toLowerCase())
      if (bodyGrammar) this.walkDedented(value.slice(prefix.length), className, bodyGrammar, /^[ \t]*/.exec(opener[1])?.[0] ?? '')
      else this.plain(value.slice(prefix.length), className)
    } else if (grammar) {
      const closer = /\n[ \t]*`{3,}[ \t]*$/.exec(value)
      const bodyEnd = closer ? closer.index + 1 : value.length
      if (indent) this.walkDedented(value.slice(0, bodyEnd), className, grammar, indent)
      else this.walkLanguage(this.prism.tokenize(value.slice(0, bodyEnd), grammar), className)
      if (closer) this.plain(value.slice(bodyEnd), className)
    } else this.plain(value, className)
  }
}

/**
 * The slice of the document worth tokenizing for a viewport: from the top
 * when the viewport is near it, otherwise from a blank line (or failing that a
 * line start) a margin ahead of it, moved back to the opener of a code fence
 * still open there so the fence keeps its context. It always ends on a line
 * break a margin past the viewport.
 */
export function highlightWindow(source: string, viewFrom: number, viewTo: number): { from: number; to: number } {
  let from = 0
  if (viewFrom > HIGHLIGHT_FULL_CONTEXT) {
    const floor = Math.max(0, viewFrom - HIGHLIGHT_MARGIN)
    const blank = source.lastIndexOf('\n\n', floor)
    const lineStart = source.lastIndexOf('\n', floor)
    from = blank !== -1 && blank >= floor - HIGHLIGHT_MARGIN ? blank + 2 : lineStart !== -1 && lineStart >= floor - HIGHLIGHT_MARGIN ? lineStart + 1 : floor
    from = openFenceBefore(source, from) ?? from
  }
  const ceiling = Math.min(source.length, viewTo + HIGHLIGHT_MARGIN)
  const lineEnd = source.indexOf('\n', ceiling)
  return { from, to: lineEnd === -1 ? source.length : lineEnd }
}

const setTokens = StateEffect.define<DecorationSet>()
const tokenField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    for (const effect of transaction.effects) if (effect.is(setTokens)) return effect.value
    return transaction.docChanged ? decorations.map(transaction.changes) : decorations
  },
  provide: (field) => EditorView.decorations.from(field),
})

const marks = new Map<string, Decoration>()
const markFor = (className: string): Decoration => {
  let mark = marks.get(className)
  if (!mark) { mark = Decoration.mark({ class: className }); marks.set(className, mark) }
  return mark
}

export function tokenDecorations(ranges: readonly TokenRange[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const range of ranges) if (range.to > range.from) builder.add(range.from, range.to, markFor(range.className))
  return builder.finish()
}

/**
 * Highlighting for the source editor. `loadPrism` resolves Obsidian's Prism
 * with the Carve grammar registered; until it does, or when it cannot load,
 * the source stays plain.
 */
export function carveHighlighting(loadPrism: () => Promise<TokenizingPrism | null>): Extension {
  const plugin = ViewPlugin.fromClass(class {
    private timer: number | null = null
    private prism: TokenizingPrism | null = null
    private destroyed = false

    constructor(private view: EditorView) {
      void loadPrism().then((prism) => {
        if (this.destroyed || !prism) return
        this.prism = prism
        this.schedule(0)
      }).catch(() => undefined)
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) this.schedule(HIGHLIGHT_DEBOUNCE_MS)
    }

    private schedule(delay: number): void {
      if (!this.prism) return
      if (this.timer !== null) window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => { this.timer = null; this.highlight() }, delay)
    }

    private highlight(): void {
      if (this.destroyed || !this.prism) return
      const source = this.view.state.doc.toString()
      const { from, to } = this.view.viewport
      const slice = highlightWindow(source, from, to)
      const ranges = carveTokenRanges(source.slice(slice.from, slice.to), this.prism, slice.from)
      this.view.dispatch({ effects: setTokens.of(tokenDecorations(ranges)) })
    }

    destroy(): void {
      this.destroyed = true
      if (this.timer !== null) window.clearTimeout(this.timer)
    }
  })
  return [tokenField, plugin]
}
