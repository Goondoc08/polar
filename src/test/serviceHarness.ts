import { PolarDb } from '../db/db';
import { ensureSeeded } from '../db/seed';
import type { SkillMapSeed } from '../domain/types';

/** Small hand-built map. Ids are test data only. */
export const TEST_MAP: SkillMapSeed = {
  version: 1,
  lines: [
    { id: 'L-g', name: 'Grammar', type: 'grammar' },
    { id: 'L-v', name: 'Vocab', type: 'vocabulary' },
    { id: 'L-s', name: 'Situations', type: 'situation' },
  ],
  nodes: [
    { id: 'g1', type: 'grammar', title: 'Gram One', cefr: 'A1', line: 'L-g', prereqIds: [], teachingNote: 'note g1' },
    { id: 'v1', type: 'vocabulary', title: 'Vocab One', cefr: 'A1', line: 'L-v', prereqIds: [], teachingNote: 'note v1' },
    { id: 'g2', type: 'grammar', title: 'Gram Two', cefr: 'A2', line: 'L-g', prereqIds: ['g1'], teachingNote: 'note g2' },
    { id: 's1', type: 'situation', title: 'Sit One', cefr: 'A2', line: 'L-s', prereqIds: ['g1'], teachingNote: 'note s1', canDo: 'I can do it' },
    { id: 'g3', type: 'grammar', title: 'Gram Three', cefr: 'B1', line: 'L-g', prereqIds: ['g2'], teachingNote: 'note g3' },
  ],
};

export const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

export async function makeDb(map: SkillMapSeed = TEST_MAP): Promise<PolarDb> {
  const db = new PolarDb('test-' + crypto.randomUUID());
  await ensureSeeded(db, map, T0);
  return db;
}
