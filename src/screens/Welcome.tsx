import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { updateSettings } from '../db/seed';
import { skipPlacement } from '../services/placement';
import type { Settings } from '../domain/types';
import { Loading } from '../components/States';

function WelcomeForm({ initial }: { initial: Settings }) {
  const navigate = useNavigate();
  const [name, setName] = useState(initial.detectiveName);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [demo, setDemo] = useState(initial.demoMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready = demo || apiKey.trim() !== '';

  async function save() {
    await updateSettings(db, { detectiveName: name.trim(), apiKey: apiKey.trim(), demoMode: demo });
  }

  async function startPlacement() {
    setBusy(true);
    setError('');
    try {
      await save();
      navigate('/placement');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your settings.');
      setBusy(false);
    }
  }

  async function skip() {
    setBusy(true);
    setError('');
    try {
      await save();
      await skipPlacement(db);
      navigate('/');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not skip placement.');
      setBusy(false);
    }
  }

  return (
    <main className="page page--no-tabs welcome">
      <header className="stack welcome__head">
        <p className="label">Paris, 1946</p>
        <h1>Polar</h1>
        <div className="rule" />
        <p className="muted">
          A detective needs the right word at the right moment. Take the cases, work the French, and earn your
          name on the Métro map.
        </p>
      </header>

      <div className="stack">
        <div className="field">
          <label className="label" htmlFor="welcome-name">
            Detective name
          </label>
          <input
            id="welcome-name"
            className="input"
            type="text"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="What do they call you?"
          />
        </div>

        <div className="field">
          <label className="label" htmlFor="welcome-key">
            Anthropic API key
          </label>
          <input
            id="welcome-key"
            className="input"
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-ant-…"
            disabled={demo}
          />
          <p className="small muted">Stored only on this device. It is sent to Anthropic and nowhere else.</p>
        </div>

        <label className="toggle">
          <input type="checkbox" checked={demo} onChange={(e) => setDemo(e.target.checked)} />
          <span>
            Try demo mode
            <span className="small muted welcome__hint">Canned exercises, no key needed.</span>
          </span>
        </label>
      </div>

      <div className="stack welcome__actions">
        {error ? (
          <p role="alert" className="small">
            {error}
          </p>
        ) : null}
        <button type="button" className="btn btn--primary btn--big btn--block" disabled={!ready || busy} onClick={startPlacement}>
          Start placement
        </button>
        <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={skip}>
          Skip — start from the beginning
        </button>
        <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={() => navigate('/settings')}>
          Restore a backup
        </button>
      </div>
    </main>
  );
}

export default function Welcome() {
  const settings = useLiveQuery(() => db.settings.get('settings'), []);
  if (!settings) return <Loading />;
  return <WelcomeForm initial={settings} />;
}
