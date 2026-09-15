import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Box3, Vector3 } from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { assemblePart, MODEL_DIMENSIONS, SOURCE_FILES } from '../src/assembly';

test('bundled models are the original source bytes and retain every triangle after assembly', () => {
  const base = new URL('../public/models/authentic/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', base), 'utf8'));
  const kenBounds = new Box3();
  const ballBounds = new Box3();
  let assembledMeshes = 0;
  for (const name of SOURCE_FILES) {
    const data = readFileSync(new URL(encodeURIComponent(name), base));
    const record = manifest.files.find((file: { name: string }) => file.name === name);
    assert.ok(record, `Missing source provenance for ${name}`);
    assert.equal(data.length, record.bytes);
    assert.equal(createHash('sha256').update(data).digest('hex').toUpperCase(), record.sha256);
    const source = new STLLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    const parts = assemblePart(name, source);
    assert.equal(parts.reduce((sum, part) => sum + part.geometry.getAttribute('position').count, 0),
      source.getAttribute('position').count, `Original triangles must be retained for ${name}`);
    for (const part of parts) {
      part.geometry.computeBoundingBox();
      (part.part === 'ken' ? kenBounds : ballBounds).union(part.geometry.boundingBox!);
      if (part.part === 'tama') {
        const positions = part.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          assert.ok(new Vector3().fromBufferAttribute(positions, i).length() < 0.0303,
            'Tama halves must be assembled into the original ball, not left on a print plate');
        }
      }
      assembledMeshes++;
      part.geometry.dispose();
    }
    source.dispose();
  }
  assert.equal(assembledMeshes, 8);
  assert.ok(Math.abs(kenBounds.min.y - MODEL_DIMENSIONS.bottomCupRim[1]) < 1e-6);
  assert.ok(Math.abs(kenBounds.max.y - MODEL_DIMENSIONS.spikeTipY) < 1e-6);
  assert.ok(Math.abs(kenBounds.getSize(new Vector3()).y - 0.159800358) < 1e-6);
  assert.ok(ballBounds.getSize(new Vector3()).x > 0.060 && ballBounds.getSize(new Vector3()).x < 0.0603);
});
