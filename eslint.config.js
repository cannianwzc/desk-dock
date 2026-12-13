import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modulesRoot = path.join(__dirname, 'src', 'modules');
const moduleDirs = fs.existsSync(modulesRoot)
  ? fs
      .readdirSync(modulesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  : [];

const crossModuleIsolationRules = moduleDirs.flatMap((dir) => {
  const others = moduleDirs.filter((other) => other !== dir);
  const crossPatterns = [
    {
      group: ['@tauri-apps/*'],
      message: '请通过 src/bridge/* 桥接层访问 Tauri IPC，不要在业务代码中直接导入。',
    },
    {
      group: [
        '@/store/*',
        '**/store/useDockStore*',
        '**/store/useToastStore*',
        '@/components/*',
        '@/bridge/dockBridge',
        '**/bridge/dockBridge*',
      ],
      message: '功能积木不得耦合宿主内部 Store/组件/DockBridge，请通过 host 上下文交互。',
    },
    ...others.map((other) => ({
      group: [`@/modules/${other}`, `@/modules/${other}/*`, `**/${other}/*`],
      message: `积木「${dir}」禁止跨模块直接导入「${other}」，请通过共享桥接层或宿主能力通信。`,
    })),
  ];

  return [
    {
      files: [`src/modules/${dir}/**/*.{ts,tsx}`],
      rules: {
        'no-restricted-imports': ['error', { patterns: crossPatterns }],
      },
    },
    {
      files: [`src/modules/${dir}/components/**/*.{ts,tsx}`],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              ...crossPatterns,
              {
                group: ['@/bridge/*', '**/bridge/*'],
                message: '展示组件应保持纯粹，请通过 props 或模块 store 交互。',
              },
            ],
          },
        ],
      },
    },
  ];
});

export default tseslint.config(
  {
    ignores: ['dist', 'node_modules', 'src-tauri/target', 'src-tauri/gen'],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // 架构边界约束：禁止在 src/bridge 之外直接调用 Tauri 原生 API。
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/bridge/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/*'],
              message: '请通过 src/bridge/* 桥接层访问 Tauri IPC，不要在业务代码中直接导入。',
            },
          ],
        },
      ],
    },
  },
  {
    // 架构边界约束：纯展示组件不得直接依赖 bridge 层（含相对路径绕过）。
    files: ['src/components/**/*.{ts,tsx}', 'src/modules/*/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/*', '@/bridge/*', '**/bridge/*'],
              message: '展示组件应保持纯粹，请通过 props 或模块 store 交互。',
            },
          ],
        },
      ],
    },
  },
  ...crossModuleIsolationRules,
);
