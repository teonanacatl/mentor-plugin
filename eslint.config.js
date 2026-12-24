'use strict';

const js = require('@eslint/js');

module.exports = [
  { ignores: ['plugins/mentor/evals/results/', '.ablation/'] },
  js.configs.recommended,
  {
    languageOptions: {
      sourceType: 'commonjs',
      globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly', __dirname: 'readonly', setTimeout: 'readonly' },
    },
  },
];
