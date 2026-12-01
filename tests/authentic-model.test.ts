import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, MeshPhysicalMaterial } from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { loadAuthenticModel } from '../src/authentic-model';
import { SOURCE_FILES } from '../src/assembly';

test('failed model loading stops progress and disposes earlier and later downloads', async () => {
  const original = STLLoader.prototype.loadAsync;
  const requests: {
    resolve: (geometry: BufferGeometry) => void;
    reject: (error: Error) => void;
    progress?: (event: ProgressEvent) => void;
  }[] = [];
  const material = new MeshPhysicalMaterial();
  const reports: number[] = [];
  const early = new BufferGeometry();
  const late = new BufferGeometry();
  let earlyDisposals = 0;
  let lateDisposals = 0;
  early.addEventListener('dispose', () => { earlyDisposals++; });
  late.addEventListener('dispose', () => { lateDisposals++; });
  STLLoader.prototype.loadAsync = (_url, progress) => new Promise((resolve, reject) => {
    requests.push({ resolve, reject, progress });
  });
  try {
    const loading = loadAuthenticModel(material, value => { reports.push(value); });
    requests[0].resolve(early);
    await Promise.resolve();
    requests[1].reject(new Error('Network failure'));
    await assert.rejects(loading, /Could not download the model file/);
    const reportCount = reports.length;
    const progress = Object.assign(new Event('progress'), { lengthComputable: true, loaded: 100, total: 100 });
    requests[2].progress?.(progress);
    requests[2].resolve(late);
    for (const request of requests.slice(3)) request.reject(new Error('Network failure'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(reports.length, reportCount);
    assert.equal(earlyDisposals, 1);
    assert.equal(lateDisposals, 1);
  } finally { STLLoader.prototype.loadAsync = original; material.dispose(); }
});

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
