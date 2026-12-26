import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Bowled, Stadium } from '../components/Stadium.jsx';
import { useAuth } from '../lib/auth.jsx';
import { useTitle } from '../lib/hooks.js';

export function AuthPage({ mode }) {
  const signup = mode === 'signup';
  const { user, submit } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const from = state?.from || '/';
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useTitle(`${signup ? 'Sign up' : 'Log in'} | Krikbuzz Live`);

  if (user) return <Navigate to={from} replace />;

  const field = (name) => ({
    id: name,
    name,
    value: form[name],
    required: true,
    'aria-describedby': error ? 'auth-error' : undefined,
    onChange: (e) => setForm({ ...form, [name]: e.target.value }),
  });
  const onSubmit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await submit(mode, signup ? form : { email: form.email, password: form.password });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <main id="main" className="auth">
      <div className="auth-scene">
        <Stadium />
        <Bowled />
      </div>
      <div className="auth-form">
      <h1>{signup ? 'Sign up' : 'Log in'}</h1>
      <p className="muted">Predict each over, climb the leaderboard and join the chat.</p>
      <form onSubmit={onSubmit}>
        {signup && <div><label htmlFor="name">Name</label><input {...field('name')} autoComplete="name" maxLength={40} /></div>}
        <div><label htmlFor="email">Email</label><input {...field('email')} type="email" autoComplete="email" /></div>
        <div>
          <label htmlFor="password">Password</label>
          <input {...field('password')} type="password" minLength={signup ? 6 : undefined} maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} />
          {signup && <small>At least 6 characters</small>}
        </div>
        {error && <p id="auth-error" className="error" role="alert">{error}</p>}
        <button type="submit" className="button wide" disabled={busy}>{signup ? 'Sign up' : 'Log in'}</button>
      </form>
      <p>
        {signup ? 'Already have an account? ' : 'New here? '}
        <Link to={signup ? '/login' : '/signup'} state={state}>{signup ? 'Log in' : 'Sign up'}</Link>
      </p>
      </div>
    </main>
  );
}
