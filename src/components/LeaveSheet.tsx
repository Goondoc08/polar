export function LeaveSheet({
  title,
  onLeave,
  onStay,
}: {
  title: string;
  onLeave: () => void;
  onStay: () => void;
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
      </div>
    </div>
  );
}
