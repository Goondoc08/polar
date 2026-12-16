// Every gear drawing in src/assets/gear/ is picked up here by file name, so a file can be
// redrawn or added without touching any code.
const files = import.meta.glob('../assets/gear/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const byName = new Map<string, string>();
for (const [path, svg] of Object.entries(files)) {
  byName.set(path.slice(path.lastIndexOf('/') + 1), svg);
}

/** Raw SVG markup for a catalog `svg` file name, or null if the file does not exist. */
export function gearSvg(fileName: string): string | null {
  return byName.get(fileName) ?? null;
}
