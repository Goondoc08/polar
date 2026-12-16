import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { MapLine, NodeStatus, SkillMapSeed } from '../domain/types';
import type { NodeView } from '../domain/strength';
import { makeNode } from '../test/factories';

vi.mock('../seed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../seed')>();
  const tiny: SkillMapSeed = {
    version: 1,
    lines: [
      { id: 'la', name: 'Grammar line', type: 'grammar' },
      { id: 'lb', name: 'Food words', type: 'vocabulary' },
    ],
    nodes: [
      { id: 'a1', type: 'grammar', title: 'Alpha stop', cefr: 'A1', line: 'la', prereqIds: [], teachingNote: 'Alpha note.' },
      { id: 'a2', type: 'grammar', title: 'Beta stop', cefr: 'A1', line: 'la', prereqIds: ['a1'], teachingNote: 'Beta note.' },
      { id: 'b1', type: 'vocabulary', title: 'Bread and cheese', cefr: 'A2', line: 'lb', prereqIds: [], teachingNote: 'Food note.' },
    ],
  };
  return { ...actual, skillMapSeed: tiny };
});

import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { skillMapSeed } from '../seed';
import { MetroMap, layoutStations, layoutMap, sampleTrack, wrapText, MAP_WIDTH } from '../components/MetroMap';
import MapScreen from './MapScreen';

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
});

const LINES: MapLine[] = [
  { id: 'l1', name: 'Grammar line', type: 'grammar' },
  { id: 'l2', name: 'Words', type: 'vocabulary' },
];

function view(id: string, line: string, status: NodeStatus, strength: number, extra = {}): NodeView {
  return {
    node: makeNode({ id, line, title: `Title ${id}`, teachingNote: `Note for ${id}`, ...extra }),
    strength,
    evidenceMastered: strength >= 80,
    status,
    reviewedCards: strength > 0 ? 3 : 0,
  };
}

const VIEWS: NodeView[] = [
  view('s1', 'l1', 'mastered', 92),
  view('s2', 'l1', 'practicing', 46, { cefr: 'A2' }),
  view('s3', 'l1', 'available', 0, { cefr: 'A2' }),
  view('s4', 'l1', 'locked', 0, { cefr: 'B1' }),
  view('s5', 'l2', 'practicing', 10),
  view('orphan', 'missing-line', 'available', 0),
];

function renderMap() {
  return render(
    <MemoryRouter>
      <MetroMap lines={LINES} views={VIEWS} />
    </MemoryRouter>,
  );
}

describe('MetroMap', () => {
  it('draws one station per node, including nodes on unknown lines', () => {
    const { container } = renderMap();
    expect(container.querySelectorAll('.station')).toHaveLength(VIEWS.length);
    expect(container.querySelectorAll('svg.metro')).toHaveLength(1);
    // Two known lines plus the orphan's own line.
    expect(container.querySelectorAll('.metro-line')).toHaveLength(3);
  });

  it('labels each station with status and strength, and exposes them as data attributes', () => {
    renderMap();
    const s2 = screen.getByRole('button', { name: 'Title s2, A2, practicing, strength 46' });
    expect(s2).toHaveAttribute('data-strength', '46');
    expect(s2).toHaveAttribute('data-status', 'practicing');
    expect(s2).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('button', { name: 'Title s4, B1, locked, strength 0' })).toHaveAttribute('data-status', 'locked');
  });

  it('opens the sheet with the teaching note on tap and on Enter', async () => {
    const user = userEvent.setup();
    renderMap();
    await user.click(screen.getByRole('button', { name: /Title s2/ }));
    expect(await screen.findByText('Note for s2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Note for s2')).not.toBeInTheDocument();
    screen.getByRole('button', { name: /Title s5/ }).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Note for s5')).toBeInTheDocument();
  });

  it('numbers the lines in roundels and marks band changes', () => {
    const { container } = renderMap();
    const roundels = [...container.querySelectorAll('.roundel text')].map((t) => t.textContent);
    expect(roundels).toEqual(['1', '2', '3']);
    const bands = [...container.querySelectorAll('.metro-line')[0].querySelectorAll('.band text')].map((t) => t.textContent);
    expect(bands).toEqual(['A1', 'A2', 'B1']);
  });
});

describe('station fill', () => {
  it('has clip height proportional to strength (full for mastered, none for locked or available)', () => {
    renderMap();
    const clipHeight = (re: RegExp) => {
      const clip = screen.getByRole('button', { name: re }).querySelector('.station__fill-clip');
      return clip ? Number(clip.getAttribute('height')) : null;
    };
    expect(clipHeight(/Title s2/)).toBeCloseTo(26 * 0.46, 5);
    expect(clipHeight(/Title s5/)).toBeCloseTo(2.6, 5);
    expect(clipHeight(/Title s1/)).toBe(26);
    expect(clipHeight(/Title s3/)).toBeNull();
    expect(clipHeight(/Title s4/)).toBeNull();
  });
});

