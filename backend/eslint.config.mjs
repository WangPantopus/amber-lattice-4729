import globals from 'globals';

// A missing import can escape tests when only one checkout path uses it.
export default [
  { ignores: ['coverage/**', 'tests/**'] },
  {
    files: ['**/*.{js,cjs,mjs}'],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: { 'no-undef': 'error' },
  },
  {
    files: ['**/*.{js,cjs}'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
];
