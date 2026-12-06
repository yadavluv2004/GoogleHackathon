import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-runtime', test: /node_modules[/\\](react|react-dom|scheduler)[/\\]/, priority: 2 },
            { name: 'ant-design', test: /node_modules[/\\](antd|@ant-design|@rc-component)[/\\]/, maxSize: 350000 },
          ],
        },
      },
    },
  },
  server: { proxy: { '/api': { target: 'http://localhost:8080', ws: true } } },
})
