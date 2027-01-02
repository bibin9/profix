import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { scaleText } from './scripts/scale-text.ts'

// Server build (VITE_SERVER=1): /api goes to the PROfixs server while developing or previewing; in production the
// server serves this build itself, on the same origin. The demo build is unchanged.
const api = process.env.PROFIX_API ?? 'http://localhost:4000'
const proxy = process.env.VITE_SERVER === '1' ? { '/api': { target: api, changeOrigin: true } } : undefined
// The libraries go in their own files, which change only when a library is upgraded: after a deploy a browser that has
// them already downloads only the app's own code again (speed review 9 Dec), instead of the whole 3.4 MB each time.
const vendor = [
  { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
  { name: 'vendor-charts', test: /node_modules[\\/](recharts|d3-(?!drag|zoom|selection|transition|dispatch)[^\\/]+|victory-vendor|@reduxjs|react-redux|redux|redux-thunk|reselect|immer|es-toolkit|decimal\.js-light|eventemitter3|use-sync-external-store|tiny-invariant|internmap|clsx)[\\/]/ },
  // the chart of Workflow Studio (23 Dec) loads only when its Canvas view is opened
  { name: 'vendor-canvas', test: /node_modules[\\/](@xyflow|zustand|classcat|react-compiler-runtime|d3-(drag|zoom|selection|transition|dispatch))[\\/]/ },
  // the rich text box (30 Dec) loads when the first screen with one opens
  { name: 'vendor-editor', test: /node_modules[\\/](@tiptap|prosemirror-[^\\/]+|orderedmap|rope-sequence|w3c-keyname|linkifyjs|fast-equals)[\\/]/ },
  // html2canvas-pro (the WhatsApp PDF, 13 Dec) loads only when a WhatsApp popup opens, like pdfjs-dist
  { name: 'vendor', test: /node_modules[\\/](?!pdfjs-dist|html2canvas-pro|@xyflow|zustand|classcat|react-compiler-runtime|@tiptap|prosemirror-|orderedmap|rope-sequence|w3c-keyname|linkifyjs|fast-equals)/ },
]
export default defineConfig({ plugins: [react()], base: './', css: { postcss: { plugins: [scaleText()] } }, build: { chunkSizeWarningLimit: 1200, rolldownOptions: { output: { codeSplitting: { groups: vendor } } } }, server: { proxy }, preview: { proxy } })
