import { useEffect, useState, useSyncExternalStore } from 'react';
import { backup } from '../backup';
import { backupSettings, DEFAULT_BACKUP_URL, describeStatus, type FetchedBackup } from '../db/backup';
import { db } from '../db/db';
import { countProgress, countText, type ProgressCounts } from '../db/progress';

type Notice = { ok: boolean; text: string } | null;
type Pending = { kind: 'restore'; backup: FetchedBackup; here: ProgressCounts } | { kind: 'off' } | null;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : 'an unknown date');

/** Settings: automatic backup to the backup server, and restoring from it. */
export function BackupSection({ onRestored }: { onRestored: () => void }) {
  const status = useSyncExternalStore(backup.subscribe, backup.getStatus);
  const [url, setUrl] = useState(() => backupSettings()?.baseUrl ?? DEFAULT_BACKUP_URL);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [now, setNow] = useState(() => Date.now());
  const [kept, setKept] = useState(true);
  const on = status.state !== 'unconfigured';

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    navigator.storage?.persisted?.().then(setKept, () => {});
    return () => clearInterval(id);
  }, []);

  async function run(work: () => Promise<Notice>) {
    setBusy(true);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (e) {
      setNotice({ ok: false, text: messageOf(e) });
    } finally {
      setNow(Date.now());
      setBusy(false);
    }
  }

  const connect = () =>
    run(async () => {
      const { existing } = await backup.connect(url, token);
      setToken('');
      return {
        ok: true,
        text: existing
          ? `Connected. The server already has a backup from ${when(existing)}. Restore it, or tap Back up now to save this phone's data instead.`
          : 'Connected. Polar now backs itself up after you practise.',
      };
    });

  const pushNow = () =>
    run(async () => {
      const r = await backup.pushNow();
      if (!r.ok) return { ok: false, text: r.error?.message ?? 'Backup is not set up.' };
      return { ok: true, text: r.skipped === 'empty' ? 'There is no progress to back up yet.' : 'Backed up.' };
    });

  const lookUp = () =>
    run(async () => {
      setPending({ kind: 'restore', backup: await backup.fetchLatest(), here: await countProgress(db) });
      return null;
    });

  const restore = (chosen: FetchedBackup) =>
    run(async () => {
      setPending(null);
      await backup.restore(chosen);
      onRestored(); // rebuilds this screen, which then says so
      return null;
    });

  return (
    <section className="stack">
      <h2>Backup</h2>
      <div className="rule" />
      <p className="small" data-testid="backup-status">
        {describeStatus(status, Math.max(now, Date.now()))}
      </p>
      {on ? (
        <>
          <button type="button" className="btn btn--block" disabled={busy} onClick={() => void pushNow()}>
            Back up now
          </button>
          <button type="button" className="btn btn--block" disabled={busy} onClick={() => void lookUp()}>
            Restore from backup
          </button>
          <button type="button" className="btn btn--block" disabled={busy} onClick={() => setPending({ kind: 'off' })}>
            Turn off backup
          </button>
        </>
      ) : (
        <>
          <div className="field">
            <label className="label" htmlFor="backup-url">
              Backup server
            </label>
            <input
              id="backup-url"
              className="input"
              type="url"
              autoComplete="off"
              autoCapitalize="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="backup-token">
              Backup token
            </label>
            <input
              id="backup-token"
              className="input"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <p className="small muted">
              Stored only on this device. Your progress is backed up; your API key and this token never are.
            </p>
          </div>
          <button type="button" className="btn btn--block" disabled={busy || !token.trim()} onClick={() => void connect()}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </>
      )}

      {pending?.kind === 'restore' ? (
        <div className="card stack" role="alertdialog" aria-label="Confirm restore">
          <p>
            Restore the backup saved {when(pending.backup.savedAt ?? pending.backup.file.exportedAt)}? It replaces ALL data
            on this device. Your API key stays as it is.
          </p>
          <p>In the backup: {countText(pending.backup.file.tables)}.</p>
          <p>On this device: {countText(pending.here)}.</p>
          <div className="row">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void restore(pending.backup)}>
              Replace everything
            </button>
            <button type="button" className="btn" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {pending?.kind === 'off' ? (
        <div className="card stack" role="alertdialog" aria-label="Confirm turning off backup">
          <p>Turn off backup and remove the token from this device? Backups on the server are kept.</p>
          <div className="row">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                backup.disconnect();
                setPending(null);
                setNotice(null);
              }}
            >
              Turn off
            </button>
            <button type="button" className="btn" onClick={() => setPending(null)}>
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
      {kept ? null : (
        <p className="small muted">
          Chrome has not promised to keep this app's data if the phone runs out of space. Installing Polar to the home
          screen usually fixes that.
        </p>
      )}
    </section>
  );
}
