'use strict';
const path = require('node:path');

// Every kind of file in the renderer build: a page or a font sent without its type does not load.
const FILE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

const fileType = (file) => FILE_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

module.exports = { FILE_TYPES, fileType };
