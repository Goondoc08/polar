import bodySvg from '../assets/silhouette/body.svg?raw';
import { gearSvg } from '../assets/gearArt';
import type { CatalogItem, GearSlot } from '../domain/types';

/** Stack order, bottom to top. */
const ORDER: GearSlot[] = ['coat', 'hat', 'weapon', 'tool', 'curio'];

/**
 * The detective silhouette. Every layer is raw SVG drawn on the same 200x400 canvas and stacked
 * over the body, so gear lines up. Body and gear share one colour (currentColor); cut-out detail
 * uses --sil-bg, which is set to the surface the figure sits on.
 */
export function Detective({
  size = 120,
  equipped,
  bg = 'var(--ink)',
}: {
  size?: number;
  equipped?: Partial<Record<GearSlot, CatalogItem | null>>;
  /** The colour of whatever the figure stands on. */
  bg?: string;
}) {
  const layers = ORDER.map((slot) => {
    const item = equipped?.[slot];
    const svg = item ? gearSvg(item.svg) : null;
    return svg ? { slot, svg } : null;
  }).filter((l): l is { slot: GearSlot; svg: string } => l !== null);

  return (
    <div
      className="detective"
      style={{ width: size, height: size * 2, ['--sil-bg' as string]: bg }}
      role="img"
      aria-label="Your detective"
    >
      <div className="detective__layer" data-layer="body" dangerouslySetInnerHTML={{ __html: bodySvg }} />
      {layers.map((l) => (
        <div
          key={l.slot}
          className="detective__layer"
          data-layer={l.slot}
          dangerouslySetInnerHTML={{ __html: l.svg }}
        />
      ))}
    </div>
  );
}
