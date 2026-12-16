import { memo, useCallback, useId, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { NodeView } from '../domain/strength';
import type { Cefr, MapLine, NodeStatus } from '../domain/types';
import { NodeSheet } from './NodeSheet';
import { STATUS_LABEL } from './NodeStatusGlyph';
import './../styles/map.css';

/* ---------- Grouping ---------- */

export interface LineGroup {
  id: string;
  name: string;
  views: NodeView[];
}

/** Views grouped by line, in line order. A node whose line is missing from `lines` still shows, under its line id. */
export function groupViewsByLine(lines: MapLine[], views: NodeView[]): LineGroup[] {
  const byLine = new Map<string, NodeView[]>();
  for (const v of views) {
    const list = byLine.get(v.node.line);
    if (list) list.push(v);
    else byLine.set(v.node.line, [v]);
  }
  const groups: LineGroup[] = [];
  for (const line of lines) {
    const list = byLine.get(line.id);
    if (list) {
      groups.push({ id: line.id, name: line.name, views: list });
      byLine.delete(line.id);
    }
  }
  for (const [id, list] of byLine) groups.push({ id, name: id, views: list });
  return groups;
}

/* ---------- Layout (pure) ---------- */

/** Drawing width in px; the page is 360 wide minus 16 padding each side. The SVG scales with its container. */
export const MAP_WIDTH = 328;
export const COLUMNS = 3;
export const ROW_PITCH = 112;
const STATION_Y = 34;
const SIDE_MARGIN = 54;
const BULGE = 26;
const STATION_R = 13;
const HIT_R = 24;

export interface StationPos {
  x: number;
  y: number;
  row: number;
  col: number;
}

export type TitleAnchor = 'start' | 'middle' | 'end';

export interface StationsLayout {
  positions: StationPos[];
  /**
   * Where each station's title sits. At the two stations of a U-turn it is tucked to the inside of
   * the turn ('end' on a right-hand turn, 'start' on a left-hand one) so the track never crosses it.
   */
  anchors: TitleAnchor[];
  rows: number;
  /** Height of the track block, from the top of the first row to the bottom of the last. */
  height: number;
  /** Horizontal bulge of each U-turn. */
  bulge: number;
}

/**
 * Serpentine layout for one line: rows of `cols` stations, left to right on even rows and
 * right to left on odd rows. y is relative to the top of the track block.
 */
export function layoutStations(count: number, width = MAP_WIDTH, cols = COLUMNS): StationsLayout {
  const margin = Math.min(SIDE_MARGIN, width / 2 - 1);
  const pitch = cols > 1 ? (width - 2 * margin) / (cols - 1) : 0;
  const xOf = (col: number) => (cols > 1 ? margin + col * pitch : width / 2);
  const positions: StationPos[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const visual = row % 2 === 0 ? col : cols - 1 - col;
    positions.push({ x: xOf(visual), y: row * ROW_PITCH + STATION_Y, row, col: visual });
  }
  const rows = Math.ceil(count / cols);
  const anchors = positions.map((p, i): TitleAnchor => {
    if (cols < 2) return 'middle';
    const rightHand = (r: number) => r % 2 === 0; // the turn after row r
    if (i % cols === cols - 1 && i + 1 < count) return rightHand(p.row) ? 'end' : 'start';
    if (i % cols === 0 && p.row > 0) return rightHand(p.row - 1) ? 'end' : 'start';
    return 'middle';
  });
  return { positions, anchors, rows, height: rows * ROW_PITCH, bulge: Math.min(BULGE, margin - 2) };
}

/** Points along the track, every `step` px, following the same geometry as `trackPath`. */
export function sampleTrack(layout: StationsLayout, offsetY = 0, step = 2): Array<{ x: number; y: number }> {
  const { positions, bulge } = layout;
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 1; i < positions.length; i++) {
    const a = positions[i - 1];
    const b = positions[i];
    if (a.row === b.row) {
      const n = Math.max(1, Math.ceil(Math.abs(b.x - a.x) / step));
      for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + offsetY });
    } else {
      const dir = a.row % 2 === 0 ? 1 : -1;
      const ry = ROW_PITCH / 2;
      const n = Math.ceil((Math.PI * ry) / step);
      for (let k = 0; k <= n; k++) {
        const t = (Math.PI * k) / n;
        out.push({ x: a.x + dir * bulge * Math.sin(t), y: a.y + offsetY + ry - ry * Math.cos(t) });
      }
    }
  }
  return out;
}

