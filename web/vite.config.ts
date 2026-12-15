import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const devPort = Number.parseInt(env.VITE_DEV_PORT || '', 10) || 5173;
  const proxyTarget = env.VITE_API_PROXY_TARGET?.trim() || 'http://localhost:3000';

  return {
    plugins: [vue()],
    server: {
      port: devPort,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
