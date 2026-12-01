'use strict';
/* The running code's git commit (short), read from .git without running git. Shown in /help and the start-up log. */
const fs = require('fs');
const path = require('path');

function appVersion(dir = path.join(__dirname, '..')) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head.slice(0, 7);
    const ref = head.slice(4).trim();
    try { return fs.readFileSync(path.join(dir, '.git', ref), 'utf8').trim().slice(0, 7); }
    catch (e) {
      const line = fs.readFileSync(path.join(dir, '.git', 'packed-refs'), 'utf8').split('\n').find(l => l.trim().endsWith(' ' + ref));
      return line ? line.slice(0, 7) : 'unknown';
    }
  } catch (e) { return 'unknown'; }
}

module.exports = { appVersion };
