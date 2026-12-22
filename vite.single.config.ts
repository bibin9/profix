import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { scaleText } from './scripts/scale-text.ts'
import { viteSingleFile } from 'vite-plugin-singlefile'

// Builds the whole prototype into one self-contained HTML file (dist-single/index.html)
// that opens straight from disk with no server.
export default defineConfig({ plugins: [react(), viteSingleFile()], base: './', css: { postcss: { plugins: [scaleText()] } }, build: { outDir: 'dist-single', assetsInlineLimit: 100_000_000 } })
