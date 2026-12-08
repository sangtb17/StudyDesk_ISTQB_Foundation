/* Script soi nhanh 1 file nguồn: node tools/_inspect.js <file> [--head|--explain] */
'use strict';
const path = require('path');
const X = require('./extract-bank.js');

const file = process.argv[2];
if (!file) { console.error('usage: node tools/_inspect.js <file>'); process.exit(1); }
const mode = process.argv[3] || '--head';

const src = X.readSource(file);
const raw = src.html;
console.log('bytes:', raw.length, '| encoding sample:', JSON.stringify(raw.slice(0, 60)));

const lines = X.toLines(X.tokenizeImages(raw, path.dirname(file), [], src.zip));
console.log('lines:', lines.length);
const heads = lines.filter((l) => /cau hoi|câu hỏi/i.test(l));
console.log('lines containing "hoi":', heads.length);
heads.slice(0, 5).forEach((l) => console.log('  >', JSON.stringify(l.slice(0, 100))));

const blocks = X.splitBlocks(lines);
console.log('blocks:', blocks.length);

if (mode === '--head') {
  blocks.slice(0, 2).forEach((b, i) => {
    console.log(`\n--- BLOCK ${i} (${b.length} lines) ---`);
    b.slice(0, 14).forEach((l) => console.log('   ', JSON.stringify(l.slice(0, 120))));
    const q = X.parseBlock(b);
    console.log('  => text:', JSON.stringify(q.text.slice(0, 100)));
    console.log('  => options:', q.options.length, 'answer:', q.answer, 'exp:', JSON.stringify(q.explanation.slice(0, 80)));
  });
}

if (mode === '--explain') {
  let noExp = 0;
  blocks.forEach((b) => {
    const q = X.parseBlock(b);
    if (!q.explanation) {
      noExp++;
      if (noExp <= 3) {
        console.log('\n--- NO EXPLAIN ---');
        b.forEach((l) => console.log('   ', JSON.stringify(l.slice(0, 130))));
      }
    }
  });
  console.log('\nblocks without explanation:', noExp, '/', blocks.length);
}
