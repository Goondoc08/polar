import { speakFrench } from '../audio/speak';
import { useFrenchVoice } from '../hooks/useFrenchVoice';
import './../styles/session.css';

export function SpeakButton({
  text,
  voice,
  label = 'Play audio',
}: {
  text: string;
  voice?: string;
  label?: string;
}) {
  const hasVoice = useFrenchVoice();
  if (!hasVoice || !text.trim()) return null;
  return (
    <button
      type="button"
      className="icon-btn speak-btn"
      aria-label={label}
      onClick={() => {
        void speakFrench(text, { voice });
      }}
    >
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" strokeLinejoin="round" />
        <path d="M15.5 9a4 4 0 0 1 0 6" strokeLinecap="round" />
        <path d="M18 6.5a7.5 7.5 0 0 1 0 11" strokeLinecap="round" />
      </svg>
    </button>
  );
}
