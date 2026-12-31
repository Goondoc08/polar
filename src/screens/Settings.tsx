import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import { downloadExport, importAll, parseExport, readImportFile, type ExportFile } from '../db/exportImport';
import { DEFAULT_MODELS } from '../domain/constants';
import type { Settings } from '../domain/types';
import { listFrenchVoices, onVoicesChanged, speakFrench } from '../audio/speak';
import { BackupSection } from '../components/BackupSection';
import { ErrorState, Loading } from '../components/States';
import { backupSecrets } from '../db/backup';
import { appVersion } from '../version';
import { countProgress, countText, type ProgressCounts } from '../db/progress';

function clampInt(raw: string, min: number, max: number): number | null {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

/** A number field that saves as soon as the value is in range, and tidies itself on blur. */
function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  onSave,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  onSave: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number.parseInt(e.target.value, 10);
          if (Number.isFinite(n) && n >= min && n <= max) onSave(n);
        }}
        onBlur={() => {
          const n = clampInt(text, min, max) ?? value;
          setText(String(n));
          onSave(n);
        }}
      />
      {hint ? <p className="small muted">{hint}</p> : null}
    </div>
  );
}

/** True when `part` is `whole` with some characters deleted. */
function isPieceOf(part: string, whole: string): boolean {
  let i = 0;
  for (const c of whole) if (c === part[i]) i++;
  return i === part.length;
}

type Confirm = { kind: 'redo' } | { kind: 'import'; data: ExportFile; fileName: string; here: ProgressCounts } | null;

