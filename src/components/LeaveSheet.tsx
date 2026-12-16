export function LeaveSheet({
  title,
  onLeave,
  onStay,
  onDiscard,
}: {
  title: string;
  onLeave: () => void;
  onStay: () => void;
  /** When given, offers a third option that drops the session. */
  onDiscard?: () => void;
}) {
  return (
    <div className="sheet-backdrop" role="presentation">
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <p>
          {title} Your answers so far are kept.
        </p>
        <button type="button" className="btn btn--primary btn--block" onClick={onStay} autoFocus>
          Stay
        </button>
        <button type="button" className="btn btn--block" onClick={onLeave}>
          Leave
        </button>
        {onDiscard && (
          <>
            <button type="button" className="btn btn--block" onClick={onDiscard}>
              Discard session
            </button>
            <p className="small muted">Unanswered questions are dropped; graded answers are kept.</p>
          </>
        )}
      </div>
    </div>
  );
}
