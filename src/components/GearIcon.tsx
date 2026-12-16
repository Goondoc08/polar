import { useLayoutEffect, useRef, useState } from 'react';
import { gearSvg } from '../assets/gearArt';
import type { CatalogItem, GearSlot, Rarity } from '../domain/types';

/** Where each slot's gear sits on the shared 200x400 canvas. Used until (or unless) the art can be measured. */
const CROP: Record<GearSlot, string> = {
  hat: '52 0 96 66',
  coat: '40 80 120 256',
  weapon: '134 136 66 208',
  tool: '0 156 70 158',
  curio: '80 114 40 52',
};

export const RARITY_LABEL: Record<Rarity, string> = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  legendary: 'Legendary',
};

export const SLOT_LABEL: Record<GearSlot, string> = {
  hat: 'Hat',
  coat: 'Coat',
  weapon: 'Weapon',
  tool: 'Tool',
  curio: 'Curio',
};

// Frames are drawn on a 100 x 100 square. Rarity is carried by the frame, not by colour.
const SINGLE = 'M2 2 H98 V98 H2 Z';
const INNER = 'M7 7 H93 V93 H7 Z';
const STEPPED = 'M14 2 H86 V8 H92 V14 H98 V86 H92 V92 H86 V98 H14 V92 H8 V86 H2 V14 H8 V8 H14 Z';
const STEPPED_INNER = 'M19 7 H81 V11 H89 V19 H93 V81 H89 V89 H81 V93 H19 V89 H11 V81 H7 V19 H11 V11 H19 Z';
const DIAMONDS = [
  [5, 5],
  [95, 5],
  [5, 95],
  [95, 95],
];

/**
 * The crop for each art file, by file name, once known. A file's root `<svg>` may carry
 * `data-icon-viewbox="x y w h"` (in the 200x400 canvas) to choose its own crop; that wins over
 * measuring, so hand-redrawn art can set exactly the framing it wants.
 */
const iconBoxCache = new Map<string, string>();

const PAD = 0.08;

function parseBox(text: string): [number, number, number, number] | null {
  const n = text.trim().split(/[\s,]+/).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return null;
  return [n[0], n[1], n[2], n[3]];
}

/** The art's own bounding box, padded; null where it cannot be measured (jsdom, hidden, empty). */
function iconBox(file: string, svg: string, art: SVGGraphicsElement | null): string | null {
  const cached = iconBoxCache.get(file);
  if (cached) return cached;
  let box: string | null = null;
  const attr = /<svg\b[^>]*\sdata-icon-viewbox\s*=\s*["']([^"']+)["']/i.exec(svg);
  const declared = attr ? parseBox(attr[1]) : null;
  if (declared) box = declared.join(' ');
  else if (art && typeof art.getBBox === 'function') {
    try {
      const b = art.getBBox();
      if (Number.isFinite(b.width) && Number.isFinite(b.height) && b.width > 0 && b.height > 0) {
        const pad = Math.max(PAD * Math.max(b.width, b.height), 2);
        box = [b.x - pad, b.y - pad, b.width + 2 * pad, b.height + 2 * pad].map((v) => Math.round(v * 100) / 100).join(' ');
      }
    } catch {
      box = null; // getBBox throws on an element that is not rendered
    }
  }
  if (box) iconBoxCache.set(file, box);
  return box;
}

function inner(svg: string): string {
  const m = /<svg[^>]*>([\s\S]*)<\/svg>/i.exec(svg);
  return m ? m[1] : svg;
}

function Frame({ rarity }: { rarity: Rarity }) {
  const stepped = rarity === 'rare' || rarity === 'legendary';
  const double = rarity !== 'common';
  return (
    <g fill="none" stroke="var(--cream)" strokeWidth="2" vectorEffect="non-scaling-stroke">
      <path d={stepped ? STEPPED : SINGLE} />
      {double ? <path d={stepped ? STEPPED_INNER : INNER} strokeWidth="1.2" /> : null}
      {rarity === 'legendary'
        ? DIAMONDS.map(([x, y]) => (
            <path
              key={`${x}-${y}`}
              d={`M${x} ${y - 3.5} L${x + 3.5} ${y} L${x} ${y + 3.5} L${x - 3.5} ${y} Z`}
              fill="var(--absinthe)"
              stroke="none"
            />
          ))
        : null}
    </g>
  );
}

/**
 * One item's art cropped to its own bounding box, inside a square frame whose lines show its rarity.
 * The frame alone is not accessible, so lists also print the rarity as text.
 */
export function GearIcon({ item, size = 56 }: { item: CatalogItem; size?: number }) {
  const art = gearSvg(item.svg);
  const artRef = useRef<SVGGElement>(null);
  const [box, setBox] = useState<string>(() => iconBoxCache.get(item.svg) ?? CROP[item.slot]);
  useLayoutEffect(() => {
    setBox((art ? iconBox(item.svg, art, artRef.current) : null) ?? CROP[item.slot]);
  }, [item.svg, item.slot, art]);
  return (
    <svg
      className="gear-icon"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label={`${item.name}, ${RARITY_LABEL[item.rarity].toLowerCase()} ${SLOT_LABEL[item.slot].toLowerCase()}`}
      data-rarity={item.rarity}
    >
      <Frame rarity={item.rarity} />
      {art ? (
        <svg
          x="16"
          y="16"
          width="68"
          height="68"
          viewBox={box}
          preserveAspectRatio="xMidYMid meet"
          color="var(--cream)"
          style={{ ['--sil-bg' as string]: 'var(--ink-2)' }}
        >
          <g ref={artRef} dangerouslySetInnerHTML={{ __html: inner(art) }} />
        </svg>
      ) : null}
    </svg>
  );
}
