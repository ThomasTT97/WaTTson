import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime']
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'recharts',
        'motion/react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore'
      ]
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      proxy: {
        '/api/intervals-proxy': {
          target: 'https://intervals.icu',
          changeOrigin: true,
          secure: true,
          rewrite: (path) => path.replace(/^\/api\/intervals-proxy/, '')
        }
      }
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode)
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-charts': ['recharts'],
            'vendor-firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore'],
            'vendor-motion': ['motion/react']
          }
        }
      }
    }
  };
});