/** Track path through the stations, with a rounded U-turn at the end of each full row. */
export function trackPath(layout: StationsLayout, offsetY = 0): string {
  const { positions, bulge } = layout;
  if (positions.length < 2) return '';
  const pt = (p: StationPos) => `${round(p.x)} ${round(p.y + offsetY)}`;
  let d = `M ${pt(positions[0])}`;
  for (let i = 1; i < positions.length; i++) {
    const prev = positions[i - 1];
    const cur = positions[i];
    if (cur.row === prev.row) d += ` L ${pt(cur)}`;
    else {
      // Rows end on the side the next row starts from; sweep clockwise on the right, anticlockwise on the left.
      const sweep = prev.row % 2 === 0 ? 1 : 0;
      d += ` A ${bulge} ${ROW_PITCH / 2} 0 0 ${sweep} ${pt(cur)}`;
    }
  }
  return d;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Greedy word wrap on an estimated character budget, at most `maxLines` lines, ellipsis on overflow. */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxChars) cur = next;
    else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  let overflow = lines.length > maxLines;
  const kept = lines.slice(0, maxLines).map((l) => {
    if (l.length <= maxChars) return l;
    overflow = true;
    return `${l.slice(0, maxChars - 1)}…`;
  });
  if (overflow && kept.length) {
    const last = kept[kept.length - 1];
    if (!last.endsWith('…')) {
      kept[kept.length - 1] = last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
    }
  }
  return kept;
}

const TITLE_CHARS = 15;
/** Turn stations have only the gap to their neighbour's title to spend, so their titles wrap tighter. */
const TURN_TITLE_CHARS = 9;
/** Gap between a turn station's centre and its inside-anchored title. */
const TURN_INSET = 6;
/** Estimated glyph width of the 12px title font, for the title rectangles. */
const TITLE_CHAR_W = 6.5;
const TITLE_LINE_H = 14;
const TITLE_DY = 30;
const TITLE_LINES = 3;
const NAME_CHARS = 26;
const NAME_LINES = 2;
const GROUP_GAP = 20;

export interface PlacedGroup {
  id: string;
  name: string;
  /** 1-based line number shown in the roundel. */
  number: number;
  styleIndex: number;
  views: NodeView[];
  nameLines: string[];
  mastered: number;
  /** Top of this line's block in the whole drawing. */
  top: number;
  /** Top of the track block (below the header). */
  trackTop: number;
  layout: StationsLayout;
  /** Band label to show above each station, or null where the band has not changed. */
  bands: Array<Cefr | null>;
  /** Wrapped title lines per station. */
  titles: string[][];
  /** Estimated title boxes in drawing coordinates, one per station. */
  titleRects: TitleRect[];
}

export interface TitleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** x of a station's title text for its anchor. */
export const titleX = (cx: number, anchor: TitleAnchor): number =>
  anchor === 'end' ? cx - TURN_INSET : anchor === 'start' ? cx + TURN_INSET : cx;

export interface MapLayout {
  width: number;
  height: number;
  groups: PlacedGroup[];
}

const HEADER_TOP = 6;
const NAME_LINE_H = 18;

