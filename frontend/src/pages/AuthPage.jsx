import { useState } from 'react';
import { api, neonAuth } from '../lib/api.js';
import { formObject } from '../lib/format.js';
import { Brand, Button, Field } from '../components/ui.jsx';

export function AuthView({ invite, signedIn, authProvider, onComplete, notify }) {
  const [mode, setMode] = useState(invite ? 'join' : 'login');
  const [working, setWorking] = useState(false);
  const [awaitingOtp, setAwaitingOtp] = useState(null);
  async function finishNeonFlow(email) {
    if (mode === 'signup') await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email }) });
    else if (mode === 'join') await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token: invite }) });
    else if (invite) await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token: invite }) });
    else await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email }) });
  }
  async function submit(event) {
    event.preventDefault(); setWorking(true);
    const form = event.currentTarget, values = formObject(form);
    try {
      if (authProvider === 'neon') {
        const email = String(values.email).trim().toLowerCase();
        if (mode === 'signup') {
          const pending = { name: values.name, email, organization: values.organization };
          await api('/api/auth/signup-intent', { method: 'POST', body: JSON.stringify(pending) });
          await neonAuth('sign-up/email', { body: { ...pending, password: values.password } });
        } else if (mode === 'join') {
          await neonAuth('sign-up/email', { body: { name: values.name, email, password: values.password } });
        } else {
          await neonAuth('sign-in/email', { body: { email, password: values.password } });
        }
        const current = await neonAuth('get-session', { method: 'GET' });
        if (!current?.user?.emailVerified) {
          setWorking(false);
          setAwaitingOtp({ email, password: values.password });
          notify('Enter the verification code we emailed you.');
          return;
        }
        await finishNeonFlow(email);
      } else if (mode === 'signup') await api('/api/auth/signup', { method: 'POST', body: JSON.stringify(values) });
      else if (mode === 'join') await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ ...values, token: invite }) });
      else {
        await api('/api/auth/login', { method: 'POST', body: JSON.stringify(values) });
        if (invite) await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token: invite }) });
      }
      if (invite) history.replaceState({}, '', '/');
      await onComplete(); notify(mode === 'signup' ? 'Workspace created. Add your first employee.' : mode === 'join' ? 'Invitation accepted.' : 'You’re signed in.');
    } catch (error) { notify(error.message, true); setWorking(false); }
  }
  async function verifyOtp(event) {
    event.preventDefault(); setWorking(true);
    const otp = String(formObject(event.currentTarget).otp || '').trim();
    try {
      await neonAuth('email-otp/verify-email', { body: { email: awaitingOtp.email, otp } });
      await neonAuth('sign-in/email', { body: { email: awaitingOtp.email, password: awaitingOtp.password } });
      const current = await neonAuth('get-session', { method: 'GET' });
      if (!current?.user?.emailVerified) throw new Error('Email verified, but Neon Auth did not start a verified session. Sign in again.');
      await finishNeonFlow(awaitingOtp.email);
      setAwaitingOtp(null);
      if (invite) history.replaceState({}, '', '/');
      await onComplete(); notify(mode === 'signup' ? 'Workspace created. Add your first employee.' : mode === 'join' ? 'Invitation accepted.' : 'You’re signed in.');
    } catch (error) { notify(error.message, true); setWorking(false); }
  }
  async function resendOtp() {
    try { await neonAuth('email-otp/send-verification-otp', { body: { email: awaitingOtp.email, type: 'email-verification' } }); notify('Sent a new code.'); }
    catch (error) { notify(error.message, true); }
  }
  async function acceptExisting() {
    setWorking(true);
    try { await api('/api/invitations/accept', { method: 'POST', body: JSON.stringify({ token: invite }) }); history.replaceState({}, '', '/'); await onComplete(); notify('Invitation accepted.'); }
    catch (error) { notify(error.message, true); setWorking(false); }
  }
  const title = awaitingOtp ? 'Check your email' : invite ? 'Accept your invitation' : mode === 'signup' ? 'Create your workspace' : 'Welcome back';
  const copy = awaitingOtp ? `Enter the verification code we sent to ${awaitingOtp.email}.` : invite ? 'Join your team workspace. Use a password of at least 12 characters.' : mode === 'signup' ? 'Start with one role, one scenario, and a clear approval boundary.' : 'Sign in to see what your AI team has been doing.';
  const label = invite ? mode === 'login' ? 'Sign in and join' : 'Create account and join' : mode === 'signup' ? 'Create workspace' : 'Sign in';
  return <main className="auth-shell"><section className="auth-story"><Brand/><div className="story-content"><div className="eyebrow">A team with a memory</div><h1>Good work keeps its context.</h1><p>Give every AI employee a role, a desk, and a way to prove the work is right before it goes live.</p><div className="story-runway"><span className="runway-pill"><b>1</b> Define the role</span><span className="runway-arrow">→</span><span className="runway-pill"><b>2</b> Run probation</span><span className="runway-arrow">→</span><span className="runway-pill"><b>3</b> Work together</span></div></div><div className="story-foot">POLICY FIRST · EVIDENCE ALWAYS</div></section><section className="auth-panel"><div className="auth-box"><div className="eyebrow">{awaitingOtp ? 'VERIFY EMAIL' : invite ? 'TEAM INVITATION' : mode === 'signup' ? 'SETUP' : 'SIGN IN'}</div><h2>{title}</h2><p>{copy}</p>{awaitingOtp ? <form onSubmit={verifyOtp} className="form-grid"><Field label="Verification code" name="otp" inputMode="numeric" autoComplete="one-time-code"/><div className="field full"><Button type="submit" kind="btn-primary" disabled={working}>Verify →</Button></div><button type="button" className="auth-switch" onClick={resendOtp} disabled={working}>Resend code</button><button type="button" className="auth-switch" onClick={() => setAwaitingOtp(null)} disabled={working}>Use a different email</button></form> : <>{!invite && <div className="auth-tabs"><button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Sign in</button><button type="button" className={mode === 'signup' ? 'active' : ''} onClick={() => setMode('signup')}>Create workspace</button></div>}{invite && !signedIn && <button type="button" className="auth-switch" onClick={() => setMode(mode === 'join' ? 'login' : 'join')}>{mode === 'join' ? 'Already have an account? Sign in' : 'Create an account to join'}</button>}{invite && signedIn ? <Button kind="btn-primary" onClick={acceptExisting} disabled={working}>Accept with {signedIn.email}</Button> : <form onSubmit={submit} className="form-grid">{(mode === 'signup' || mode === 'join') && <Field label="Your name" name="name" autoComplete="name"/>}{mode === 'signup' && <Field label="Organization" name="organization" autoComplete="organization"/>}<Field label="Work email" name="email" type="email" autoComplete="email"/><Field label="Password" name="password" type="password" minLength={mode === 'login' ? 1 : 12} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} hint={mode === 'login' ? '' : 'Use 12 characters or more.'}/><div className="field full"><Button type="submit" kind="btn-primary" disabled={working}>{label} →</Button></div></form>}</>}</div></section></main>;
}
