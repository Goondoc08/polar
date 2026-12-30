import { useCallback, useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { backup } from './backup';
import { db } from './db/db';
import { ensureSeeded } from './db/seed';
import { skillMapSeed } from './seed';
import { Loading, ErrorState } from './components/States';
import { TabBar } from './components/TabBar';
import { PendingGrader } from './components/PendingGrader';
import Home from './screens/Home';
import Welcome from './screens/Welcome';
import MapScreen from './screens/MapScreen';
import Dossier from './screens/Dossier';
import Stats from './screens/Stats';
import Settings from './screens/Settings';
import { SessionScreen } from './screens/SessionScreen';
import { SummaryScreen } from './screens/SummaryScreen';
import { PlacementScreen } from './screens/PlacementScreen';
import { ConversationScreen } from './screens/ConversationScreen';

const OPEN_BEFORE_PLACEMENT = ['/welcome', '/placement', '/settings'];
const TAB_PATHS = ['/', '/map', '/dossier', '/stats'];

/**
 * Sends the learner to Welcome. It asks the database first, because the live settings value can
 * lag a moment behind a just-finished "skip placement" and would bounce them back.
 */
function RedirectToWelcome() {
  const navigate = useNavigate();
  useEffect(() => {
    let live = true;
    void db.settings.get('settings').then((s) => {
      if (live && !s?.placementDone) navigate('/welcome', { replace: true });
    });
    return () => {
      live = false;
    };
  }, [navigate]);
  return <Loading />;
}

function Shell() {
  const location = useLocation();
  const settings = useLiveQuery(() => db.settings.get('settings'), []);
  if (!settings) return <Loading />;

  const path = location.pathname;
  if (!settings.placementDone && !OPEN_BEFORE_PLACEMENT.includes(path)) {
    return <RedirectToWelcome />;
  }
  const showTabs = TAB_PATHS.includes(path);

  return (
    <>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/placement" element={<PlacementScreen />} />
        <Route path="/session" element={<SessionScreen />} />
        <Route path="/conversation/:nodeId" element={<ConversationScreen />} />
        <Route path="/summary/:sessionId" element={<SummaryScreen />} />
        <Route path="/map" element={<MapScreen />} />
        <Route path="/dossier" element={<Dossier />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {showTabs ? <TabBar /> : null}
    </>
  );
}

export function App() {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [message, setMessage] = useState('');

  const seed = useCallback(() => {
    setStatus('loading');
    ensureSeeded(db, skillMapSeed, Date.now()).then(
      () => setStatus('ready'),
      (e: unknown) => {
        setMessage(e instanceof Error ? e.message : String(e));
        setStatus('error');
      },
    );
  }, []);

  useEffect(() => {
    seed();
  }, [seed]);

  useEffect(() => {
    if (status !== 'ready') return;
    // Ask the browser not to clear this data when the phone runs low on space.
    navigator.storage?.persist?.().catch(() => {});
    return backup.start();
  }, [status]);

  return (
    <div className="app">
      {status === 'loading' ? <Loading label="Opening the case file…" /> : null}
      {status === 'error' ? (
        <ErrorState message={`Could not open the local database. ${message}`} onRetry={seed} />
      ) : null}
      {status === 'ready' ? (
        <HashRouter>
          <PendingGrader />
          <Shell />
        </HashRouter>
      ) : null}
    </div>
  );
}
