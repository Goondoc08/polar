import { formatFrancs } from './format';

describe('formatFrancs', () => {
  it('pluralises', () => {
    expect(formatFrancs(0)).toBe('0 francs');
    expect(formatFrancs(1)).toBe('1 franc');
    expect(formatFrancs(2)).toBe('2 francs');
  });
});