export function layoutMap(groups: LineGroup[], width = MAP_WIDTH): MapLayout {
  let y = 0;
  const placed: PlacedGroup[] = groups.map((g, i) => {
    const nameLines = wrapText(g.name, NAME_CHARS, NAME_LINES);
    const headerH = HEADER_TOP + 20 + (nameLines.length - 1) * NAME_LINE_H + 22;
    const layout = layoutStations(g.views.length, width);
    const top = y + (i === 0 ? 0 : GROUP_GAP);
    const trackTop = top + headerH + 6;
    y = trackTop + layout.height;
    let prevBand: Cefr | null = null;
    const bands = g.views.map((v) => {
      const band = v.node.cefr;
      const show = band !== prevBand ? band : null;
      prevBand = band;
      return show;
    });
    const titles = g.views.map((v, k) =>
      wrapText(v.node.title, layout.anchors[k] === 'middle' ? TITLE_CHARS : TURN_TITLE_CHARS, TITLE_LINES),
    );
    const titleRects = titles.map((lines, k): TitleRect => {
      const w = Math.max(0, ...lines.map((l) => l.length)) * TITLE_CHAR_W;
      const tx = titleX(layout.positions[k].x, layout.anchors[k]);
      const x = layout.anchors[k] === 'end' ? tx - w : layout.anchors[k] === 'start' ? tx : tx - w / 2;
      const top = trackTop + layout.positions[k].y + TITLE_DY - 11;
      return { x, y: top, w, h: 11 + (lines.length - 1) * TITLE_LINE_H + 4 };
    });
    return {
      id: g.id,
      name: g.name,
      number: i + 1,
      styleIndex: i % TRACK_STYLES.length,
      views: g.views,
      nameLines,
      mastered: g.views.filter((v) => v.status === 'mastered').length,
      top,
      trackTop,
      layout,
      bands,
      titles,
      titleRects,
    };
  });
  return { width, height: y + 8, groups: placed };
}

/** Lines are told apart by pattern, not colour. */
const TRACK_STYLES = [
  { id: 'solid', width: 6, dash: undefined, inner: false },
  { id: 'double', width: 10, dash: undefined, inner: true },
  { id: 'dash', width: 4, dash: '16 9', inner: false },
  { id: 'dotdash', width: 4, dash: '3 7 14 7', inner: false },
] as const;

/* ---------- Station drawing ---------- */

const fillHeight = (status: NodeStatus, strength: number): number =>
  status === 'mastered' ? STATION_R * 2 : (STATION_R * 2 * Math.min(100, Math.max(0, strength))) / 100;

/** The marks for one station state, centred on (cx, cy). Shared by the map and the legend. */
export function StationShape({
  status,
  strength,
  cx,
  cy,
  clipId,
}: {
  status: NodeStatus;
  strength: number;
  cx: number;
  cy: number;
  clipId: string;
}) {
  if (status === 'locked') {
    return (
      <>
        <circle className="station__ring station__ring--locked" cx={cx} cy={cy} r={8} strokeDasharray="3 3" />
        <rect className="station__lockbar" x={cx - 4} y={cy - 1} width={8} height={2} />
      </>
    );
  }
  const h = fillHeight(status, strength);
  return (
    <>
      <circle className="station__bg" cx={cx} cy={cy} r={STATION_R} />
      {status === 'practicing' || status === 'mastered' ? (
        <>
          <clipPath id={clipId}>
            <rect
              className="station__fill-clip"
              x={cx - STATION_R}
              y={cy + STATION_R - h}
              width={STATION_R * 2}
              height={h}
            />
          </clipPath>
          <circle className="station__fill" cx={cx} cy={cy} r={STATION_R} clipPath={`url(#${clipId})`} />
        </>
      ) : null}
      <circle className="station__ring" cx={cx} cy={cy} r={STATION_R} />
      {status === 'mastered' ? <circle className="station__ring station__ring--outer" cx={cx} cy={cy} r={STATION_R + 4} /> : null}
    </>
  );
}

interface StationProps {
  view: NodeView;
  pos: StationPos;
  y: number;
  clipId: string;
  band: Cefr | null;
  title: string[];
  anchor: TitleAnchor;
  onOpen: (id: string) => void;
}

