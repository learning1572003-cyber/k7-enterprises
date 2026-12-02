import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../common/Button';
import {
  MailCheck,
  Clock,
  ShieldX,
  Ban,
  RefreshCw,
  Send,
  LogOut,
  CheckCircle2,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';

export const AccountStatusView: React.FC = () => {
  const {
    currentUser,
    accessState,
    verificationNotice,
    clearVerificationNotice,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout
  } = useAuth();

  const [isResending, setIsResending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const displayedFeedback = feedback || verificationNotice;

  const handleResend = async () => {
    setIsResending(true);
    setFeedback(null);
    clearVerificationNotice();
    try {
      const res = await resendVerificationEmail();
      setFeedback({ type: res.success ? 'success' : 'error', message: res.message });
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to resend verification email.' });
    } finally {
      setIsResending(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setFeedback(null);
    clearVerificationNotice();
    try {
      const res = await refreshVerificationStatus();
      if (!res.success) {
        setFeedback({ type: 'error', message: res.message || 'Could not check verification status.' });
      } else if (accessState === 'BLOCKED_UNVERIFIED' && !res.verified) {
        setFeedback({
          type: 'error',
          message: 'Email is not verified yet. Please open the link in your inbox (or spam folder), then refresh again.'
        });
      } else {
        setFeedback({ type: 'success', message: 'Verification and account status refreshed.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Could not refresh status.' });
    } finally {
      setIsRefreshing(false);
    }
  };

  const config = (() => {
    switch (accessState) {
      case 'BLOCKED_UNVERIFIED':
        return {
          icon: MailCheck,
          iconBg: 'bg-amber-100 text-amber-700',
          badge: 'Email Verification Required',
          badgeStyle: 'bg-amber-50 text-amber-800 border-amber-200',
          title: 'Verify Your Email Address',
          description: `A verification link has been sent to ${currentUser.email}. Email verification is required before an administrator can review and approve your account.`
        };
      case 'BLOCKED_PENDING':
        return {
          icon: Clock,
          iconBg: 'bg-sky-100 text-sky-700',
          badge: 'Pending Administrator Approval',
          badgeStyle: 'bg-sky-50 text-sky-800 border-sky-200',
          title: 'Awaiting Account Approval',
          description: 'Your email address is verified. Your account is now in the queue for review and role assignment by the Main Administrator or an Authorized Delegate.'
        };
      case 'BLOCKED_REJECTED':
        return {
          icon: ShieldX,
          iconBg: 'bg-rose-100 text-rose-700',
          badge: 'Registration Rejected',
          badgeStyle: 'bg-rose-50 text-rose-800 border-rose-200',
          title: 'Account Registration Declined',
          description: currentUser.rejectionReason
            ? `Your registration request was declined: "${currentUser.rejectionReason}". Please contact K7 Enterprises administration for assistance.`
            : 'Your registration request was declined by an administrator. Please contact K7 Enterprises administration for assistance.'
        };
      case 'BLOCKED_SUSPENDED':
      default:
        return {
          icon: Ban,
          iconBg: 'bg-rose-100 text-rose-700',
          badge: 'Account Suspended',
          badgeStyle: 'bg-rose-50 text-rose-800 border-rose-200',
          title: 'Access Suspended',
          description: 'Your account access has been suspended by an administrator. All business modules are restricted until your account is reactivated.'
        };
    }
  })();

  const StatusIcon = config.icon;

  return (
    <div className="min-h-screen w-full bg-slate-100 flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-brand text-white font-black text-xl tracking-wider shadow-md">
            K7
          </div>
          <h1 className="text-xl font-bold text-ink-primary tracking-tight">K7 ENTERPRISES</h1>
        </div>

        <div className="bg-white rounded-xl border border-divider shadow-enterprise-md p-6 sm:p-8 space-y-5 text-center">
          <div className={`w-14 h-14 rounded-full ${config.iconBg} flex items-center justify-center mx-auto`}>
            <StatusIcon className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${config.badgeStyle}`}>
              {config.badge}
            </span>
            <h2 className="text-lg font-bold text-ink-primary">{config.title}</h2>
            <p className="text-xs text-ink-secondary leading-relaxed">{config.description}</p>
          </div>

          <div className="bg-slate-50 border border-divider rounded-lg p-3 text-left text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-ink-muted">Name:</span>
              <span className="font-semibold text-ink-primary">{currentUser.name}</span>
            </div>
            {currentUser.username && (
              <div className="flex justify-between">
                <span className="text-ink-muted">Username:</span>
                <span className="font-mono text-ink-primary">@{currentUser.username}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-ink-muted">Email:</span>
              <span className="font-medium text-ink-primary">{currentUser.email}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Account Status:</span>
              <span className="font-bold text-ink-primary">{currentUser.status}</span>
            </div>
          </div>

          {displayedFeedback && (
            <div
              className={`p-3 rounded-lg text-xs flex items-start gap-2 text-left border ${
                displayedFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {displayedFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <span>{displayedFeedback.message}</span>
            </div>
          )}

          <div className="space-y-2 pt-2">
            {accessState === 'BLOCKED_UNVERIFIED' && (
              <Button
                variant="primary"
                size="sm"
                icon={Send}
                isLoading={isResending}
                disabled={isResending || isRefreshing}
                onClick={handleResend}
                className="w-full"
              >
                {isResending ? 'Sending Verification Email...' : 'Resend Verification Email'}
              </Button>
            )}

            {(accessState === 'BLOCKED_UNVERIFIED' || accessState === 'BLOCKED_PENDING') && (
              <Button
                variant="secondary"
                size="sm"
                icon={RefreshCw}
                isLoading={isRefreshing}
                disabled={isResending || isRefreshing}
                onClick={handleRefresh}
                className="w-full"
              >
                {isRefreshing ? 'Checking Status...' : 'Refresh Account Status'}
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              icon={LogOut}
              onClick={logout}
              className="w-full"
            >
              Sign Out
            </Button>
          </div>
        </div>

        <p className="text-center text-[11px] text-ink-muted flex items-center justify-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Access gated by K7 Enterprises Security Policy</span>
        </p>
      </div>
    </div>
  );
};
