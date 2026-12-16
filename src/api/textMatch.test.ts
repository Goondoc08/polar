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
  it('grades the basic dictation cases', () => {
    expect(gradeDictation('je suis fatigué ce soir', 'Je suis fatigué ce soir.').verdict).toBe('correct');
    const minor = gradeDictation('Je suis fatigue ce soir', 'Je suis fatigué ce soir.');
    expect(minor.verdict).toBe('minor');
    expect(minor.errorTags).toEqual(['spelling and accents']);
    expect(minor.explanation).toBe('The word "fatigué" needs its accent.');
  });
});

describe('gradeDictation', () => {
  const cases: Array<[string, string, string, 'correct' | 'minor' | 'wrong']> = [
    ['missing accents, apostrophe and comma', 'je voudrais un cafe sil vous plait', "Je voudrais un café, s'il vous plaît.", 'minor'],
    ['missing accents and punctuation', "Ou est la gare s'il vous plait", "Où est la gare, s'il vous plaît ?", 'minor'],
    ['commas, hyphen and final mark', 'Bonjour madame comment allez vous', 'Bonjour, madame, comment allez-vous ?', 'correct'],
    ['oe ligature', 'Ma soeur habite a Lyon', 'Ma sœur habite à Lyon.', 'minor'],
    ['oe ligature typed', 'Ma sœur habite à Lyon', 'Ma soeur habite à Lyon.', 'correct'],
    ['NFD text', 'Je suis fatigué ce soir', 'Je suis fatigué ce soir.', 'correct'],
    ['guillemets, colon, semicolon', '« Bonjour : à demain ; merci »', 'Bonjour, à demain, merci.', 'correct'],
    ['curly apostrophe', 'Où est la gare, s’il vous plaît', "Où est la gare, s'il vous plaît ?", 'correct'],
    ['one letter off', 'Il a fait', 'Il a faim.', 'minor'],
    ['a missing word', 'Bonjour madame allez vous', 'Bonjour, madame, comment allez-vous ?', 'wrong'],
    ['unrelated', 'Il fait beau', 'Je suis fatigué ce soir.', 'wrong'],
  ];
  for (const [name, answer, reference, verdict] of cases) {
    it(`${name}: ${verdict}`, () => {
      const g = gradeDictation(answer, reference);
      expect(g.verdict).toBe(verdict);
      expect(g.corrected).toBe(reference);
      if (verdict === 'wrong') expect(g.errorTags).toEqual([]);
      if (verdict === 'correct') expect(g.errorTags).toEqual([]);
      if (verdict === 'minor') expect(g.errorTags).toEqual(['spelling and accents']);
    });
  }

  it('explains the first differing word in one sentence', () => {
    expect(gradeDictation('Il a fait', 'Il a faim.').explanation).toBe('You wrote "fait" where the sentence has "faim".');
    expect(gradeDictation('je voudrais un cafe sil vous plait', "Je voudrais un café, s'il vous plaît.").explanation).toBe(
      'The word "café" needs its accent.',
    );
    expect(gradeDictation('Je voudrais sil vous plait', "Je voudrais s'il vous plaît.").explanation).toBe(
      `The word "s'il" needs its apostrophe.`,
    );
    expect(gradeDictation('Bonjour madame allez vous', 'Bonjour, madame, comment allez-vous ?').explanation).toBe(
      'You left out "comment".',
    );
    expect(gradeDictation('Il fait beau', 'Je suis fatigué ce soir.').explanation).toBe(
      'You wrote "il" where the sentence has "je".',
    );
  });
});
