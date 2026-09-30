import assert from 'node:assert/strict';
import test from 'node:test';
import { MeshPhysicalMaterial } from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { loadAuthenticModel } from '../src/authentic-model';
import { SOURCE_FILES } from '../src/assembly';

test('model loading works in Node and reports a failed relative asset by filename', async () => {
  const original = STLLoader.prototype.loadAsync;
  const requested: string[] = [];
  const material = new MeshPhysicalMaterial();
  STLLoader.prototype.loadAsync = async url => { requested.push(url); throw new Error('Network failure'); };
  try {
    await assert.rejects(loadAuthenticModel(material), { message:
      `Could not download the model file ${SOURCE_FILES[0]}. Check your connection and reload to retry.` });
    assert.deepEqual(requested, SOURCE_FILES.map(name => `./models/authentic/${encodeURIComponent(name)}`));
  } finally { STLLoader.prototype.loadAsync = original; material.dispose(); }
});
