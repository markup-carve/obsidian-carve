/** esbuild loads stylesheets as text (`loader: { '.css': 'text' }`). */
declare module '*.css' {
  const text: string
  export default text
}
