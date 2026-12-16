export function francWord(n: number): string {
  return Math.abs(n) === 1 ? 'franc' : 'francs';
}

/** "1 franc", "5 francs". */
export function formatFrancs(n: number): string {
  return `${n} ${francWord(n)}`;
}
