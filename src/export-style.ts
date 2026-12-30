import palette from '../assets/syntax-palette.json' with { type: 'json' }

const color = palette.light

export const EXPORT_STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: ${color.background}; color: ${color.foreground}; font: 16px/1.6 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.carve-export { max-width: 46rem; margin: 2rem auto; padding: 0 1.5rem 4rem; overflow-wrap: break-word; }
h1,h2,h3,h4,h5,h6 { line-height: 1.25; margin: 1.5em 0 .5em; }
a { color: ${color.language}; }
code,pre { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
code { background: ${color.codeBackground}; padding: .1em .25em; border-radius: 3px; }
pre { background: ${color.codeBackground}; padding: 1rem; overflow-x: auto; border-radius: 5px; }
pre code { padding: 0; background: none; }
table { border-collapse: collapse; display: block; max-width: 100%; overflow-x: auto; }
th,td { border: 1px solid ${color.tableBoundary}; padding: .35rem .65rem; }
th { background: ${color.codeBackground}; }
blockquote { border-left: 3px solid ${color.tableBoundary}; margin-left: 0; padding-left: 1rem; color: ${color.muted}; }
img,svg { max-width: 100%; height: auto; }
math[display="block"] { margin: 1em 0; }
figure { margin: 1.5rem 0; }
figcaption,.footnotes { color: ${color.muted}; font-size: .9em; }
.callout { border: 1px solid ${color.tableBoundary}; border-left: 4px solid ${color.language}; border-radius: 4px; padding: .75rem 1rem; margin: 1rem 0; }
.callout-title { display: flex; gap: .5em; font-weight: 700; }
.callout-content > :first-child { margin-top: .5em; }
.callout-content > :last-child { margin-bottom: 0; }
.task-list-item { list-style: none; }
.task-list-item input { margin-left: -1.3em; margin-right: .4em; }
ins { text-decoration: underline; } del { text-decoration: line-through; } mark { background: #fff2a8; }
.token.comment, .token.prolog, .token.doctype, .token.cdata { color: ${color.muted}; }
.token.keyword, .token.atrule, .token.important { color: #cf222e; }
.token.string, .token.char, .token.attr-value, .token.regex { color: #0a3069; }
.token.number, .token.boolean, .token.constant, .token.symbol { color: #0550ae; }
.token.function, .token.class-name { color: ${color.definition}; }
.token.tag, .token.selector { color: ${color.task}; }
.token.attr-name, .token.property, .token.variable { color: #953800; }
.token.url { color: ${color.language}; }
.token.code { color: #0a3069; }
.token.bold { font-weight: 700; } .token.italic { font-style: italic; } .token.underline { text-decoration: underline; }
.token.bold-italic { color: inherit; font-weight: 700; font-style: italic; }
.token.inserted { color: ${color.task}; } .token.deleted { color: #cf222e; text-decoration: line-through; } .token.error { color: #cf222e; }
.token.punctuation, .token.operator, .token.escape { color: ${color.muted}; }
:where(.language-carve, .language-crv) .token.definition-term, :where(.language-carve, .language-crv) .token.definition-list > .token.punctuation { color: ${color.definition}; }
:where(.language-carve, .language-crv) .token.list.punctuation, :where(.language-carve, .language-crv) .token.letter-list-marker { color: ${color.list}; font-weight: 700; }
:where(.language-carve, .language-crv) .token.list .token.constant { color: ${color.task}; }
:where(.language-carve, .language-crv) .token.code-block > .token.language { color: ${color.language}; }
:where(.language-carve, .language-crv) .token.table-boundary { color: ${color.tableBoundary}; }
:where(.language-carve, .language-crv) .token.table-header { color: ${color.tableHeader}; font-weight: 650; }
:where(.language-carve, .language-crv) .token.table-operator, :where(.language-carve, .language-crv) .token.table-alignment { color: ${color.tableOperator}; font-weight: 650; }
:where(.language-carve, .language-crv) .token.table-span { color: ${color.tableSpan}; font-weight: 650; }
:where(.language-carve, .language-crv) .token.table-continuation-marker { color: ${color.tableContinuation}; font-weight: 650; }
:where(.language-carve, .language-crv) .token.caption { color: ${color.captionText}; font-style: italic; }
:where(.language-carve, .language-crv) .token.caption > .token.punctuation { color: ${color.captionMarker}; font-weight: 700; font-style: normal; }
@media print { body { print-color-adjust: exact; } .carve-export { max-width: none; margin: 0; padding: 0; } pre,table,figure { break-inside: avoid; } }
`
