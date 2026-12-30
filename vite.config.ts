import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  /* API routes only run on Vercel, so local dev reads the two public, read-only ones from the live site.
     The contact form is deliberately not included: testing it here must not send real email. */
  server: { proxy: { '^/api/(visits|profiles)': { target: 'https://harivansh-b.vercel.app', changeOrigin: true } } },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: { output: { manualChunks: { three: ['three'], gsap: ['gsap'], react: ['react', 'react-dom'] } } },
  },
})
