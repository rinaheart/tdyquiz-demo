import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv, type Plugin} from 'vite';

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

function validateProductionBuildEnv(
  mode: string,
  env: Record<string, string | undefined>,
): void {
  const requestedAppMode = (env.VITE_APP_MODE ?? '').trim().toLowerCase();
  if (
    (mode === 'production-app' || mode === 'staging-app' || mode === 'production') &&
    requestedAppMode === 'demo'
  ) {
    throw new Error(
      '[TdyQuiz Build Config Error] VITE_APP_MODE=demo không thể dùng cùng build production/staging. Hãy đặt VITE_APP_MODE=production trong .env.production-app.local hoặc .env.staging-app.local.',
    );
  }

  const requiredKeys = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_APP_ID',
  ] as const;

  const missing = requiredKeys.filter((k) => !(env[k] ?? '').trim());
  if (missing.length > 0) {
    throw new Error(
      `[TdyQuiz Build Config Error] Thiếu cấu hình Firebase cho build production (${missing.join(', ')}). Hãy tạo .env.production-app.local (xem .env.example) trước khi chạy build:production.`,
    );
  }

  const placeholderRegex =
    /(your[-_]|<replace|placeholder|example\.com|changeme|firebase-web-api-key)/i;
  const unresolvedPlaceholders = requiredKeys.filter((k) =>
    placeholderRegex.test((env[k] ?? '').trim()),
  );
  if (unresolvedPlaceholders.length > 0) {
    throw new Error(
      `[TdyQuiz Build Config Error] Phát hiện giá trị placeholder chưa thay thế ở ${unresolvedPlaceholders.join(', ')}. Hãy điền cấu hình Firebase Web App thật trong .env.production-app.local.`,
    );
  }

  const allowCiDummy = env.VITE_ALLOW_CI_DUMMY_FIREBASE === 'true';
  if (!allowCiDummy) {
    const dummyKeys = requiredKeys.filter((k) =>
      /^(ci-dummy|dummy[-_])/i.test((env[k] ?? '').trim()),
    );
    if (dummyKeys.length > 0) {
      throw new Error(
        `[TdyQuiz Build Config Error] Giá trị CI dummy (${dummyKeys.join(', ')}) chỉ được phép trong CI khi bật VITE_ALLOW_CI_DUMMY_FIREBASE=true, không dùng cho bản deploy thật.`,
      );
    }
  }
}

export default defineConfig(({command, mode}) => {
  const loadedEnv = loadEnv(mode, __dirname, '');
  const mergedEnv: Record<string, string | undefined> = {
    ...loadedEnv,
    ...process.env,
  };
  const isProductionMode =
    mode === 'production-app' ||
    mode === 'staging-app' ||
    (mergedEnv.VITE_APP_MODE ?? '').trim().toLowerCase() === 'production';
  const appMode = isProductionMode ? 'production' : 'demo';

  if (command === 'build' && isProductionMode) {
    validateProductionBuildEnv(mode, mergedEnv);
  }

  return {
    build: {
      sourcemap: false,
    },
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
