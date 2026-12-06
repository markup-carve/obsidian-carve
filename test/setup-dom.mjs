export function installObsidianDom(window) {
  const { document } = window
  const make = (doc, tag, options = {}) => {
    const element = doc.createElement(tag)
    if (options.text !== undefined) element.textContent = options.text
    if (options.cls) element.className = Array.isArray(options.cls) ? options.cls.join(' ') : options.cls
    if (options.type) element.setAttribute('type', options.type)
    for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value)
    return element
  }
  Object.assign(globalThis, { window, document, activeDocument: document, activeWindow: window, Node: window.Node, Element: window.Element, HTMLLIElement: window.HTMLLIElement, HTMLInputElement: window.HTMLInputElement, HTMLTableRowElement: window.HTMLTableRowElement })
  Object.assign(globalThis, {
    createEl: (tag, options) => make(document, tag, options),
    createDiv: (options) => make(document, 'div', options),
    createSpan: (options) => make(document, 'span', options),
    createFragment: (callback) => { const fragment = document.createDocumentFragment(); callback?.(fragment); return fragment },
  })
  window.Node.prototype.instanceOf = function (type) {
    const ownWindow = this.ownerDocument?.defaultView ?? window
    return this instanceof (ownWindow[type.name] ?? type)
  }
  window.Element.prototype.empty = function () { this.replaceChildren() }
  window.Node.prototype.createEl = function (tag, options) { const child = make(this.ownerDocument, tag, options); this.append(child); return child }
  window.Node.prototype.createDiv = function (options) { return this.createEl('div', options) }
  window.Node.prototype.createSpan = function (options) { return this.createEl('span', options) }
}
