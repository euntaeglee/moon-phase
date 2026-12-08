import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' — h,Lab 등 하위 경로/서브도메인 어디에 올려도 동작하도록 상대 경로 빌드
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
})
