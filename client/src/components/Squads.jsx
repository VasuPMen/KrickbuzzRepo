import { kitOf } from '../lib/kit.js';
import { Crest } from './Crest.jsx';

export function Squads({ teams }) {
  return (
    <section className="squads" aria-label="Players">
      {teams.map((t) => (
        <div key={t.id} style={kitOf(teams, t.id)}>
          <h2><Crest teams={teams} id={t.id} size={32} /> {t.name}</h2>
          {t.players.length ? <ul>{t.players.map((p) => <li key={p.id}>{p.name}</li>)}</ul> : <p>Lineup not announced yet.</p>}
        </div>
      ))}
    </section>
  );
}
