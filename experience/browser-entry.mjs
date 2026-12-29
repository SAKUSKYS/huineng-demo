import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Some static hosts serve .mjs as an attachment. Emit a self-contained .js
// entry for each page, retaining the exports used by the management modules.
export async function browserEntry(relative) {
  const entry = fileURLToPath(new URL(relative, import.meta.url))
  const [result] = await build({
    root: fileURLToPath(new URL('.', import.meta.url)),
    configFile: false, envFile: false, publicDir: false, logLevel: 'warn',
    build: {
      lib: { entry, formats: ['es'], fileName: () => 'entry.js' },
      write: false, minify: false,
    },
  })
  const [chunk] = result.output
  if (result.output.length !== 1 || chunk.type !== 'chunk' ||
      chunk.imports.length || chunk.dynamicImports.length) {
    throw Error('体验页面入口仍有外部依赖 ' + relative)
  }
  return chunk.code
}
