import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { getApiError, useAuth, useRoute } from './auth';
function BrandMark() { return <span className="brand-mark" aria-hidden="true"><span /></span>; }
function Brand({ light = false }: { light?: boolean }) {
  return <a className={`brand ${light ? 'brand-light' : ''}`} href="/" aria-label="Tomato Live home"><BrandMark /><span>tomato<span className="brand-live">live</span></span></a>;
}

function FoodArt() {
  return <div className="food-art" aria-hidden="true">
    <div className="art-orbit art-orbit-one" /><div className="art-orbit art-orbit-two" />
    <div className="art-card art-card-top"><span className="art-icon">{'\u2726'}</span><span><b>Fresh from</b><small>your neighborhood</small></span></div>
    <div className="plate"><div className="plate-inner"><div className="meal-leaf leaf-one" /><div className="meal-leaf leaf-two" /><div className="meal-tomato tomato-one" /><div className="meal-tomato tomato-two" /><div className="meal-pasta" /><div className="meal-herb">{'\u2733'}</div></div></div>
    <div className="art-card art-card-bottom"><span className="delivery-icon">{'\u2197'}</span><span><b>On the way</b><small>real-time updates</small></span><span className="live-dot" /></div>
    <span className="art-spark spark-one">{'\u2733'}</span><span className="art-spark spark-two">{'\u2726'}</span>
  </div>;
}

function AuthLayout({ children, mode }: { children: ReactNode; mode: 'login' | 'register' }) {
  return <main className="auth-shell">
    <section className="visual-panel"><Brand light /><div className="visual-copy"><span className="visual-kicker"><span /> GOOD FOOD, RIGHT ON TIME</span><h1>Your city,<br />served <em>fresh.</em></h1><p>Neighborhood favorites, delivered with the little details that make every meal better.</p></div><FoodArt /><div className="visual-footer"><span>Made for the way your city eats.</span><span>Copyright 2026 Tomato Live</span></div></section>
    <section className="form-panel"><div className="mobile-brand"><Brand /></div><div className="form-wrap">{children}<div className="form-legal">By continuing, you agree to our <a href="#terms">Terms</a> and <a href="#privacy">Privacy Policy</a>.</div></div><div className="form-side-note"><span className="side-note-line" />{mode === 'login' ? 'A little closer to your next favorite.' : 'Your next favorite is just around the corner.'}</div></section>
  </main>;
}

function Field({ id, label, type = 'text', value, onChange, placeholder, autoComplete, maxLength, minLength, required = true, hint }: { id: string; label: string; type?: string; value: string; onChange: (value: string) => void; placeholder: string; autoComplete: string; maxLength?: number; minLength?: number; required?: boolean; hint?: string }) {
  return <label className="field" htmlFor={id}><span className="field-label">{label}</span><input id={id} name={id} type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete={autoComplete} maxLength={maxLength} minLength={minLength} required={required} aria-describedby={hint ? `${id}-hint` : undefined} />{hint && <span className="field-hint" id={`${id}-hint`}>{hint}</span>}</label>;
}

function PasswordField(props: Omit<Parameters<typeof Field>[0], 'type'>) {
  const [visible, setVisible] = useState(false);
  return <div className="password-field">
    <label className="field-label" htmlFor={props.id}>{props.label}</label>
    <div className="password-control">
      <input id={props.id} name={props.id} type={visible ? 'text' : 'password'} value={props.value} onChange={(event) => props.onChange(event.target.value)} placeholder={props.placeholder} autoComplete={props.autoComplete} maxLength={props.maxLength} minLength={props.minLength} required={props.required ?? true} aria-describedby={props.hint ? `${props.id}-hint` : undefined} />
      <button type="button" className="password-toggle" onClick={() => setVisible((current) => !current)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>{visible ? 'Hide' : 'Show'}</button>
    </div>
    {props.hint && <span className="field-hint" id={`${props.id}-hint`}>{props.hint}</span>}
  </div>;
}

function LoginPage({ navigate }: { navigate: (path: string, replace?: boolean) => void }) {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setLoading(true);
    try { await auth.login(email.trim(), password); navigate('/', true); }
    catch (cause) { setError(getApiError(cause)); }
    finally { setLoading(false); }
  }
  return <AuthLayout mode="login"><div className="form-heading"><span className="form-kicker">WELCOME BACK</span><h2>Good to see you.</h2><p>Sign in to pick up where your appetite left off.</p></div>
    <form className="auth-form" onSubmit={submit}>
      {error && <div className="form-error" role="alert"><span className="error-mark">!</span><span>{error}</span></div>}
      <Field id="email" label="Email address" type="email" value={email} onChange={setEmail} placeholder="you@example.com" autoComplete="email" maxLength={320} />
      <PasswordField id="password" label="Password" value={password} onChange={setPassword} placeholder="Enter your password" autoComplete="current-password" maxLength={72} />
      <button className="submit-button" type="submit" disabled={loading}>{loading ? <><span className="spinner" /> Signing you in...</> : <>Sign in <span aria-hidden="true">{'\u2197'}</span></>}</button>
    </form>
    <p className="switch-auth">New to Tomato Live? <a href="/register" onClick={(event) => { event.preventDefault(); navigate('/register'); }}>Create an account</a></p>
    <div className="secure-note"><span className="lock-icon"></span> Your account details are encrypted and secure.</div>
  </AuthLayout>;
}

