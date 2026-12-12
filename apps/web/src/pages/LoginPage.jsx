import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/state/ErrorMessage.jsx';
import { useLogin } from '../hooks/useAuth.js';

/** Sign in with organisation code, email and password (A-20). */
export function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const login = useLogin();
  const [form, setForm] = useState({ organisation: '', email: '', password: '' });
  const update = (name) => (event) => setForm({ ...form, [name]: event.target.value });

  function submit(event) {
    event.preventDefault();
    login.mutate(form, { onSuccess: () => navigate('/', { replace: true }) });
  }

  return (
    <main className="login">
      <div className="login-brand">
        <span className="brand-mark" aria-hidden="true">
          IH
        </span>
        <h1>InspectHub</h1>
        <p className="muted">Inspection reports, reviewed and audited.</p>
      </div>
      {params.get('expired') && (
        <p className="banner">Your session has ended. Please sign in again.</p>
      )}
      <form onSubmit={submit}>
        <label>
          Organisation code
          <input value={form.organisation} onChange={update('organisation')} required autoFocus />
        </label>
        <label>
          Email
          <input type="email" value={form.email} onChange={update('email')} required />
        </label>
        <label>
          Password
          <input type="password" value={form.password} onChange={update('password')} required />
        </label>
        <button type="submit" className="primary" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <ErrorMessage error={login.error} />
    </main>
  );
}
