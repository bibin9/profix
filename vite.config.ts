import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Server build (VITE_SERVER=1): /api goes to the PROfix server while developing or previewing; in production the
// server serves this build itself, on the same origin. The demo build is unchanged.
const api = process.env.PROFIX_API ?? 'http://localhost:4000'
const proxy = process.env.VITE_SERVER === '1' ? { '/api': { target: api, changeOrigin: true } } : undefined
export default defineConfig({ plugins: [react()], base: './', build: { chunkSizeWarningLimit: 1200 }, server: { proxy }, preview: { proxy } })
