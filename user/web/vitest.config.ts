import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));
const slashes = (p: string) => p.split(path.sep).join('/');
const appSrc = slashes(path.resolve(here, '../app/src'));

/** Mirrors vite.config.ts so @core modules resolve web shims instead of React Native packages under Vitest. */
function sharedAppSource(): Plugin {
  return {
    name: 'nesam-shared-app-source',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer) return null;
      const from = slashes(importer);
      if (from.startsWith(appSrc) && /(^|\/)config\/firebase$/.test(source)) {
        return path.resolve(here, 'src/platform/firebase.ts');
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [sharedAppSource()],
  resolve: {
    alias: {
      '@core': path.resolve(here, '../app/src'),
      '@': path.resolve(here, 'src'),
      'expo-location': path.resolve(here, 'src/platform/expoLocation.ts'),
    },
  },
  define: { __DEV__: 'false' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
