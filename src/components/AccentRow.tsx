import { useRef } from 'react';
import './../styles/session.css';

const ACCENTS = ['é', 'è', 'ê', 'à', 'ç', 'ù', 'œ'] as const;

/**
 * A row of French letters. Tapping inserts at the caret without taking focus from the
 * answer field, so the phone keyboard stays open.
 */
export function AccentRow({ onInsert }: { onInsert: (ch: string) => void }) {
  // Pointer taps insert on pointerdown; the click that follows must not insert a second time.
  const handledByPointer = useRef(false);

  return (
    <div className="accent-row" role="group" aria-label="French letters">
      {ACCENTS.map((ch) => (
        <button
          key={ch}
          type="button"
          className="accent-row__key"
          aria-label={`Insert ${ch}`}
          tabIndex={-1}
          onPointerDown={(e) => {
            e.preventDefault();
            handledByPointer.current = true;
            onInsert(ch);
          }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (handledByPointer.current) {
              handledByPointer.current = false;
              return;
            }
            onInsert(ch);
          }}
        >
          {ch}
        </button>
      ))}
    </div>
  );
}
