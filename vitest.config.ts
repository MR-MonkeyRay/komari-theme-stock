import { defineConfig } from 'vitest/config'

// Standalone Vitest config so Node unit tests do not instantiate Vite's build-time geo or dev mock plugins.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'build/**/*.test.ts', 'mock/**/*.test.ts'],
    env: {
      TZ: 'Asia/Shanghai',
    },
  },
})
