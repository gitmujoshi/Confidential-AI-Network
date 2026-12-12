import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendNodeModules = path.resolve(__dirname, 'node_modules');

// Allow JSX inside .js files across frontend/src, ../training/ui, and ../inference/ui
function jsxInJsPlugin() {
  return {
    name: 'treat-js-files-as-jsx',
    enforce: 'pre',
    async transform(code, id) {
      const cleanId = id.split('?')[0];
      if (!cleanId.endsWith('.js')) return null;
      if (cleanId.includes('/node_modules/')) return null;
      return transformWithEsbuild(code, cleanId, {
        loader: 'jsx',
        jsx: 'automatic',
      });
    },
  };
}

// Resolve bare package imports from sibling directories (../training/ui, ../inference/ui)
// using frontend/node_modules so shared feature UIs don't need duplicate node_modules trees.
function resolveSiblingImportsPlugin() {
  return {
    name: 'resolve-sibling-frontend-deps',
    async resolveId(source, importer, options) {
      if (!importer || source.startsWith('.') || source.startsWith('/') || source.startsWith('\0')) {
        return null;
      }
      if (!importer.startsWith(__dirname)) {
        const fakeImporter = path.join(frontendNodeModules, '__virtual_importer__.js');
        return this.resolve(source, fakeImporter, { ...options, skipSelf: true });
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'REACT_APP_']);
  const reactAppEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith('REACT_APP_')) {
      reactAppEnv[`process.env.${key}`] = JSON.stringify(value);
    }
  }

  return {
    plugins: [resolveSiblingImportsPlugin(), jsxInJsPlugin(), react()],
    envPrefix: ['VITE_', 'REACT_APP_'],
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode === 'production' ? 'production' : 'development'),
      'process.env.REACT_APP_API_URL': JSON.stringify(env.REACT_APP_API_URL ?? ''),
      'process.env.REACT_APP_TDP_PRIVATE_KEY': JSON.stringify(env.REACT_APP_TDP_PRIVATE_KEY ?? ''),
      'process.env.REACT_APP_TDC_PRIVATE_KEY': JSON.stringify(env.REACT_APP_TDC_PRIVATE_KEY ?? ''),
      'process.env.REACT_APP_CCRP_PRIVATE_KEY': JSON.stringify(env.REACT_APP_CCRP_PRIVATE_KEY ?? ''),
      ...reactAppEnv,
    },
    resolve: {
      dedupe: ['react', 'react-dom', '@emotion/react', '@emotion/styled'],
      alias: {
        '@': path.resolve(__dirname, 'src'),
      },
    },
    optimizeDeps: {
      include: ['@contract-management/value-objects'],
      esbuildOptions: {
        loader: {
          '.js': 'jsx',
        },
      },
    },
    server: {
      port: Number(process.env.FRONTEND_PORT || 3000),
      strictPort: false,
      fs: {
        allow: [path.resolve(__dirname, '..')],
      },
      proxy: {
        '/api': {
          target: 'http://localhost:5001',
          changeOrigin: true,
        },
        '/health': {
          target: 'http://localhost:5001',
          changeOrigin: true,
        },
      },
    },
    build: {
      outDir: 'build',
      sourcemap: false,
      chunkSizeWarningLimit: 900,
      commonjsOptions: {
        include: [/shared\/valueObjects\/dist/, /node_modules/],
      },
    },
  };
});
