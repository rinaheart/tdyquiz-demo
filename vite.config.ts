import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const BLOCKED_MODULE_PREFIX = '\0tdyquiz-blocked-demo-module:';

function createProductionBundleIsolationPlugin(isProductionMode: boolean): Plugin {
  return {
    name: 'tdyquiz-production-bundle-isolation',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!isProductionMode) {
        return null;
      }
      const normalizedSource = source.replace(/\\/g, '/');
      if (
        normalizedSource.includes('src/services/mock/') ||
        normalizedSource.includes('src/data/seed/') ||
        normalizedSource.includes('/services/mock/') ||
        normalizedSource.includes('/data/seed/')
      ) {
        return `${BLOCKED_MODULE_PREFIX}${normalizedSource}`;
      }
      if (importer && (source.startsWith('.') || source.startsWith('/'))) {
        const resolved = await this.resolve(source, importer, {
          ...options,
          skipSelf: true,
        });
        const normalizedId = (resolved?.id ?? '').replace(/\\/g, '/');
        if (
          normalizedId.includes('/src/services/mock/') ||
          normalizedId.includes('/src/data/seed/')
        ) {
          return `${BLOCKED_MODULE_PREFIX}${normalizedId}`;
        }
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(BLOCKED_MODULE_PREFIX)) {
        return null;
      }
      return `
function blockedDemoAccess() {
  throw new Error('Demo and seed modules are excluded from the TdyQuiz production bundle.');
}
export const SEED_ALLOWLIST = [];
export const SEED_ACCESS_REQUESTS = [];
export const SEED_ATTEMPTS = [];
export const SEED_RESPONSES = [];
export const SEED_HISTORY_RESULTS = [];
export const SEED_COURSES = [];
export const SEED_QUESTIONS = [];
export const SEED_CLASSES = [];
export const DEMO_QUICK_ACCOUNTS = [];
export class MockAuthService { constructor() { blockedDemoAccess(); } }
export class MockDataService { constructor() { blockedDemoAccess(); } }
export class MockDemoStore { constructor() { blockedDemoAccess(); } }
`;
    },
  };
}

export default defineConfig(({mode}) => {
  const isProductionMode =
    mode === 'production-app' ||
    mode === 'production' ||
    process.env.VITE_APP_MODE === 'production';
  const appMode = isProductionMode ? 'production' : 'demo';

  return {
    define: {
      'import.meta.env.VITE_APP_MODE': JSON.stringify(appMode),
    },
    plugins: [
      createProductionBundleIsolationPlugin(isProductionMode),
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const distAiStudioAssets = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(distAiStudioAssets)) {
            fs.rmSync(distAiStudioAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
