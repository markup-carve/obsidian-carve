export function pastedImageName(date: Date): string {
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('')
  return `Pasted image ${stamp}.png`
}

// #165 can call this when an existing vault file is dropped into the editor.
export function imageSourceForPath(path: string): string {
  const vaultPath = path.replace(/^\/+/, '')
  const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1)
  const alt = name.replace(/\.[^.]+$/, '').replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]')
  const destination = `/${vaultPath.split('/').map(encodeURIComponent).join('/')}`
  return `![${alt}](${destination})`
}
