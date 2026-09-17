/** Browser-local persistence for the lowest successful attempt count per drill. */
import { PRACTICE_DRILLS, type PracticeBests } from './practice';

export const PRACTICE_BESTS_KEY = 'kendama.practice-bests.v1';

export function loadPracticeBests(storage: Storage | null): PracticeBests {
  if (!storage) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(PRACTICE_BESTS_KEY) ?? '{}');
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null) return {};
  const bests: PracticeBests = {};
  for (const drill of PRACTICE_DRILLS) {
    const value = Reflect.get(parsed, drill.id);
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) bests[drill.id] = value;
  }
  return bests;
}

export function savePracticeBests(storage: Storage | null, bests: PracticeBests): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PRACTICE_BESTS_KEY, JSON.stringify(bests));
    return true;
  } catch {
    return false;
  }
}
