import { defineConfig } from 'vite';

export default defineConfig({
  base: '/jawa-jombie-3d/',
  server: {
    port: 5173,
    open: false,
    watch: {
      // Proyek ada di drive Windows (mount /mnt/c); polling agar HMR tetap
      // mendeteksi perubahan file dari sisi WSL.
      usePolling: true,
      interval: 300,
    },
  },
});