function SettingsForm({
  initial,
  flash,
  onReload,
}: {
  initial: Settings;
  /** Said once after a reload: the message of the import or restore that caused it. */
  flash: string;
  onReload: (message: string) => void;
}) {
  const navigate = useNavigate();
  const save = (patch: Partial<Omit<Settings, 'id'>>) => {
    updateSettings(db, patch).then(
      () => setUnsaved(false),
      () => setUnsaved(true),
    );
  };
  const [unsaved, setUnsaved] = useState(false);

  // A key is saved as it is pasted or typed, but editing or clearing the field never replaces a
  // saved one with a piece of it: the whole key cannot be read back from anywhere.
  const [savedKey, setSavedKey] = useState(initial.apiKey);
  const pasted = useRef(false);
  function changeKey(raw: string) {
    setApiKey(raw);
    const key = raw.trim();
    const whole = pasted.current;
    pasted.current = false;
    if (!key.startsWith('sk-') || key === savedKey) return;
    if (savedKey && !whole && (key.length < savedKey.length || isPieceOf(key, savedKey))) return;
    setSavedKey(key);
    save({ apiKey: key });
  }
  function removeKey() {
    setApiKey('');
    setSavedKey('');
    save({ apiKey: '' });
  }

  const saveModels = (generation: string, grading: string) =>
    save({
      models: {
        generation: generation.trim() || DEFAULT_MODELS.generation,
        grading: grading.trim() || DEFAULT_MODELS.grading,
      },
    });

  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [genModel, setGenModel] = useState(initial.models.generation);
  const [gradeModel, setGradeModel] = useState(initial.models.grading);
  const [anchor, setAnchor] = useState(initial.cycleAnchor);
  const [name, setName] = useState(initial.detectiveName);
  const [voice, setVoice] = useState(initial.voice);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => listFrenchVoices());
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(flash ? { ok: true, text: flash } : null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => onVoicesChanged(() => setVoices(listFrenchVoices())), []);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setNotice(null);
    try {
      const data = parseExport(await readImportFile(file));
      setConfirm({ kind: 'import', data, fileName: file.name, here: await countProgress(db) });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Could not read that file.' });
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  async function doImport(data: unknown) {
    setConfirm(null);
    try {
      await importAll(db, data);
      await ensureSeeded(db, skillMapSeed, Date.now());
      onReload('Import finished. Your data has been replaced.');
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'The import failed.' });
    }
  }

  async function doExport(purpose: 'export' | 'review') {
    setNotice(null);
    try {
      const fileName = await downloadExport(db, purpose, backupSecrets());
      setNotice({ ok: true, text: `Check your downloads for ${fileName}. Your API key is not in it.` });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'The export failed.' });
    }
  }

  async function doRedo() {
    setConfirm(null);
    await updateSettings(db, { placementDone: false });
    navigate('/welcome');
  }

  return (
    <main className="page page--no-tabs settings">
      <header className="page-header">
        <button type="button" className="btn btn--quiet" onClick={() => navigate('/')}>
          ← Home
        </button>
        <h1>Settings</h1>
      </header>

      {unsaved ? (
        <p role="alert" className="card settings__unsaved">
          That change was not saved. Close any other Polar tab, then change it again.
        </p>
      ) : null}

      <section className="stack">
        <h2>Detective</h2>
        <div className="rule" />
        <div className="field">
          <label className="label" htmlFor="set-name">
            Detective name
          </label>
          <input
            id="set-name"
            className="input"
            type="text"
            autoComplete="off"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              save({ detectiveName: e.target.value.trim() });
            }}
            onBlur={() => setName((n) => n.trim())}
          />
        </div>
      </section>

      <section className="stack">
        <h2>Connection</h2>
        <div className="rule" />
        <div className="field">
          <label className="label" htmlFor="set-key">
            Anthropic API key
          </label>
          <div className="row">
            <input
              id="set-key"
              className="input"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              value={apiKey}
              aria-describedby="set-key-note"
              onPaste={() => {
                pasted.current = true;
              }}
              onChange={(e) => changeKey(e.target.value)}
              onBlur={() => setApiKey((k) => k.trim())}
            />
            <button type="button" className="btn" aria-pressed={showKey} onClick={() => setShowKey((s) => !s)}>
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <p id="set-key-note" className="small muted" aria-live="polite">
            {apiKey.trim() !== '' && !apiKey.trim().startsWith('sk-')
              ? `That does not look like an Anthropic key (they start with sk-)${savedKey ? '. Your saved key is kept' : ''}.`
              : savedKey && apiKey.trim() !== savedKey
                ? 'Your saved key is kept. Paste a whole new one to replace it.'
                : 'Stored only on this device.'}
          </p>
          {savedKey ? (
            <button type="button" className="btn btn--quiet" onClick={removeKey}>
              Remove key
            </button>
          ) : null}
        </div>

        <label className="toggle">
          <input
            type="checkbox"
            defaultChecked={initial.demoMode}
            onChange={(e) => save({ demoMode: e.target.checked })}
          />
          <span>
            Demo mode
            <span className="small muted settings__hint">Canned exercises and local grading, no API calls.</span>
          </span>
        </label>

        <div className="field">
          <label className="label" htmlFor="set-gen">
            Generation model
          </label>
          <input
            id="set-gen"
            className="input"
            type="text"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={genModel}
            onChange={(e) => {
              setGenModel(e.target.value);
              saveModels(e.target.value, gradeModel);
            }}
            onBlur={() => setGenModel((m) => m.trim())}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="set-grade">
            Grading model
          </label>
          <input
            id="set-grade"
            className="input"
            type="text"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={gradeModel}
            onChange={(e) => {
              setGradeModel(e.target.value);
              saveModels(genModel, e.target.value);
            }}
            onBlur={() => setGradeModel((m) => m.trim())}
          />
        </div>
        <button
          type="button"
          className="btn btn--block"
          onClick={() => {
            setGenModel(DEFAULT_MODELS.generation);
            setGradeModel(DEFAULT_MODELS.grading);
            save({ models: { ...DEFAULT_MODELS } });
          }}
        >
          Reset to defaults
        </button>
      </section>

      <section className="stack">
        <h2>Sessions and cycles</h2>
        <div className="rule" />
        <NumberField
          id="set-length"
          label="Session length"
          hint="Exercises per session, 3 to 12."
          value={initial.sessionLength}
          min={3}
          max={12}
          onSave={(n) => save({ sessionLength: n })}
        />
        <NumberField
          id="set-cycle"
          label="Cycle length (days)"
          hint="2 to 14."
          value={initial.cycleLength}
          min={2}
          max={14}
          onSave={(n) => save({ cycleLength: n })}
        />
        <div className="field">
          <label className="label" htmlFor="set-anchor">
            Cycle anchor date
          </label>
          <input
            id="set-anchor"
            className="input"
            type="date"
            value={anchor}
            onChange={(e) => {
              setAnchor(e.target.value);
              if (e.target.value) save({ cycleAnchor: e.target.value });
            }}
          />
        </div>
        <NumberField
          id="set-target"
          label="Sessions per cycle"
          hint="Your target for each cycle, 1 to 20."
          value={initial.cycleTarget}
          min={1}
          max={20}
          onSave={(n) => save({ cycleTarget: n })}
        />
      </section>

      <section className="stack">
        <h2>Voice</h2>
        <div className="rule" />
        <div className="field">
          <label className="label" htmlFor="set-voice">
            French voice
          </label>
          <select
            id="set-voice"
            className="select"
            value={voice}
            onChange={(e) => {
              setVoice(e.target.value);
              save({ voice: e.target.value });
            }}
          >
            <option value="">Default French voice</option>
            {voices.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
          {voices.length === 0 ? (
            <p className="small muted">
              No French voice found on this device. Play buttons and dictation are hidden until one is installed
              (Android: Settings, then Text-to-speech output, then install French).
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn--block"
          disabled={voices.length === 0}
          onClick={() => void speakFrench('Bonjour, je suis votre détective.', { voice })}
        >
          Test voice
        </button>
      </section>

      <BackupSection onRestored={() => onReload('Restored. The data on this device has been replaced.')} />

      <section className="stack">
        <h2>Your data</h2>
        <div className="rule" />
        <p className="small muted">Everything lives on this device. Set up Backup above, or export a copy now and then.</p>
        <button type="button" className="btn btn--block" onClick={() => void doExport('export')}>
          Export data
        </button>
        <button type="button" className="btn btn--block" onClick={() => void doExport('review')}>
          Export for review
        </button>
        <p className="small muted">
          Both save everything except your API key. Export for review also removes any text that looks like a key,
          so you can share the file.
        </p>
        <div className="field">
          <label className="btn btn--block settings__file" htmlFor="set-import">
            Import data
          </label>
          <input
            id="set-import"
            ref={fileRef}
            className="sr-only"
            type="file"
            accept="application/json,.json"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
        </div>

        {confirm?.kind === 'import' ? (
          <div className="card stack" role="alertdialog" aria-label="Confirm import">
            <p>
              Import replaces ALL data on this device with the contents of {confirm.fileName}. Your API key stays as it is.
              This cannot be undone.
            </p>
            <p>
              In the file{confirm.data.exportedAt ? ` (${new Date(confirm.data.exportedAt).toLocaleDateString()})` : ''}:{' '}
              {countText(confirm.data.tables)}.
            </p>
            <p>On this device: {countText(confirm.here)}.</p>
            <div className="row">
              <button type="button" className="btn btn--primary" onClick={() => void doImport(confirm.data)}>
                Replace everything
              </button>
              <button type="button" className="btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <p role={notice.ok ? 'status' : 'alert'} className="small">
            {notice.text}
          </p>
        ) : null}

        <button type="button" className="btn btn--block" onClick={() => setConfirm({ kind: 'redo' })}>
          Redo placement
        </button>
        {confirm?.kind === 'redo' ? (
          <div className="card stack" role="alertdialog" aria-label="Confirm redo placement">
            <p>Redo placement? You will go back to the welcome screen. Your progress is kept.</p>
            <div className="row">
              <button type="button" className="btn btn--primary" onClick={() => void doRedo()}>
                Redo placement
              </button>
              <button type="button" className="btn" onClick={() => setConfirm(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <p className="small muted">Polar {appVersion()}</p>
    </main>
  );
}

export default function SettingsScreen() {
  // The form keeps its own draft text, so it is built from one frozen copy of the settings
  // (taken again after an import) rather than following every save.
  const [frozen, setFrozen] = useState<Settings | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [flash, setFlash] = useState('');
  const [failed, setFailed] = useState('');

  useEffect(() => {
    let live = true;
    db.settings.get('settings').then(
      (s) => {
        if (live && s) setFrozen(s);
      },
      (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  if (failed) return <ErrorState message={failed} />;
  if (!frozen) return <Loading />;
  return (
    <SettingsForm
      key={epoch}
      initial={frozen}
      flash={flash}
      onReload={(message) => {
        setFlash(message);
        void db.settings.get('settings').then((s) => {
          if (s) setFrozen(s);
          setEpoch((e) => e + 1);
        });
      }}
    />
  );
}
