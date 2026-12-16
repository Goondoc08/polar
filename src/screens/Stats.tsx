import { Link } from 'react-router-dom';
import { useSnapshot } from '../hooks/useSnapshot';
import { Empty, ErrorState, Loading } from '../components/States';

export default function Stats() {
  const { snapshot, error } = useSnapshot();
  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot) return <main className="page"><Loading /></main>;

  const { attempts, sessions } = snapshot;
  if (attempts.length === 0) {
    return (
      <main className="page">
        <header className="page-header">
          <h1>Stats</h1>
        </header>
        <Empty
          title="No answers yet"
          body="Finish a session and your numbers will show up here."
          action={
            <Link to="/" className="btn">
              Back to Home
            </Link>
          }
        />
      </main>
    );
  }

  const graded = attempts.filter((a) => a.verdict !== 'pending');
  const correct = graded.filter((a) => a.verdict === 'correct').length;
  const share = graded.length ? Math.round((correct / graded.length) * 100) : 0;
  const finished = sessions.filter((s) => s.finishedAt !== null).length;

  return (
    <main className="page">
      <header className="page-header">
        <h1>Stats</h1>
      </header>
      <section className="card">
        <dl className="facts">
          <div>
            <dt className="label">Sessions finished</dt>
            <dd>{finished}</dd>
          </div>
          <div>
            <dt className="label">Answers</dt>
            <dd>{attempts.length}</dd>
          </div>
          <div>
            <dt className="label">Correct</dt>
            <dd>{share}%</dd>
          </div>
        </dl>
      </section>
      <p className="small muted">Error patterns and the weekly picture arrive in the next build.</p>
    </main>
  );
}