describe('layoutStations', () => {
  it.each([1, 2, 3, 4, 7, 14])('keeps %i stations inside the width with distinct positions', (n) => {
    const { positions } = layoutStations(n);
    expect(positions).toHaveLength(n);
    for (const p of positions) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(MAP_WIDTH);
    }
    expect(new Set(positions.map((p) => `${p.x},${p.y}`)).size).toBe(n);
  });

  it('runs rows left to right, then right to left, alternately', () => {
    const { positions } = layoutStations(14);
    const rows = new Map<number, number[]>();
    for (const p of positions) rows.set(p.row, [...(rows.get(p.row) ?? []), p.x]);
    expect(rows.size).toBe(5);
    for (const [row, xs] of rows) {
      const increasing = xs.every((x, i) => i === 0 || x > xs[i - 1]);
      const decreasing = xs.every((x, i) => i === 0 || x < xs[i - 1]);
      if (xs.length > 1) expect(row % 2 === 0 ? increasing : decreasing).toBe(true);
    }
    // A U-turn keeps the same x from one row to the next.
    expect(positions[3].x).toBe(positions[2].x);
    expect(positions[6].x).toBe(positions[5].x);
    // Rows stack downward.
    expect(positions[3].y).toBeGreaterThan(positions[2].y);
  });

  it('works for an empty line and other widths', () => {
    expect(layoutStations(0).positions).toEqual([]);
    for (const p of layoutStations(9, 280).positions) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(280);
    }
  });

  it('stacks lines without overlap', () => {
    const groups = [
      { id: 'a', name: 'One', views: VIEWS.slice(0, 4) },
      { id: 'b', name: 'A rather long line name that needs to wrap onto a second row', views: VIEWS.slice(4, 5) },
    ];
    const m = layoutMap(groups);
    expect(m.groups[1].top).toBeGreaterThanOrEqual(m.groups[0].trackTop + m.groups[0].layout.height);
    expect(m.height).toBeGreaterThan(m.groups[1].trackTop);
    expect(m.groups[1].nameLines.length).toBeLessThanOrEqual(2);
  });
});

describe('title boxes', () => {
  it('keeps every track segment out of every title box, and the titles inside the drawing', () => {
    const views = Array.from({ length: 14 }, (_, i) =>
      view(`t${i}`, 'l1', 'available', 0, { title: 'Imparfait versus passé composé' }),
    );
    const m = layoutMap([{ id: 'l1', name: 'Grammar line', views }]);
    const g = m.groups[0];
    const pad = 5; // half of the widest track stroke
    const pts = sampleTrack(g.layout, g.trackTop);
    expect(pts.length).toBeGreaterThan(100);
    expect(g.titleRects).toHaveLength(14);
    g.titleRects.forEach((r, i) => {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(m.width);
      const hit = pts.find(
        (p) => p.x > r.x - pad && p.x < r.x + r.w + pad && p.y > r.y - pad && p.y < r.y + r.h + pad,
      );
      expect(hit, `title ${i}`).toBeUndefined();
    });
  });

  it('tucks turn titles to the inside of the turn', () => {
    const { anchors } = layoutStations(14);
    expect(anchors[2]).toBe('end');
    expect(anchors[3]).toBe('end');
    expect(anchors[5]).toBe('start');
    expect(anchors[6]).toBe('start');
    expect(anchors[1]).toBe('middle');
    expect(anchors[13]).toBe('middle');
  });
});

describe('wrapText', () => {
  it('wraps by words within the line budget', () => {
    expect(wrapText('Passé composé with être', 15, 3)).toEqual(['Passé composé', 'with être']);
  });
  it('adds an ellipsis when it overflows', () => {
    const lines = wrapText('one two three four five six seven eight nine ten', 10, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith('…')).toBe(true);
    expect(lines.every((l) => l.length <= 10)).toBe(true);
  });
  it('cuts a single over-long word', () => {
    expect(wrapText('Anticonstitutionnellement', 10, 3)).toEqual(['Anticonst…']);
  });
});

describe('MapScreen', () => {
  it('shows the legend, summary and the Métro map, and can switch to the list', async () => {
    const user = userEvent.setup();
    await ensureSeeded(db, skillMapSeed, Date.now());
    const { container } = render(
      <MemoryRouter>
        <MapScreen />
      </MemoryRouter>,
    );
    await screen.findByText('0 of 3 stations mastered');
    expect(container.querySelectorAll('.station')).toHaveLength(3);
    const legend = screen.getByRole('list', { name: 'Station states' });
    for (const label of ['Locked', 'Available', 'Practicing', 'Mastered']) {
      expect(within(legend).getByText(label)).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'List view' }));
    expect(container.querySelector('svg.metro')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Alpha stop/ }));
    expect(await screen.findByText('Alpha note.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Map view' }));
    expect(container.querySelector('svg.metro')).not.toBeNull();
  });
});