const Station = memo(function Station({ view, pos, y, clipId, band, title, anchor, onOpen }: StationProps) {
  const { node, status, strength } = view;
  const label = `${node.title}, ${node.cefr}, ${STATUS_LABEL[status].toLowerCase()}, strength ${strength}`;
  const cx = pos.x;
  const cy = y;
  const activate = () => onOpen(node.id);
  const onKeyDown = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate();
    }
  };
  return (
    <g
      className={`station station--${status}`}
      role="button"
      tabIndex={0}
      aria-label={label}
      data-node-id={node.id}
      data-strength={strength}
      data-status={status}
      onClick={activate}
      onKeyDown={onKeyDown}
    >
      <circle className="station__hit" cx={cx} cy={cy} r={HIT_R} />
      <circle className="station__focus" cx={cx} cy={cy} r={HIT_R - 2} />
      {band ? (
        <g className="band" aria-hidden="true">
          <rect x={cx - 14} y={cy - 31} width={28} height={14} />
          <text x={cx} y={cy - 20.5}>
            {band}
          </text>
        </g>
      ) : null}
      <StationShape status={status} strength={strength} cx={cx} cy={cy} clipId={clipId} />
      <text className="station__title" x={titleX(cx, anchor)} y={cy + TITLE_DY} textAnchor={anchor} aria-hidden="true">
        {title.map((line, i) => (
          <tspan key={i} x={titleX(cx, anchor)} dy={i === 0 ? 0 : TITLE_LINE_H}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
});

/* ---------- The map ---------- */

export function MetroMap({
  lines,
  views,
  width = MAP_WIDTH,
}: {
  lines: MapLine[];
  views: NodeView[];
  width?: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [openId, setOpenId] = useState<string | null>(null);
  const onOpen = useCallback((id: string) => setOpenId(id), []);
  const onClose = useCallback(() => setOpenId(null), []);

  const layout = useMemo(() => layoutMap(groupViewsByLine(lines, views), width), [lines, views, width]);
  const open = openId ? views.find((v) => v.node.id === openId) : undefined;

  return (
    <>
      <svg
        className="metro"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="group"
        aria-label={`Skill map, ${layout.groups.length} lines`}
        preserveAspectRatio="xMidYMin meet"
      >
        {layout.groups.map((g) => {
          const style = TRACK_STYLES[g.styleIndex];
          const d = trackPath(g.layout, g.trackTop);
          const countY = g.top + HEADER_TOP + 20 + (g.nameLines.length - 1) * NAME_LINE_H + 18;
          return (
            <g key={g.id} className="metro-line" data-line-id={g.id}>
              {g.number > 1 ? (
                <line className="metro-sep" x1={0} x2={layout.width} y1={g.top - GROUP_GAP / 2} y2={g.top - GROUP_GAP / 2} />
              ) : null}
              <g role="heading" aria-level={2} aria-label={`Line ${g.number}, ${g.name}`}>
                <g className="roundel">
                  <circle cx={20} cy={g.top + HEADER_TOP + 16} r={16} />
                  <text x={20} y={g.top + HEADER_TOP + 16}>
                    {g.number}
                  </text>
                </g>
                <text className="line-name" x={48}>
                  {g.nameLines.map((line, i) => (
                    <tspan key={i} x={48} y={g.top + HEADER_TOP + 20 + i * NAME_LINE_H}>
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
              <text className="line-count" x={48} y={countY}>
                {g.mastered} of {g.views.length} mastered
              </text>
              {d ? (
                <>
                  <path
                    className="track"
                    d={d}
                    strokeWidth={style.width}
                    strokeDasharray={style.dash}
                    data-track-style={style.id}
                  />
                  {style.inner ? <path className="track track--inner" d={d} strokeWidth={4} /> : null}
                </>
              ) : null}
              {g.views.map((v, i) => (
                <Station
                  key={v.node.id}
                  view={v}
                  pos={g.layout.positions[i]}
                  y={g.layout.positions[i].y + g.trackTop}
                  clipId={`${uid}-${g.number}-${i}`}
                  band={g.bands[i]}
                  title={g.titles[i]}
                  anchor={g.layout.anchors[i]}
                  onOpen={onOpen}
                />
              ))}
            </g>
          );
        })}
      </svg>
      {open ? <NodeSheet view={open} onClose={onClose} /> : null}
    </>
  );
}
