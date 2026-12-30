import { describe, expect, it } from 'vitest';
import { gradeDictation, levenshtein, numberInWords, normaliseAnswer, stripAccents } from './textMatch';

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
    // Numbers and times are heard, not seen: digits are as good as words.
    ['a time in digits', 'Le musée ferme à 18h30', 'Le musée ferme à dix-huit heures trente.', 'correct'],
    ['a time with a colon', 'Le musée ferme à 9:00', 'Le musée ferme à neuf heures.', 'correct'],
    ['one hour', 'Le train part à 1h', 'Le train part à une heure.', 'correct'],
    ['a number and the euro sign', 'Ça coûte 80 €', 'Ça coûte quatre-vingts euros.', 'correct'],
    ['one, feminine', 'Je voudrais 1 baguette', 'Je voudrais une baguette.', 'correct'],
    ['a digit before a word in hô', 'Il y a 2 hôtels', 'Il y a deux hôtels.', 'correct'],
    ['a digit in the sentence itself', 'Il y a deux hôtels', 'Il y a 2 hôtels.', 'correct'],
    ['a thousand with its space', 'Ça coûte 1 000 euros', 'Ça coûte mille euros.', 'correct'],
    ['a price with cents', 'Ça fait 2,50 €', 'Ça fait deux euros cinquante.', 'correct'],
    ['the first of the month', 'Le 1er mai', 'Le premier mai.', 'correct'],
    ['une and un together', 'à 1 heure avec 1 ami', 'À une heure avec un ami.', 'correct'],
    ['a silent agreement', 'Je suis née ici', 'Je suis né ici.', 'minor'],
    ['a silent plural', 'Ils mange ici', 'Ils mangent ici.', 'minor'],
    ['les for le is heard', 'Je vois les chat', 'Je vois le chat.', 'wrong'],
    ['the wrong number', 'Il est 6 heures', 'Il est dix heures.', 'wrong'],
    // Both spellings are correct French.
    ['1990 spelling', "Il connait l'ile, s'il vous plait", "Il connaît l'île, s'il vous plaît.", 'correct'],
    ['clef and clé', 'Où est la clef', 'Où est la clé ?', 'correct'],
    ['weekend', 'Bon weekend', 'Bon week-end !', 'correct'],
    ['a circumflex that matters', 'Je suis sur', 'Je suis sûr.', 'minor'],
    // A short word that changes is another word, not a slip.
    ['six for dix', 'Il est six heures', 'Il est dix heures.', 'wrong'],
    ['la for le', 'Je prends la livre', 'Je prends le livre.', 'wrong'],
    ['a dropped short word', 'Je viens la gare', 'Je viens de la gare.', 'wrong'],
    ['a space missing', "aujourd hui il fait beau", "Aujourd'hui, il fait beau.", 'minor'],
    ['two letters off in one long word', 'Je prends mes medicamants', 'Je prends mes médicaments.', 'minor'],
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

  it('explains an accent that should not be there', () => {
    expect(gradeDictation('Il à faim', 'Il a faim.').explanation).toBe('The word "a" has no accent here.');
    expect(gradeDictation('Le pére', 'Le père.').explanation).toBe('The accent is different: it is "père".');
  });

  it('names the missing word, not an accent that came before it', () => {
    expect(gradeDictation('Un cafe et croissant', 'Un café et un croissant.').explanation).toBe('You left out "un".');
  });
});

it('writes numbers in words', () => {
  const says = [0, 17, 21, 70, 71, 80, 81, 91, 100, 101, 200, 201, 1000, 1999, 2026, 80000].map(numberInWords);
  expect(says).toEqual([
    'zéro', 'dix sept', 'vingt et un', 'soixante dix', 'soixante et onze', 'quatre vingts', 'quatre vingt un',
    'quatre vingt onze', 'cent', 'cent un', 'deux cents', 'deux cent un', 'mille', 'mille neuf cent quatre vingt dix neuf',
    'deux mille vingt six', 'quatre vingt mille',
  ]);
});
