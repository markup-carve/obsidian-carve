export function pastedImageExtension(file: Pick<File, 'type' | 'name'>): string {
  const known: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
  }
  return known[file.type.toLowerCase()] ?? /\.([^./\\]+)$/.exec(file.name)?.[1] ?? 'png'
}

export function pastedImageName(date: Date, extension = 'png'): string {
  const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('')
  return `Pasted image ${stamp}.${extension}`
}

// #165 can call this when an existing vault file is dropped into the editor.
export function imageSourceForPath(path: string): string {
  const vaultPath = path.replace(/^\/+/, '')
  const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1)
  const alt = name.replace(/\.[^.]+$/, '').replaceAll('\\', '\\\\').replaceAll('[', '\\[').replaceAll(']', '\\]')
  const destination = `/${vaultPath.split('/').map((part) => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29')).join('/')}`
  return `![${alt}](${destination})`
}
