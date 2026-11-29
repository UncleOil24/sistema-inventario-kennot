import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Versión de cada publicación: la app compara con /version.json y ofrece actualizar cuando hay una nueva
const VERSION = String(Date.now())

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'version-json',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION }) }) },
  }],
  define: { __VERSION__: JSON.stringify(VERSION) },
})
