import bodySvg from '../assets/silhouette/body.svg?raw';

/**
 * The detective silhouette. Every layer is a raw SVG string drawn on the same 200x400 viewBox
 * and stacked over the body, so gear lines up. Colour comes from currentColor.
 */
export function Detective({ size = 120, layers = [] }: { size?: number; layers?: string[] }) {
  return (
    <div className="detective" style={{ width: size, height: size * 2 }} role="img" aria-label="Your detective">
      <div className="detective__layer" dangerouslySetInnerHTML={{ __html: bodySvg }} />
      {layers.map((svg, i) => (
        <div key={i} className="detective__layer" dangerouslySetInnerHTML={{ __html: svg }} />
      ))}
    </div>
  );
}
