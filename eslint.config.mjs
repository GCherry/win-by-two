import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const NODE_BUILTINS = [
  'fs',
  'path',
  'os',
  'crypto',
  'http',
  'https',
  'net',
  'tls',
  'child_process',
  'url',
  'stream',
  'buffer',
  'util',
  'events',
  'zlib',
  'process',
  'worker_threads',
  'dns',
  'readline',
  'timers',
  'vm',
  'module',
  'assert',
  'async_hooks',
];

const CORE_RESTRICTED_IMPORTS = {
  paths: [
    ...NODE_BUILTINS.map((name) => ({
      name,
      message: '@wb2/core must stay Expo-portable and cannot import Node built-ins.',
    })),
    { name: 'react-dom', message: '@wb2/core must stay Expo-portable (no react-dom).' },
    { name: 'recharts', message: '@wb2/core must stay Expo-portable (no recharts).' },
    { name: 'lucide-react', message: '@wb2/core must stay Expo-portable (no lucide-react).' },
    { name: 'hono', message: '@wb2/core must stay platform-agnostic (no hono).' },
    { name: 'drizzle-orm', message: '@wb2/core must stay platform-agnostic (no drizzle-orm).' },
    {
      name: 'better-sqlite3',
      message: '@wb2/core must stay platform-agnostic (no better-sqlite3).',
    },
    {
      name: '@hono/node-server',
      message: '@wb2/core must stay platform-agnostic (no @hono/node-server).',
    },
    {
      name: '@modelcontextprotocol/sdk',
      message: '@wb2/core must stay platform-agnostic (no MCP SDK).',
    },
    { name: '@wb2/server', message: '@wb2/core cannot depend on @wb2/server.' },
    { name: '@wb2/web', message: '@wb2/core cannot depend on @wb2/web.' },
  ],
  patterns: [
    {
      group: [
        'node:*',
        'react-dom/*',
        'recharts/*',
        'hono/*',
        'drizzle-orm/*',
        '@modelcontextprotocol/sdk/*',
        '@wb2/server/*',
        '@wb2/web/*',
        '**/apps/server/**',
        '**/apps/web/**',
      ],
      message: '@wb2/core must stay Expo-portable and platform-agnostic.',
    },
  ],
};

const CORE_RESTRICTED_GLOBALS = [
  { name: 'window', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'document', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'localStorage', message: '@wb2/core must stay Expo-portable (no Web Storage globals).' },
  {
    name: 'sessionStorage',
    message: '@wb2/core must stay Expo-portable (no Web Storage globals).',
  },
  { name: 'navigator', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'location', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'history', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'HTMLElement', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'Element', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'Node', message: '@wb2/core must stay Expo-portable (no DOM globals).' },
  { name: 'process', message: '@wb2/core must stay Expo-portable (no Node globals).' },
  { name: 'Buffer', message: '@wb2/core must stay Expo-portable (no Node globals).' },
  { name: '__dirname', message: '@wb2/core must stay Expo-portable (no Node globals).' },
  { name: '__filename', message: '@wb2/core must stay Expo-portable (no Node globals).' },
];

const WEB_SERVER_BOUNDARY_PATTERNS = [
  {
    group: ['@wb2/server', '@wb2/server/*', '**/apps/server/**'],
    message: 'apps/web must not import from apps/server; share contracts via @wb2/core/types.',
  },
];

// Bound hex color matches on token/CSS delimiters so anchors (#main-content),
// element IDs (#root), markdown headings (# Bench), and issue refs (#60) pass.
const HEX_COLOR_PATTERN =
  '/(?:^|[\\s\\x5b(:=,])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?=$|[\\s\\x5d);,\'"])/';

const HEX_LITERAL_SELECTORS = [
  {
    selector: `Literal[value=${HEX_COLOR_PATTERN}]`,
    message: 'Use semantic design tokens (var(--wb2-*)) instead of hardcoded hex colors in TSX.',
  },
  {
    selector: `TemplateElement[value.cooked=${HEX_COLOR_PATTERN}]`,
    message: 'Use semantic design tokens (var(--wb2-*)) instead of hardcoded hex colors in TSX.',
  },
];

const UNPINNED_CLOCK_SELECTORS = [
  {
    selector: 'NewExpression[callee.name="Date"][arguments.length=0]',
    message: 'Pin test clocks with explicit timestamps or DEFAULT_TEST_NOW_ISO instead of new Date().',
  },
  {
    selector: 'CallExpression[callee.object.name="Date"][callee.property.name="now"]',
    message: 'Pin test clocks with explicit timestamps or DEFAULT_TEST_NOW_MS instead of Date.now().',
  },
  {
    selector: 'CallExpression[callee.name="Date"][arguments.length=0]',
    message: 'Pin test clocks with explicit timestamps instead of Date().',
  },
];

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.vite/**',
      'coverage/**',
      '.worktrees/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/core/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.es2022,
      },
    },
    rules: {
      'no-restricted-imports': ['error', CORE_RESTRICTED_IMPORTS],
      'no-restricted-globals': ['error', ...CORE_RESTRICTED_GLOBALS],
    },
  },
  {
    files: ['apps/server/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['apps/server/src/fitbod/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../google', '../google/*', '**/google/**', '../peloton', '../peloton/*', '**/peloton/**'],
              message: 'fitbod/ must not import from google/ or peloton/; share helpers via apps/server/src/shared/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/server/src/google/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../fitbod', '../fitbod/*', '**/fitbod/**', '../peloton', '../peloton/*', '**/peloton/**'],
              message: 'google/ must not import from fitbod/ or peloton/; share helpers via apps/server/src/shared/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/server/src/peloton/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../fitbod', '../fitbod/*', '**/fitbod/**', '../google', '../google/*', '**/google/**'],
              message: 'peloton/ must not import from fitbod/ or google/; share helpers via apps/server/src/shared/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
  {
    files: ['apps/web/src/features/**/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: WEB_SERVER_BOUNDARY_PATTERNS,
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/features/**/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'recharts',
              message: 'Isolate Recharts imports to apps/web/src/features/**/components/**.',
            },
          ],
          patterns: [
            {
              group: ['recharts/*'],
              message: 'Isolate Recharts imports to apps/web/src/features/**/components/**.',
            },
            ...WEB_SERVER_BOUNDARY_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.tsx'],
    ignores: ['apps/web/src/**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...HEX_LITERAL_SELECTORS],
    },
  },
  {
    files: ['**/*.test.ts'],
    ignores: ['**/*.live.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...UNPINNED_CLOCK_SELECTORS],
    },
  },
  {
    // Compose hex and clock selectors explicitly so flat config does not shadow either rule.
    files: ['apps/web/src/**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': ['error', ...HEX_LITERAL_SELECTORS, ...UNPINNED_CLOCK_SELECTORS],
    },
  },
  {
    files: ['packages/core/src/**/*.ts', 'apps/server/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**', '**/*.test.{ts,tsx}', '**/e2e/**'],
    rules: {
      'max-lines': ['warn', { max: 500, skipBlankLines: true, skipComments: true }],
    },
  },
);
