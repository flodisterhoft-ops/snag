import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Old copies of the project kept in audit/ have tests of their own.
  test: { dir: 'tests' },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared')
    }
  }
})
