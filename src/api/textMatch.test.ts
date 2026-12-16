import { describe, expect, it } from 'vitest';
import { gradeDictation, levenshtein, normaliseAnswer, stripAccents } from './textMatch';

describe('textMatch', () => {
  it('normalises case, spacing, apostrophes and final punctuation', () => {
    expect(normaliseAnswer("  J’AI   faim !  ")).toBe("j'ai faim");
  });
  it('strips accents', () => {
    expect(stripAccents('où été Noël')).toBe('ou ete Noel');
  });
  it('computes edit distance', () => {
    expect(levenshtein('chat', 'chat')).toBe(0);
    expect(levenshtein('chat', 'chats')).toBe(1);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('', 'abc')).toBe(3);
  });
  it('grades dictation', () => {
    expect(gradeDictation('je suis fatigué ce soir', 'Je suis fatigué ce soir.').verdict).toBe('correct');
    const minor = gradeDictation('Je suis fatigue ce soir', 'Je suis fatigué ce soir.');
    expect(minor.verdict).toBe('minor');
    expect(minor.errorTags).toEqual(['spelling and accents']);
    const wrong = gradeDictation('Il fait beau', 'Je suis fatigué ce soir.');
    expect(wrong.verdict).toBe('wrong');
    expect(wrong.errorTags).toEqual(['spelling and accents']);
  });
});
