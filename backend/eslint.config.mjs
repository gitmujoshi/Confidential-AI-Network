import globals from 'globals';

/**
 * Backend ESLint 9 flat configuration — enforces correctness, anti-footgun,
 * and security-hygiene rules across active backend source with --max-warnings=0.
 */
export default [
  {
    ignores: [
      'node_modules/**',
      'coverage/**',
      'services/vendor/**',
      'local-training/**',
      'migrations/**',
      'scripts/**',
      'tests/**'
    ]
  },
  {
    files: [
      'server.js',
      'config/**/*.js',
      'docs/**/*.js',
      'middleware/**/*.js',
      'routes/**/*.js',
      'services/**/*.js'
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node
      }
    },
    rules: {
      // Correctness & bug prevention
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-constant-condition': ['error', { checkLoops: false }],
      'no-redeclare': 'error',
      'no-shadow-restricted-names': 'error',
      'no-self-assign': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-negation': 'error',
      'valid-typeof': 'error',
      'use-isnan': 'error',

      // Security & anti-bad-practice rules
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-var': 'warn',
      'no-unused-vars': [
        'error',
        {
          args: 'none',
          caughtErrors: 'none',
          varsIgnorePattern: '^_'
        }
      ]
    }
  }
];
