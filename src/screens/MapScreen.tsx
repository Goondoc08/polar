import { useState } from 'react';
import { skillMapSeed } from '../seed';
import type { NodeView } from '../domain/strength';
import { useSnapshot } from '../hooks/useSnapshot';
import { Bar } from '../components/Bar';
import { NodeSheet } from '../components/NodeSheet';
import { NodeStatusGlyph, STATUS_LABEL } from '../components/NodeStatusGlyph';
import { Empty, ErrorState, Loading } from '../components/States';

interface Group {
  id: string;
  name: string;
  views: NodeView[];
}

function groupByLine(views: NodeView[]): Group[] {
  const byLine = new Map<string, NodeView[]>();
  for (const v of views) {
    const list = byLine.get(v.node.line);
    if (list) list.push(v);
    else byLine.set(v.node.line, [v]);
  }
  const groups: Group[] = [];
  for (const line of skillMapSeed.lines) {
    const list = byLine.get(line.id);
    if (list) {
      groups.push({ id: line.id, name: line.name, views: list });
      byLine.delete(line.id);
    }
  }
  // A node whose line is missing from the seed still shows, under its line id.
  for (const [id, list] of byLine) groups.push({ id, name: id, views: list });
  return groups;
}

export default function MapScreen() {
  const { snapshot, error } = useSnapshot();
  const [openId, setOpenId] = useState<string | null>(null);

  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot) return <main className="page"><Loading /></main>;
  if (snapshot.views.length === 0) {
    return (
      <main className="page">
        <Empty title="No stops yet" body="The skill map is empty." />
      </main>
    );
  }

  const groups = groupByLine(snapshot.views);
  const open = openId ? snapshot.views.find((v) => v.node.id === openId) : undefined;

  return (
    <main className="page">
      <header className="page-header">
        <h1>Map</h1>
      </header>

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
    </main>
  );
}
