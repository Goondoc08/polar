import type { PlacementRequest } from '../types';

export function buildPlacementPrompt(req: PlacementRequest): { system: string; user: string } {
  const system = [
    "You write a placement test for an adult English speaker learning to produce French for travel and everyday life.",
    'Each item is a production item: shape "translate" (one natural English sentence, with one natural French reference) or "situation" (a short English situation prompt, with one natural French reference answer).',
    'Each item must come from a different node of its band and test that node. Use vocabulary at or below that band.',
    'Order items band by band from A1 upward, and easier to harder within a band.',
    'Return each item with its nodeId (copied exactly from the list) and its cefr band.',
    'Reply only with the structured result.',
  ].join('\n');

  const lines: string[] = [];
  lines.push(`Write ${req.itemsPerBand} items for each of these bands, in this order: ${req.bands.join(', ')}.`);
  lines.push('');
  lines.push('Nodes (id | title | band | type):');
  for (const n of req.nodes) lines.push(`${n.id} | ${n.title} | ${n.cefr} | ${n.type}`);

  return { system, user: lines.join('\n') };
}
