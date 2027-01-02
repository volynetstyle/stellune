import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Mistakes only: the layout is Prettier's (.prettierrc), undefined names and types are the compiler's.
export default defineConfig(
  globalIgnores([
    '.*/',
    '**/.venv/',
    'dist/',
    'public/',
    'artifacts/',
    'notes/',
    'checks/out/',
    'playwright-report/',
    'test-results/',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      // `a && b()` and `a ? b() : c()` are statements here.
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Its fixes break what noUncheckedIndexedAccess and tuples need.
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      // A function can be async because its interface is.
      '@typescript-eslint/require-await': 'off',
      // The reason of an AbortSignal can be anything, and is passed on as it is.
      '@typescript-eslint/prefer-promise-reject-errors': [
        'error',
        { allowThrowingAny: true, allowThrowingUnknown: true },
      ],
      // Listeners and timers can be async.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false } }],
      // Constants keep the digits of their source.
      'no-loss-of-precision': 'off',
    },
  },
  {
    // These read JSON, reach into a page and wrap the methods of WebGPU to count calls.
    files: ['checks/**', 'tests/**', 'tools/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    // What plans the frames and keeps what was drawn knows none of the objects that go their own way: it asks how fast the swiftest
    // of them goes (src/app/sky/movers.ts; spec/architecture.md, section 4). One more of them changes none of these files.
    files: [
      'src/app/runtime/{clock,stillness,presentation}.ts',
      'src/app/sky/{labels,placement,prominence,sprite}.ts',
      'src/render/frame.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'ImportSpecifier[imported.name="STATION"]',
          'MemberExpression[property.name="station"]',
          'ObjectPattern > Property[key.name="station"]',
        ].map((selector) => ({
          selector,
          message: 'Ask movers.ts for what goes its own way, and name none of it here.',
        })),
      ],
    },
  },
  ...astro.configs.recommended,
  {
    // The scripts of the pages, which the plugin hands over as files that no project has. `astro check` knows their types.
    files: ['**/*.astro/*.{js,ts}'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { parserOptions: { project: null } },
  },
);
