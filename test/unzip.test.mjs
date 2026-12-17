// The zip reader the import uses, against zips made by Python's zipfile (stored and deflated).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip } from '../public/js/unzip.js';

test('readZip lists files, skips folders and Mac extras, and unpacks stored and deflated entries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hmzip-'));
  const zip = join(dir, 'a.zip');
  execFileSync('python3', ['-c', `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.writestr('export/heartmap.json', '{"version":1,"moments":[]}' * 50, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr('export/photos/IMG_1.jpg', bytes(range(256)) * 4, compress_type=zipfile.ZIP_STORED)
    z.writestr('export/', '')
    z.writestr('__MACOSX/export/._IMG_1.jpg', 'x')
`, zip]);
  const entries = await readZip(new Blob([readFileSync(zip)]));
  assert.deepEqual([...entries.keys()].sort(), ['export/heartmap.json', 'export/photos/IMG_1.jpg']);
  const json = await (await entries.get('export/heartmap.json')()).text();
  assert.equal(json, '{"version":1,"moments":[]}'.repeat(50));
  const img = new Uint8Array(await (await entries.get('export/photos/IMG_1.jpg')()).arrayBuffer());
  assert.equal(img.length, 1024);
  assert.equal(img[255], 255);
  await assert.rejects(readZip(new Blob(['not a zip'])), /isn't a zip/);
});
