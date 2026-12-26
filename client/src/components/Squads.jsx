export function Squads({ teams }) {
  return (
    <section className="squads" aria-label="Players">
      {teams.map((t) => (
        <div key={t.id}>
          <h2>{t.name}</h2>
          <ul>{t.players.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
        </div>
      ))}
    </section>
  );
}
