import { defineConfig } from 'vitest/config'

// Kept separate from vite.config.ts so tests do not load the geo or mock Vite plugins.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'build/**/*.test.ts', 'mock/**/*.test.ts'],
    env: {
      TZ: 'Asia/Shanghai',
    },
  },
})
