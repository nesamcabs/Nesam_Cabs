import path from 'node:path';
const here = import.meta.dirname;
const mods = path.resolve(here, '../node_modules');
const stub = (n) => path.join(here, n + '.jsx');
export default {
  root: here,
  esbuild: { jsx: 'automatic' },
  oxc: { jsx: { runtime: 'automatic' } },
  define: { __DEV__: 'false', global: 'globalThis' },
  resolve: { alias: [
    { find: /^react-native$/, replacement: path.join(mods, 'react-native-web') },
    { find: /^\.\/Text$/, replacement: stub('Text') },
    { find: /^\.\/AppFrame$/, replacement: stub('AppFrame') },
    { find: /^\.\/Icon$/, replacement: stub('Icon') },
    { find: /^react$/, replacement: path.join(mods, 'react') },
  ], extensions: ['.web.js', '.mjs', '.js', '.jsx', '.ts', '.tsx', '.json'] },
  server: { fs: { allow: [path.resolve(here, '..')] } },
};
