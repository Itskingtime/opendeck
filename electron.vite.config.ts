import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const alias = { '@shared': resolve('src/shared') }
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: dsd:; font-src 'self' data:; connect-src 'self' dsd:; " +
  "worker-src 'self' blob:; frame-src dsd-preview:"

export default defineConfig({
  main: { resolve: { alias } },
  // sandboxed preload must be one self-contained CommonJS file
  preload: { resolve: { alias }, build: { externalizeDeps: false } },
  renderer: {
    resolve: { alias },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'dsd-csp',
        apply: 'build', // CSP only in built mode; Vite dev needs inline scripts
        transformIndexHtml: (html: string) =>
          html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}">`)
      }
    ]
  }
})
