// ESLint flat config. Catches mistakes (undefined names, unused variables, loose equality)
// and requires JSDoc on every function (CLAUDE.md, "Documentation rules").
import js from '@eslint/js';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'tests/out/'] },
  js.configs.recommended,
  jsdoc.configs['flat/recommended-typescript-flavor'],
  {
    files: ['site/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, THREE: 'readonly' },
    },
  },
  {
    files: ['tests/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: globals.node },
  },
  {
    rules: {
      'no-undef': 'error',
      'no-unused-vars': 'error',
      eqeqeq: 'error',
      'prefer-const': 'error',
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: false,
          // Declarations and named function values need docs; inline one-line callbacks do not.
          require: { FunctionDeclaration: true, MethodDefinition: true },
          contexts: ['VariableDeclarator > ArrowFunctionExpression', 'VariableDeclarator > FunctionExpression'],
        },
      ],
      'jsdoc/require-param': 'error',
      'jsdoc/require-param-type': 'error',
      'jsdoc/require-param-description': 'error',
      'jsdoc/require-returns': 'error',
      'jsdoc/require-returns-type': 'error',
      'jsdoc/require-returns-description': 'error',
      'jsdoc/require-description': 'error',
      'jsdoc/no-undefined-types': 'off',
      // Three.js r128 objects are untyped (globals.d.ts), so `any` is honest for them.
      'jsdoc/reject-any-type': 'off',
      // House style: one blank line between the description and the tags.
      'jsdoc/tag-lines': ['error', 'any', { startLines: 1 }],
    },
  },
  {
    // Test files: the test names describe each case; arrow callbacks need no JSDoc.
    files: ['tests/**/*.js'],
    rules: { 'jsdoc/require-jsdoc': 'off' },
  },
];
