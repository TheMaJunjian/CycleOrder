import { build } from 'vite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'

// No external CSS, analytics, remote runtimes or requests from the file version.
const result = await build({
  configFile: false,
  plugins: [react(), tailwind()],
  publicDir: false,
  resolve: { alias: { '@': resolve('src') } },
  build: {
    target: 'es2022',
    write: false,
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve('src/portable.tsx'),
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
  logLevel: 'error',
})
const js = result.output.find((chunk) => chunk.type === 'chunk').code
const css = result.output
  .filter((c) => c.type === 'asset' && c.fileName.endsWith('.css'))
  .map((c) => c.source)
  .join('\n')
const inline = (code) =>
  '<script src="data:text/javascript;base64,' + Buffer.from(code).toString('base64') + '"></script>'
const helper = await readFile('public/practice-link.js', 'utf8')
const license = await readFile('LICENSE', 'utf8')
const html =
  '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>环序</title><style>' +
  css +
  '</style></head><body id="spark-app"><div id="root"></div>' +
  inline(helper) +
  inline(js) +
  '<script type="text/plain" id="license">' +
  license +
  '</script></body></html>'
await mkdir('portable', { recursive: true })
await writeFile('portable/环序.html', html)
console.log('独立文件已生成 portable/环序.html')
