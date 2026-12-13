// ESLint flat config. The project ships with zero dependencies, so `npm run lint` runs ESLint
// through npx (nothing is installed into the repo and the Vercel deploy is untouched). The two
// helper packages are resolved from wherever ESLint itself was loaded.
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

const load = async (name) => {
  try {
    return (await import(name)).default;
  } catch {
    return createRequire(realpathSync(process.argv[1]))(name);
  }
};
const js = await load('@eslint/js');
const globals = await load('globals');

export default [
  { ignores: ['node_modules/**', 'dist/**', '.vercel/**', 'public/voice/**'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // Classic (non-module) scripts: the PWA registrar and the service worker.
  { files: ['public/pwa.js'], languageOptions: { sourceType: 'script' } },
  { files: ['public/sw.js'], languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } } },
];
