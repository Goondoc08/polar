import type { ExerciseShape } from './types';

/** The name of each exercise kind, wherever it is shown. */
export const SHAPE_LABEL: Record<ExerciseShape, string> = {
  translate: 'Translate',
  situation: 'Situation',
  dictation: 'Dictation',
  reading: 'Reading',
};

export function francWord(n: number): string {
  return Math.abs(n) === 1 ? 'franc' : 'francs';
}

/** "1 franc", "5 francs". */
export function formatFrancs(n: number): string {
  return `${n} ${francWord(n)}`;
}
