import { useId, useMemo, useState } from 'react';
import { skillMapSeed } from '../seed';
import type { NodeStatus } from '../domain/types';
import { useSnapshot } from '../hooks/useSnapshot';
import { Bar } from '../components/Bar';
import { groupViewsByLine, MetroMap, StationShape } from '../components/MetroMap';
import { NodeSheet } from '../components/NodeSheet';
import { NodeStatusGlyph, STATUS_LABEL } from '../components/NodeStatusGlyph';
import { Empty, ErrorState, Loading } from '../components/States';
import './../styles/map.css';

const LEGEND: Array<{ status: NodeStatus; strength: number }> = [
  { status: 'locked', strength: 0 },
  { status: 'available', strength: 0 },
  { status: 'practicing', strength: 50 },
  { status: 'mastered', strength: 100 },
];

function Legend() {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <ul className="map-legend" aria-label="Station states">
      {LEGEND.map(({ status, strength }) => (
        <li key={status}>
          <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
            <StationShape status={status} strength={strength} cx={18} cy={18} clipId={`${uid}-${status}`} />
          </svg>
          <span>{STATUS_LABEL[status]}</span>
        </li>
      ))}
    </ul>
  );
}

export default function MapScreen() {
  const { snapshot, error } = useSnapshot();
  const [openId, setOpenId] = useState<string | null>(null);
  const [listView, setListView] = useState(false);
  const views = snapshot?.views;
  const groups = useMemo(() => (views ? groupViewsByLine(skillMapSeed.lines, views) : []), [views]);

  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot || !views) return <main className="page"><Loading /></main>;
  if (views.length === 0) {
    return (
      <main className="page">
        <Empty title="No stops yet" body="The skill map is empty." />
      </main>
    );
  }

  const mastered = views.filter((v) => v.status === 'mastered').length;
  const open = openId ? views.find((v) => v.node.id === openId) : undefined;

  return (
    <main className="page">
      <header className="page-header">
        <h1>Map</h1>
      </header>

      <Legend />
      <p className="small muted">
        {mastered} of {views.length} stations mastered
      </p>
      <button type="button" className="btn btn--quiet map-toggle" onClick={() => setListView((v) => !v)}>
        {listView ? 'Map view' : 'List view'}
      </button>

      {listView ? (
        <>
          {groups.map((g) => (
            <section key={g.id} className="stack map-line" aria-label={g.name}>
              <h2>{g.name}</h2>
              <div className="rule" />
              <ul className="map-list">
                {g.views.map((v) => (
                  <li key={v.node.id}>
                    <button type="button" className="map-row" onClick={() => setOpenId(v.node.id)}>
                      <span className="map-row__glyph">
                        <NodeStatusGlyph status={v.status} />
                      </span>
                      <span className="map-row__main">
                        <span className="map-row__title">{v.node.title}</span>
                        <Bar value={v.strength} max={100} label={`${v.node.title} strength`} />
                        <span className="sr-only">{STATUS_LABEL[v.status]}</span>
                      </span>
                      <span className="tag map-row__band">{v.node.cefr}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {open ? <NodeSheet view={open} onClose={() => setOpenId(null)} /> : null}
        </>
      ) : (
        <MetroMap lines={skillMapSeed.lines} views={views} />
      )}
    </main>
  );
}
