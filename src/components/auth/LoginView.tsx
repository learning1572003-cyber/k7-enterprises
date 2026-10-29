import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { Badge } from '../common/Badge';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Building,
  UserCheck,
  Store,
  Truck,
  ArrowRight,
  Loader2
} from 'lucide-react';

interface LoginViewProps {
  onSuccess?: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onSuccess }) => {
  const { login, forgotPassword, allUsers } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Forgot password modal
  const [isForgotModalOpen, setIsForgotModalOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [isResetLoading, setIsResetLoading] = useState(false);
  const [resetStatus, setResetStatus] = useState<{ type: 'idle' | 'success' | 'error'; message?: string }>({ type: 'idle' });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!email || !password) {
      setErrorMessage('Please enter both email address and password.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await login(email.trim(), password, rememberMe);
      if (!res.success) {
        setErrorMessage(res.message || 'Authentication failed. Please verify credentials.');
      } else {
        setSuccessMessage('Authentication successful. Redirecting to workspace...');
        if (onSuccess) {
          onSuccess();
        }
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Network error during authentication.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleQuickSelect = (userEmail: string) => {
    setEmail(userEmail);
    setPassword('K7Enterprise@2026');
    setErrorMessage('');
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmail) {
      setResetStatus({ type: 'error', message: 'Please enter your registered email address.' });
      return;
    }

    setIsResetLoading(true);
    setResetStatus({ type: 'idle' });

    try {
      const res = await forgotPassword(resetEmail.trim());
      if (res.success) {
        setResetStatus({ type: 'success', message: res.message || 'Password reset link sent to your email.' });
      } else {
        setResetStatus({ type: 'error', message: res.message || 'Failed to send password reset.' });
      }
    } catch (err: any) {
      setResetStatus({ type: 'error', message: err.message || 'Failed to connect to authentication server.' });
    } finally {
      setIsResetLoading(false);
    }
  };

  const rolePills = [
    { role: 'admin', label: 'Admin', email: 'admin@k7enterprise.in', icon: ShieldCheck, color: 'text-brand' },
    { role: 'distributor', label: 'Operations', email: 'operations@k7enterprise.in', icon: UserCheck, color: 'text-indigo-600' },
    { role: 'sales_rep', label: 'Sales Officer', email: 'sales@k7enterprise.in', icon: Store, color: 'text-emerald-600' },
    { role: 'retailer', label: 'Retailer', email: 'retailer@k7enterprise.in', icon: Store, color: 'text-amber-600' },
    { role: 'delivery', label: 'Delivery Staff', email: 'delivery@k7enterprise.in', icon: Truck, color: 'text-sky-600' }
  ];

  return (
    <div className="min-h-screen w-full bg-slate-100 flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8">
      {/* Brand Header */}
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-brand text-white font-black text-2xl tracking-wider shadow-md mb-1">
            K7
          </div>
          <h1 className="text-2xl font-bold text-ink-primary tracking-tight">K7 ENTERPRISES</h1>
          <p className="text-xs font-medium text-ink-secondary">
            Aachi Masala Authorized Distributor — Thoothukudi, Tamil Nadu
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-white rounded-xl border border-divider shadow-enterprise-md p-6 sm:p-8 space-y-5">
          <div className="border-b border-divider pb-3">
            <h2 className="text-base font-bold text-ink-primary">Sign In to Business Portal</h2>
            <p className="text-xs text-ink-secondary mt-0.5">
              Enter your authorized staff or retailer credentials to continue.
            </p>
          </div>

          {/* Alert Messages */}
          {errorMessage && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed font-medium">{errorMessage}</div>
            </div>
          )}

          {successMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed font-medium">{successMessage}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 text-xs">
            {/* Email Field */}
            <div className="space-y-1.5">
              <label className="block font-semibold text-ink-primary">
                Email Address or Phone *
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-ink-muted absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="e.g. admin@k7enterprise.in"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-white border border-divider rounded-md text-xs text-ink-primary focus:outline-none focus:ring-1 focus:ring-brand focus:border-brand"
                />
              </div>
            </div>

            {/* Password Field with Toggle */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block font-semibold text-ink-primary">Password *</label>
                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(email);
                    setResetStatus({ type: 'idle' });
                    setIsForgotModalOpen(true);
                  }}
                  className="text-[11px] font-medium text-brand hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-ink-muted absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full pl-9 pr-10 py-2 bg-white border border-divider rounded-md text-xs text-ink-primary focus:outline-none focus:ring-1 focus:ring-brand focus:border-brand font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-ink-muted hover:text-ink-secondary"
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Remember Me */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-ink-secondary select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e => setRememberMe(e.target.checked)}
                  className="rounded border-divider text-brand focus:ring-brand"
                />
                <span>Keep me signed in on this device</span>
              </label>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-2.5 px-4 bg-brand text-white font-bold rounded-md hover:bg-brand-hover shadow-sm transition-all duration-150 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed mt-2"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying Credentials...</span>
                </>
              ) : (
                <>
                  <span>Sign In to Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Role Quick Selector for Testing & Onboarding */}
          <div className="pt-4 border-t border-divider space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">
                Quick Role Credentials (5 Enterprise Roles)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px]">
              {rolePills.map(item => (
                <button
                  key={item.role}
                  type="button"
                  onClick={() => handleQuickSelect(item.email)}
                  className="p-1.5 rounded border border-divider bg-slate-50 hover:bg-slate-100 text-left transition-colors flex items-center gap-1.5 group"
                >
                  <item.icon className={`w-3.5 h-3.5 ${item.color} shrink-0`} />
                  <span className="font-semibold text-ink-primary truncate group-hover:text-brand">
                    {item.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Security Footer */}
        <div className="text-center text-[11px] text-ink-muted space-y-1">
          <p className="flex items-center justify-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 inline" />
            <span>Encrypted Session • Immutable Double-Entry Audit Trail</span>
          </p>
          <p>K7 Enterprises FMCG Distribution System &copy; 2026. All rights reserved.</p>
        </div>
      </div>

      {/* Forgot Password Modal */}
      <Modal
        isOpen={isForgotModalOpen}
        onClose={() => setIsForgotModalOpen(false)}
        title="Reset Account Password"
        subtitle="Enter your registered business email address to receive password instructions"
        maxWidth="md"
      >
        <form onSubmit={handleResetPassword} className="space-y-4 text-xs">
          {resetStatus.type === 'error' && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{resetStatus.message}</span>
            </div>
          )}

          {resetStatus.type === 'success' && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{resetStatus.message}</span>
            </div>
          )}

          <div>
            <label className="block font-semibold text-ink-primary mb-1">
              Registered Email Address *
            </label>
            <input
              type="email"
              required
              value={resetEmail}
              onChange={e => setResetEmail(e.target.value)}
              placeholder="e.g. yourname@k7enterprise.in"
              className="w-full p-2 border border-divider rounded bg-white text-xs"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsForgotModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isResetLoading}
            >
              {isResetLoading ? 'Sending Instructions...' : 'Send Reset Link'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
