import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPracticeBests, PRACTICE_BESTS_KEY, savePracticeBests } from '../src/practice-storage';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

test('practice PBs persist locally and ignore malformed values', () => {
  const storage = new MemoryStorage();
  assert.equal(savePracticeBests(storage, { big: 4, 'small-bird': 2 }), true);
  assert.deepEqual(loadPracticeBests(storage), { big: 4, 'small-bird': 2 });

  storage.setItem(PRACTICE_BESTS_KEY, JSON.stringify({ big: -1, small: 2.5, base: 3, unknown: 1 }));
  assert.deepEqual(loadPracticeBests(storage), { base: 3 });
  storage.setItem(PRACTICE_BESTS_KEY, '{broken');
  assert.deepEqual(loadPracticeBests(storage), {});
});
