import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';

/** What the server will record for this fan once a question is scored, worked out without asking it. */
export function withMine(question, mine) {
  if (!mine) return { ...question, mine: null };
  if (question.status === 'open') return { ...question, mine: { ...mine, status: 'pending', points: 0 } };
  if (question.status === 'void') return { ...question, mine: { ...mine, status: 'void', points: 0 } };
  return { ...question, mine: { ...mine, status: 'scored', points: mine.option === question.answer ? question.points : 0 } };
}

/** The prediction questions of a match, kept current by the live feed. Null until loaded. */
export function useQuestions(matchId, resync = 0) {
  const { user } = useAuth();
  const [questions, setQuestions] = useState(null);

  useEffect(() => {
    let stale = false;
    api(`/matches/${matchId}/questions`)
      .then((res) => { if (!stale) setQuestions(res.questions); })
      .catch(() => {}); // the rest of the page still works, and the next resync tries again
    return () => { stale = true; };
  }, [matchId, user?.id, resync]);

  const upsert = useCallback((question) => setQuestions((list) => {
    const rows = list || [];
    const old = rows.find((q) => q.id === question.id);
    return old ? rows.map((q) => (q === old ? withMine(question, old.mine) : q)) : [withMine(question, null), ...rows];
  }), []);
  const remove = useCallback((id) => setQuestions((list) => list && list.filter((q) => q.id !== id)), []);
  const setMine = useCallback((id, mine) => setQuestions((list) => list.map((q) => (q.id === id ? { ...q, mine } : q))), []);
  return { questions, upsert, remove, setMine };
}
