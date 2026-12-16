import type { NodeType } from '../domain/types';
import { useSnapshot } from '../hooks/useSnapshot';
import { ErrorState, Loading } from '../components/States';

const TYPE_LABEL: Record<NodeType, string> = {
  grammar: 'Grammar',
  vocabulary: 'Vocabulary',
  situation: 'Situations',
};
const TYPES: NodeType[] = ['grammar', 'vocabulary', 'situation'];

export default function Dossier() {
  const { snapshot, error } = useSnapshot();
  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot) return <main className="page"><Loading /></main>;

  const { settings, rank, views } = snapshot;
  return (
    <main className="page">
      <header className="page-header">
        <h1>Dossier</h1>
      </header>

      <section className="card stack">
        <p className="label">Detective</p>
        <h2>{settings.detectiveName || 'Unnamed'}</h2>
        <p>
          Rank {rank.rank}, <span className="display">{rank.title}</span>
        </p>
        <div className="rule" />
        <dl className="facts">
          <div>
            <dt className="label">Total XP</dt>
            <dd>{snapshot.xp}</dd>
          </div>
          <div>
            <dt className="label">Francs</dt>
            <dd>{snapshot.francs}</dd>
          </div>
        </dl>
      </section>

      <section className="card stack">
        <p className="label">Stops mastered</p>
        <ul className="plain-list">
          {TYPES.map((t) => {
            const all = views.filter((v) => v.node.type === t);
            const done = all.filter((v) => v.status === 'mastered').length;
            return (
              <li key={t} className="row row--between">
                <span>{TYPE_LABEL[t]}</span>
                <span>
                  {done} of {all.length}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <p className="small muted">Gear, traits and closed cases arrive in the next build.</p>
    </main>
  );
}
