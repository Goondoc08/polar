import '../styles/dossier.css';

export function formatStampDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The "Affaire classée" stamp, slightly rotated, with the date a case was closed. */
export function Stamp({ date, large = false }: { date?: number | null; large?: boolean }) {
  return (
    <span className={large ? 'stamp stamp--large' : 'stamp'} data-testid="stamp">
      <span className="stamp__text" lang="fr">
        Affaire classée
      </span>
      {date != null ? <span className="stamp__date">{formatStampDate(date)}</span> : null}
    </span>
  );
}
