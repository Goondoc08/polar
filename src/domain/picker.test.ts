import { makeAttempt, makeCard, makeNode } from '../test/factories';
import { DAY_MS } from './dates';
import { newFsrsState, reviewCard } from './fsrs';
import { errorTagCounts, pickSession, topErrorTags } from './picker';
import type { NodeView } from './strength';
import { ERROR_TAGS } from './types';
import type { Card, Cefr, NodeStatus } from './types';

const NOW = new Date(2026, 5, 10, 9).getTime();

const view = (
  id: string,
  status: NodeStatus,
  strength = 0,
  cefr: Cefr = 'A1',
  order = 1,
): NodeView => ({ node: makeNode({ id, cefr, order }), strength, evidenceMastered: false, status, reviewedCards: 0 });

/** A reviewed card whose due date is `daysAgo` days before NOW. */
function dueCard(id: string, daysAgo: number): Card {
  const s = { ...reviewCard(newFsrsState(0), 'correct', 0), due: NOW - daysAgo * DAY_MS };
  return makeCard({ id, fsrs: s, due: s.due });
}

describe('pickSession', () => {
  const views = [view('p', 'practicing', 40)];

  it('takes most overdue reviews first, capped at length minus new target', () => {
    const cards = [dueCard('a', 1), dueCard('b', 5), dueCard('c', 3), dueCard('d', 2), dueCard('e', 4), dueCard('f', 6)];
    const r = pickSession({ views, cards, sessionLength: 6, now: NOW });
    expect(r.reviewCardIds).toEqual(['f', 'b', 'e', 'c']);
    expect(r.newCount).toBe(2);
    expect(r.nodeId).toBe('p');
  });
  it('fills with new when few reviews are due', () => {
    const r = pickSession({ views, cards: [dueCard('a', 1)], sessionLength: 6, now: NOW });
    expect(r.reviewCardIds).toEqual(['a']);
    expect(r.newCount).toBe(5);
  });
  it('ignores unreviewed and not-yet-due cards', () => {
    const future = dueCard('x', -3);
    const r = pickSession({ views, cards: [future, makeCard({ id: 'new' })], sessionLength: 6, now: NOW });
    expect(r.reviewCardIds).toEqual([]);
    expect(r.newCount).toBe(6);
  });
  it('allNew skips reviews', () => {
    const r = pickSession({ views, cards: [dueCard('a', 1)], sessionLength: 6, now: NOW, allNew: true });
    expect(r.reviewCardIds).toEqual([]);
    expect(r.newCount).toBe(6);
  });
  it('node choice: preferred > practicing lowest > available lowest band/order > mastered lowest', () => {
    const vs = [
      view('m1', 'mastered', 90),
      view('m2', 'mastered', 85),
      view('av-a2', 'available', 0, 'A2', 1),
      view('av-a1b', 'available', 0, 'A1', 5),
      view('av-a1a', 'available', 0, 'A1', 2),
      view('pr1', 'practicing', 50),
      view('pr2', 'practicing', 30),
      view('lk', 'locked'),
    ];
    const pick = (v: NodeView[], pref?: string | null) =>
      pickSession({ views: v, cards: [], sessionLength: 6, now: NOW, preferredNodeId: pref }).nodeId;
    expect(pick(vs, 'm1')).toBe('m1');
    expect(pick(vs, 'lk')).toBe('pr2');
    expect(pick(vs, 'nope')).toBe('pr2');
    expect(pick(vs.filter((v) => v.status !== 'practicing' && v.status !== 'locked'))).toBe('av-a1a');
    expect(pick(vs.filter((v) => v.status === 'mastered'))).toBe('m2');
  });
  it('with no node, reviews fill the whole session and nothing is new', () => {
    const cards = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => dueCard(id, i + 1));
    const r = pickSession({ views: [view('lk', 'locked')], cards, sessionLength: 6, now: NOW });
    expect(r.nodeId).toBeNull();
    expect(r.newCount).toBe(0);
    expect(r.reviewCardIds).toHaveLength(6);
  });
});

describe('error tags', () => {
  const t = ERROR_TAGS;
  it('topErrorTags counts minor/wrong in the recent window, ties by ERROR_TAGS order', () => {
    const attempts = [
      makeAttempt({ createdAt: 1, verdict: 'wrong', errorTags: [t[0]] }),
      makeAttempt({ createdAt: 2, verdict: 'wrong', errorTags: [t[3], t[1]] }),
      makeAttempt({ createdAt: 3, verdict: 'minor', errorTags: [t[3]] }),
      makeAttempt({ createdAt: 4, verdict: 'correct', errorTags: [t[5]] }),
      makeAttempt({ createdAt: 5, verdict: 'pending', errorTags: [t[5]] }),
    ];
    expect(topErrorTags(attempts, 5, 100)).toEqual([t[3], t[0], t[1]]);
    expect(topErrorTags(attempts, 1, 100)).toEqual([t[3]]);
  });
  it('window keeps only the most recent attempts', () => {
    const attempts = [
      makeAttempt({ createdAt: 1, verdict: 'wrong', errorTags: [t[0]] }),
      makeAttempt({ createdAt: 2, verdict: 'wrong', errorTags: [t[0]] }),
      makeAttempt({ createdAt: 9, verdict: 'wrong', errorTags: [t[2]] }),
    ];
    expect(topErrorTags(attempts, 5, 1)).toEqual([t[2]]);
  });
  it('errorTagCounts lists every tag in order, including zeros, since a time', () => {
    const attempts = [
      makeAttempt({ createdAt: 10, errorTags: [t[1]] }),
      makeAttempt({ createdAt: 20, errorTags: [t[1], t[2]] }),
    ];
    const r = errorTagCounts(attempts, 15);
    expect(r.map((x) => x.tag)).toEqual([...t]);
    expect(r[1].count).toBe(1);
    expect(r[2].count).toBe(1);
    expect(r[0].count).toBe(0);
    expect(errorTagCounts(attempts, 0)[1].count).toBe(2);
  });
  it('ignores reading attempts in both the recent tags and the counts', () => {
    const attempts = [
      makeAttempt({ createdAt: 10, shape: 'reading', verdict: 'wrong', errorTags: [t[1]] }),
      makeAttempt({ createdAt: 11, shape: 'translate', verdict: 'wrong', errorTags: [t[2]] }),
    ];
    expect(topErrorTags(attempts, 5, 100)).toEqual([t[2]]);
    const counts = errorTagCounts(attempts, 0);
    expect(counts[1].count).toBe(0);
    expect(counts[2].count).toBe(1);
  });
});
