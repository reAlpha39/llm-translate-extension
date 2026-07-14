import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'src',
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'LLM Translate',
    description: 'Translate pages in place using a local Ollama LLM. Text never leaves your machine.',
    permissions: ['storage', 'tabs'],
    host_permissions: ['http://localhost:11434/*'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
  },
})
