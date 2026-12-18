import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildZipBuffer, collectProjectEntries } from '../../server/zipExport';

test('collectProjectEntries includes source files and excludes secrets/runtime artifacts', () => {
  const entries = collectProjectEntries(process.cwd(), 'XAVRIONKMD');
  const names = entries.map((e) => e.name);

  assert.ok(names.includes('XAVRIONKMD/package.json'));
  assert.ok(names.includes('XAVRIONKMD/server.ts'));
  assert.ok(names.includes('XAVRIONKMD/Dockerfile'));
  assert.ok(names.includes('XAVRIONKMD/.env.example'));
  assert.ok(names.includes('XAVRIONKMD/src/App.tsx'));

  assert.ok(!names.some((n) => n.includes('node_modules/')));
  assert.ok(!names.some((n) => n.includes('/dist/')));
  assert.ok(!names.some((n) => n.includes('/data/')));
  assert.ok(!names.some((n) => path.basename(n) === '.env'));
  assert.ok(!names.some((n) => n.endsWith('.db')));
});

test('buildZipBuffer produces valid PKZIP headers and EOCD footer', () => {
  const entries = collectProjectEntries(process.cwd(), 'XAVRIONKMD');
  const zip = buildZipBuffer(entries);

  assert.equal(zip.readUInt32LE(0), 0x04034b50); // Local file header signature
  const eocdOffset = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocdOffset > 0);
  assert.equal(zip.readUInt16LE(eocdOffset + 8), entries.length);
});
