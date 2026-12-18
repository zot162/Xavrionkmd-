import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, X } from 'lucide-react';
import { apiRequest, setAuthToken } from '../services/api';
import type { AuthUser } from '../types/saas';
import { BrandLogo } from './BrandLogo';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'CLAIM_ADMIN' | 'OTP' | 'MFA'>('LOGIN');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState('');
  const [sandboxOtpPreview, setSandboxOtpPreview] = useState<string | null>(null);
  const [bootstrapInfo, setBootstrapInfo] = useState<{ superAdminEmail: string; superAdminClaimed: boolean } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (open) {
      apiRequest<{ superAdminEmail: string; superAdminClaimed: boolean }>('/api/auth/bootstrap-status')
        .then(setBootstrapInfo)
        .catch(() => {});
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (mode === 'LOGIN') {
        const res = await apiRequest<{
          token?: string;
          user: AuthUser;
          mfaRequired?: boolean;
          mfaChallengeToken?: string;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (res.mfaRequired && res.mfaChallengeToken) {
          setMfaChallengeToken(res.mfaChallengeToken);
          setMfaCode('');
          setMode('MFA');
          return;
        }
        if (res.token) {
          setAuthToken(res.token);
        }
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'MFA') {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login-mfa', {
          method: 'POST',
          body: JSON.stringify({ mfaChallengeToken, code: mfaCode.trim() }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
        setMode('LOGIN');
        onClose();
      } else if (mode === 'REGISTER') {
        const res = await apiRequest<{
          token: string;
          user: AuthUser;
          otpVerificationRequired: boolean;
          sandboxOtpPreview?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, name, password }),
        });
        setAuthToken(res.token);
        if (res.otpVerificationRequired) {
          setSandboxOtpPreview(res.sandboxOtpPreview || null);
          setMode('OTP');
        } else {
          onAuthenticated(res.user);
          onClose();
        }
      } else if (mode === 'OTP') {
        const res = await apiRequest<{ verified: boolean; user: AuthUser }>('/api/auth/verify-otp', {
          method: 'POST',
          body: JSON.stringify({ otp }),
        });
        onAuthenticated(res.user);
        onClose();
      } else if (mode === 'CLAIM_ADMIN') {
        const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/claim-super-admin', {
          method: 'POST',
          body: JSON.stringify({
            email: email || bootstrapInfo?.superAdminEmail,
            password,
            name: name || 'Super Admin',
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-[#0D111A] border border-slate-800/90 rounded-xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-2">
            <BrandLogo compact />
            <h2 id="auth-modal-title" className="font-display text-lg font-semibold text-white">
              {mode === 'LOGIN'
                ? 'Sign In to XAVRIONKMD'
                : mode === 'MFA'
                ? 'Two-Factor Verification'
                : mode === 'REGISTER'
                ? 'Create Trading Account'
                : mode === 'OTP'
                ? 'Verify Email OTP'
                : 'Claim Super Admin Access'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="p-1.5 text-slate-400 hover:text-white rounded-md self-start"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode !== 'OTP' && mode !== 'MFA' && (
          <div className="flex items-center gap-1 p-1 bg-[#070A10] rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode('LOGIN');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'LOGIN' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('REGISTER');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mode === 'REGISTER' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Register
            </button>
            {bootstrapInfo && !bootstrapInfo.superAdminClaimed && (
              <button
                type="button"
                onClick={() => {
                  setMode('CLAIM_ADMIN');
                  setEmail(bootstrapInfo.superAdminEmail);
                  setError('');
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'CLAIM_ADMIN' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Claim Admin
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'CLAIM_ADMIN' && (
            <div className="p-3 rounded-lg bg-indigo-950/40 border border-indigo-800/60 text-xs text-indigo-200 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-indigo-400" />
              <span>
                First-run Super Admin setup for <strong>{bootstrapInfo?.superAdminEmail}</strong>. Set your root password below; this claim locks permanently once completed.
              </span>
            </div>
          )}

          {mode === 'MFA' ? (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-indigo-950/35 border border-indigo-800/50 text-xs text-slate-300 flex items-start gap-2">
                <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-indigo-400" />
                <span>
                  Enter the 6-digit TOTP code from your authenticator app, or one of your one-time backup recovery codes.
                </span>
              </div>
              <div>
                <label htmlFor="mfa-input" className="block text-xs text-slate-400 mb-1">
                  Authenticator / Recovery Code
                </label>
                <input
                  id="mfa-input"
                  type="text"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="6-digit TOTP or recovery code"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setError('');
                }}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                ← Back to password sign in
              </button>
            </div>
          ) : mode === 'OTP' ? (
            <div className="space-y-3">
              <p className="text-xs text-slate-300">
                Enter the 6-digit verification OTP sent to your email.
                {sandboxOtpPreview && (
                  <span className="block mt-1 font-mono text-indigo-300">
                    Sandbox OTP Preview: {sandboxOtpPreview}
                  </span>
                )}
              </p>
              <div>
                <label htmlFor="otp-input" className="block text-xs text-slate-400 mb-1">
                  Verification OTP
                </label>
                <input
                  id="otp-input"
                  type="text"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="6-digit OTP"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          ) : (
            <>
              {(mode === 'REGISTER' || mode === 'CLAIM_ADMIN') && (
                <div>
                  <label htmlFor="auth-name" className="block text-xs text-slate-400 mb-1">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required={mode === 'REGISTER'}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Trader Name"
                    className="w-full px-3 py-2 text-sm bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs text-slate-400 mb-1">
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  readOnly={mode === 'CLAIM_ADMIN'}
                  className="w-full px-3 py-2 text-sm bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs text-slate-400 mb-1">
                  Password (8+ characters)
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter secure password"
                  className="w-full px-3 py-2 text-sm bg-[#070A10] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 text-sm font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg transition-colors"
          >
            {loading
              ? 'Processing...'
              : mode === 'LOGIN'
              ? 'Sign In'
              : mode === 'MFA'
              ? 'Verify & Sign In'
              : mode === 'REGISTER'
              ? 'Create Account'
              : mode === 'OTP'
              ? 'Verify OTP'
              : 'Claim Super Admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