function RegisterPage({ navigate }: { navigate: (path: string, replace?: boolean) => void }) {
  const auth = useAuth();
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [phone, setPhone] = useState('');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(''); const [loading, setLoading] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!name.trim()) { setError('Please enter your name.'); return; }
    if (password !== confirm) { setError('Your passwords do not match.'); return; }
    setLoading(true);
    try { await auth.register(name.trim(), email.trim(), password, phone.trim() || undefined); navigate('/', true); }
    catch (cause) { setError(getApiError(cause)); }
    finally { setLoading(false); }
  }
  return <AuthLayout mode="register"><div className="form-heading"><span className="form-kicker">A TABLE FOR YOU</span><h2>Let's get started.</h2><p>Create your account and find something delicious.</p></div>
    <form className="auth-form register-form" onSubmit={submit}>
      {error && <div className="form-error" role="alert"><span className="error-mark">!</span><span>{error}</span></div>}
      <Field id="name" label="Your name" value={name} onChange={setName} placeholder="How should we call you?" autoComplete="name" maxLength={120} />
      <Field id="email" label="Email address" type="email" value={email} onChange={setEmail} placeholder="you@example.com" autoComplete="email" maxLength={320} />
      <Field id="phone" label="Phone number" type="tel" value={phone} onChange={setPhone} placeholder="Optional" autoComplete="tel" maxLength={32} required={false} />
      <PasswordField id="password" label="Password" value={password} onChange={setPassword} placeholder="At least 8 characters" autoComplete="new-password" minLength={8} maxLength={72} hint="Use 8 to 72 characters." />
      <PasswordField id="confirm-password" label="Confirm password" value={confirm} onChange={setConfirm} placeholder="Enter your password again" autoComplete="new-password" maxLength={72} />
      <button className="submit-button" type="submit" disabled={loading}>{loading ? <><span className="spinner" /> Creating your account...</> : <>Create account <span aria-hidden="true">{'\u2197'}</span></>}</button>
    </form>
    <p className="switch-auth">Already have an account? <a href="/login" onClick={(event) => { event.preventDefault(); navigate('/login'); }}>Sign in</a></p>
  </AuthLayout>;
}

function Dashboard({ navigate }: { navigate: (path: string, replace?: boolean) => void }) {
  const { profile, logout } = useAuth();
  if (!profile) return null;
  const firstName = profile.email.split('@')[0];
  function signOut() { logout(); navigate('/login', true); }
  return <main className="dashboard-shell"><header className="dashboard-nav"><Brand /><div className="nav-user"><span className="nav-avatar">{firstName.slice(0, 1).toUpperCase()}</span><span className="nav-email">{profile.email}</span><button className="logout-button" onClick={signOut}>Sign out <span>{'\u2197'}</span></button></div></header>
    <section className="dashboard-main"><div className="dashboard-welcome"><span className="form-kicker">YOUR TOMATO LIVE</span><h1>Good things are<br />on the <em>menu.</em></h1><p>Your account is ready. We're bringing the best neighborhood food a little closer.</p><button className="dashboard-cta" onClick={() => document.getElementById('account-card')?.scrollIntoView({ behavior: 'smooth' })}>Your account <span>{'\u2193'}</span></button></div><div className="dashboard-illustration"><FoodArt /><div className="dashboard-caption"><span className="live-dot" /> Made fresh around you</div></div>
      <article className="profile-card" id="account-card"><div className="profile-card-top"><div><span className="form-kicker">ACCOUNT DETAILS</span><h2>Your profile</h2></div><span className="profile-badge">{profile.role.toLowerCase()}</span></div><div className="profile-details"><div className="profile-avatar">{firstName.slice(0, 1).toUpperCase()}</div><div><span className="profile-label">EMAIL ADDRESS</span><strong>{profile.email}</strong></div><div className="profile-divider" /><div><span className="profile-label">MEMBER SINCE</span><strong>{new Date(profile.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong></div></div><div className="profile-security"><span className="security-check">OK</span><span>Your session is active and protected.</span><button onClick={signOut}>Log out</button></div></article>
    </section><footer className="dashboard-footer"><Brand /><span>Good food has a way of bringing us together.</span><span>Copyright 2026 Tomato Live</span></footer></main>;
}

export default function App() {
  const auth = useAuth(); const route = useRoute();
  useEffect(() => {
    if (!auth.ready) return;
    const isAuthPage = route.path === '/login' || route.path === '/register';
    if (!auth.profile && !isAuthPage) route.navigate('/login', true);
    else if (auth.profile && isAuthPage) route.navigate('/', true);
  }, [auth.ready, auth.profile, route.path]);

  if (!auth.ready) return <main className="loading-screen"><Brand /><span className="spinner" /><p>Getting things ready...</p></main>;
  if (route.path === '/register' && !auth.profile) return <RegisterPage navigate={route.navigate} />;
  if (route.path === '/login' && !auth.profile) return <LoginPage navigate={route.navigate} />;
  if (auth.profile) return <Dashboard navigate={route.navigate} />;
  return <main className="loading-screen"><Brand /><span className="spinner" /></main>;
}
