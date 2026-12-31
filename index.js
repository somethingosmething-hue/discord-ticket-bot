'use strict';

const { start } = require('./src/bot');

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
