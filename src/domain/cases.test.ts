import { describe, expect, it } from 'vitest';
import { makeNode, makeReward } from '../test/factories';
import { closedCases, openCases } from './cases';

describe('cases', () => {
  const s1 = makeNode({ type: 'situation', order: 1 });
  const s2 = makeNode({ type: 'situation', order: 2 });
  const s3 = makeNode({ type: 'situation', order: 3 });
  const g = makeNode({ type: 'grammar', order: 4 });
  const nodes = [s3, g, s1, s2];

  it('lists closed cases oldest first, once each', () => {
    const rewards = [
      makeReward({ reason: 'case_closed', currency: 'parcel', amount: 1, refId: s2.id, createdAt: 50 }),
      makeReward({ reason: 'case_closed', currency: 'parcel', amount: 1, refId: s1.id, createdAt: 90 }),
      makeReward({ reason: 'case_closed', currency: 'parcel', amount: 1, refId: s1.id, createdAt: 95 }),
      makeReward({ reason: 'node_mastered', refId: s3.id, createdAt: 1 }),
      makeReward({ reason: 'case_closed', currency: 'parcel', amount: 1, refId: 'gone', createdAt: 1 }),
    ];
    const closed = closedCases(nodes, rewards);
    expect(closed.map((c) => [c.node.id, c.closedAt])).toEqual([[s2.id, 50], [s1.id, 90]]);
  });

  it('lists open cases in map order', () => {
    const rewards = [makeReward({ reason: 'case_closed', currency: 'parcel', refId: s2.id })];
    expect(openCases(nodes, rewards).map((n) => n.id)).toEqual([s1.id, s3.id]);
    expect(openCases(nodes, []).map((n) => n.id)).toEqual([s1.id, s2.id, s3.id]);
  });
});
