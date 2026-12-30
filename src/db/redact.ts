// Takes secrets out of anything that leaves the device: exports, review files and backups.

/** Field names that hold a secret. The field is dropped whole, wherever it sits. */
const SECRET_FIELD = /^(api[-_]?key|.*(secret|password|passwd|token|credential|bearer|private[-_]?key)s?)$/i;

export const REDACTED = '[removed: looked like a key]';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Model names in Settings are long, with digits, and are not secret. */
const MODEL_NAME = /^claude(-[a-z]+)*(-\d{1,8})*(-[a-z]+)*(-\d{1,8})*$/;

/** Well-known key shapes, removed at any length: a cut-off key is still worth hiding. */
const KNOWN_KEYS = [
  /\bsk-[\w-]+/gi,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[abeoprs])[-_][\w-]+/g,
  /\bAIza[\w-]{10,}/g,
  /\bAKIA[A-Z0-9]{8,}/g,
  /\beyJ[\w-]+(?:\.[\w-]+)+/g,
  /\bBearer\s+[\w.~+/=-]{8,}/gi,
];

/** Any long unbroken run that no sentence would hold: letters mixed with digits, or 32 letters and more. */
const LONG_RUN = /[A-Za-z0-9_+/=-]{20,}/g;

function looksLikeKey(run: string): boolean {
  if (UUID.test(run) || MODEL_NAME.test(run)) return false;
  return (/\d/.test(run) && /[A-Za-z]/.test(run)) || /[A-Za-z]{32,}/.test(run);
}

export interface RedactOptions {
  /** Secrets this device knows (the API key, the backup token). Removed wherever they appear. */
  known?: string[];
  /** Also remove anything that merely looks like a key. For files made to be shown to others. */
  strict?: boolean;
}

export function redactText(text: string, { known = [], strict = false }: RedactOptions = {}): string {
  let out = text;
  for (const secret of known) if (secret.trim().length >= 6) out = out.split(secret.trim()).join(REDACTED);
  for (const re of KNOWN_KEYS) out = out.replace(re, REDACTED);
  if (strict) out = out.replace(LONG_RUN, (run) => (looksLikeKey(run) ? REDACTED : run));
  return out;
}

/** A copy of plain JSON data with secret fields dropped and every text cleaned. */
export function redact<T>(value: T, options: RedactOptions = {}): T {
  if (typeof value === 'string') return redactText(value, options) as T;
  if (Array.isArray(value)) return value.map((v) => redact(v, options)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !SECRET_FIELD.test(k))
        .map(([k, v]) => [k, redact(v, options)]),
    ) as T;
  }
  return value;
}
