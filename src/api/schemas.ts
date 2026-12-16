// Zod schemas for every structured model reply. Kept inside what Anthropic structured
// outputs support: all fields required, enums, arrays, strings, no min/max/regex. A text field the
// model must not leave blank uses `nonBlank` (a refine, which adds nothing to the JSON schema).

import { z } from 'zod';
import { ERROR_TAGS } from '../domain/types';

const nonBlank = z.string().refine((s) => s.trim().length > 0, 'must not be blank');

export const ErrorTagSchema = z.enum(ERROR_TAGS);
export const ShapeSchema = z.enum(['translate', 'situation', 'dictation', 'reading']);
export const VerdictSchema = z.enum(['correct', 'minor', 'wrong']);
export const CefrSchema = z.enum(['A1', 'A2', 'B1']);

export const GenerationSchema = z.object({
  exercises: z.array(
    z.object({
      shape: ShapeSchema,
      prompt: z.string(),
      reference: z.string(),
      /** Reading only; null for every other shape. */
      passage: z.string().nullable(),
    }),
  ),
});
export type GenerationReply = z.infer<typeof GenerationSchema>;

export const GradingSchema = z.object({
  verdict: VerdictSchema,
  corrected: z.string(),
  errorTags: z.array(ErrorTagSchema),
  explanation: z.string(),
});
export type GradingReply = z.infer<typeof GradingSchema>;

export const PlacementSchema = z.object({
  items: z.array(
    z.object({
      nodeId: z.string(),
      cefr: CefrSchema,
      shape: z.enum(['translate', 'situation']),
      prompt: z.string(),
      reference: z.string(),
    }),
  ),
});
export type PlacementReply = z.infer<typeof PlacementSchema>;

export const ConverseSchema = z.object({
  reply: nonBlank,
  gloss: z.string(),
});
export type ConverseSchemaReply = z.infer<typeof ConverseSchema>;

export const DebriefSchema = z.object({
  summary: nonBlank,
  errors: z.array(
    z.object({
      /** 1-based index of the learner turn. */
      turn: z.number(),
      original: z.string(),
      corrected: z.string(),
      errorTags: z.array(ErrorTagSchema),
      explanation: z.string(),
      severity: z.enum(['minor', 'wrong']),
    }),
  ),
});
export type DebriefReply = z.infer<typeof DebriefSchema>;
