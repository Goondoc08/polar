import type { ItemCatalogSeed, SkillMapSeed } from '../domain/types';
import { CEFR_ORDER, GEAR_SLOTS, TRAIT_IDS } from '../domain/types';
import skillMapJson from './skill-map.json';
import itemsJson from './items.json';

export const skillMapSeed = skillMapJson as unknown as SkillMapSeed;
export const itemCatalog = itemsJson as unknown as ItemCatalogSeed;

const NODE_TYPES = ['grammar', 'vocabulary', 'situation'];
const RARITIES = ['common', 'uncommon', 'rare', 'legendary'];

function blank(s: unknown): boolean {
  return typeof s !== 'string' || s.trim() === '';
}

export function validateSkillMap(seed: SkillMapSeed): string[] {
  const problems: string[] = [];
  const lineById = new Map<string, SkillMapSeed['lines'][number]>();
  for (const line of seed.lines) {
    if (lineById.has(line.id)) problems.push(`Duplicate line id "${line.id}"`);
    lineById.set(line.id, line);
    if (!NODE_TYPES.includes(line.type)) problems.push(`Line "${line.id}" has unknown type "${line.type}"`);
  }

  const ids = new Set<string>();
  for (const node of seed.nodes) {
    if (ids.has(node.id)) problems.push(`Duplicate node id "${node.id}"`);
    ids.add(node.id);
  }

  for (const node of seed.nodes) {
    const who = `Node "${node.id}"`;
    if (blank(node.title)) problems.push(`${who} has an empty title`);
    if (blank(node.teachingNote)) problems.push(`${who} has an empty teaching note`);
    if (!CEFR_ORDER.includes(node.cefr)) problems.push(`${who} has invalid CEFR level "${node.cefr}"`);
    if (node.type === 'situation' && blank(node.canDo)) problems.push(`${who} is a situation without a canDo`);
    const line = lineById.get(node.line);
    if (!line) problems.push(`${who} is on unknown line "${node.line}"`);
    else if (line.type !== node.type) {
      problems.push(`${who} is type "${node.type}" but its line "${line.id}" is type "${line.type}"`);
    }
    for (const p of node.prereqIds) {
      if (!ids.has(p)) problems.push(`${who} has unknown prerequisite "${p}"`);
      if (p === node.id) problems.push(`${who} lists itself as a prerequisite`);
    }
  }

  // Cycle detection (iterative colouring DFS), only over known ids.
  const byId = new Map(seed.nodes.map((n) => [n.id, n]));
  const state = new Map<string, 1 | 2>(); // 1 = in progress, 2 = done
  const reported = new Set<string>();
  for (const start of seed.nodes) {
    if (state.get(start.id)) continue;
    const stack: Array<{ id: string; i: number }> = [{ id: start.id, i: 0 }];
    state.set(start.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const prereqs = byId.get(top.id)?.prereqIds ?? [];
      if (top.i >= prereqs.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const next = prereqs[top.i++];
      if (!byId.has(next)) continue;
      const s = state.get(next);
      if (s === 1) {
        if (!reported.has(next)) {
          reported.add(next);
          problems.push(`Prerequisite cycle involving "${next}"`);
        }
      } else if (!s) {
        state.set(next, 1);
        stack.push({ id: next, i: 0 });
      }
    }
  }
  return problems;
}

export function validateCatalog(seed: ItemCatalogSeed): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const item of seed.items) {
    const who = `Item "${item.id}"`;
    if (ids.has(item.id)) problems.push(`Duplicate item id "${item.id}"`);
    ids.add(item.id);
    if (!GEAR_SLOTS.includes(item.slot)) problems.push(`${who} has invalid slot "${item.slot}"`);
    if (!RARITIES.includes(item.rarity)) problems.push(`${who} has invalid rarity "${item.rarity}"`);
    if (!Number.isInteger(item.rankRequired) || item.rankRequired < 1 || item.rankRequired > 20) {
      problems.push(`${who} has rankRequired ${item.rankRequired} outside 1..20`);
    }
    if (!(typeof item.price === 'number' && item.price > 0)) problems.push(`${who} has price ${item.price}, must be above 0`);
    if (blank(item.svg)) problems.push(`${who} is missing an svg name`);
    const perk = item.perk as { kind?: string; trait?: string } | undefined;
    const kind = perk?.kind;
    if (kind !== 'trait' && kind !== 'streakWard' && kind !== 'cleanSweep' && kind !== 'lucky') {
      problems.push(`${who} has unknown perk kind "${String(kind)}"`);
    } else if (kind === 'trait' && !TRAIT_IDS.includes(perk?.trait as never)) {
      problems.push(`${who} has unknown trait "${String(perk?.trait)}"`);
    }
    if (item.slot === 'curio' && item.rarity !== 'rare' && item.rarity !== 'legendary') {
      problems.push(`${who} is a curio but is not rare or legendary`);
    }
  }
  return problems;
}
