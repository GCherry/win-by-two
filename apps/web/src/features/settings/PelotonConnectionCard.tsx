import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatSyncFreshness } from '@wb2/core/domain';
import {
  connectPelotonMutationOptions,
  disconnectPelotonMutationOptions,
  pelotonStatusQueryOptions,
  triggerPelotonSyncMutationOptions,
} from '@wb2/core/hooks';
import type { PelotonConnectionStatus, PelotonErrorCode } from '@wb2/core/types';
import { Clock, History, KeyRound, Link2, RefreshCw, Unlink } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { wb2Client } from '../../app/providers.js';

type ConnectTab = 'password' | 'token';

function badgeForPeloton(status: PelotonConnectionStatus): { label: string; className: string } {
  if (status.state === 'connected') {
    return { label: 'Connected', className: 'bg-ok-soft text-ok' };
  }
  if (status.state === 'syncing') {
    return { label: 'Syncing…', className: 'bg-accent-2-soft text-accent-2' };
  }
  if (status.state === 'needs-reconnect') {
    return { label: 'Reconnect Needed', className: 'bg-danger-soft text-danger' };
  }
  if (status.state === 'error') {
    return { label: 'Sync Error', className: 'bg-danger-soft text-danger' };
  }
  return { label: 'Disconnected', className: 'bg-surface-2 text-muted' };
}

function readPelotonErrorCode(err: unknown): PelotonErrorCode | null {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code as PelotonErrorCode;
  }
  return null;
}

const FALLBACK_STATUS: PelotonConnectionStatus = {
  source: 'peloton',
  label: 'Peloton',
  state: 'disconnected',
  lastSyncedAt: null,
  lastAttemptAt: null,
  expiresAt: null,
  hasRefreshToken: false,
  expiringSoon: false,
  cachedWorkoutsCount: 0,
  errorCode: null,
  detail: 'Not connected yet',
};

export function PelotonConnectionCard() {
  const queryClient = useQueryClient();
  const statusQuery = useQuery(pelotonStatusQueryOptions(wb2Client));
  const status = statusQuery.data ?? FALLBACK_STATUS;
  const badge = badgeForPeloton(status);

  const [showConnectForm, setShowConnectForm] = useState(false);
  const [tab, setTab] = useState<ConnectTab>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [tokenKind, setTokenKind] = useState<'refresh_token' | 'access_token'>('refresh_token');
  const [formError, setFormError] = useState<string | null>(null);
  const [lastErrorCode, setLastErrorCode] = useState<PelotonErrorCode | null>(null);

  const connectMutation = useMutation(
    connectPelotonMutationOptions(wb2Client, queryClient, {
      onSuccess: () => {
        setFormError(null);
        setLastErrorCode(null);
        setUsername('');
        setPassword('');
        setToken('');
        setShowConnectForm(false);
      },
      onError: (err) => {
        setLastErrorCode(readPelotonErrorCode(err));
        setFormError(err instanceof Error ? err.message : 'Unable to connect to Peloton.');
      },
    }),
  );

  const disconnectMutation = useMutation(
    disconnectPelotonMutationOptions(wb2Client, queryClient, {
      onSuccess: () => {
        setFormError(null);
        setLastErrorCode(null);
      },
    }),
  );

  const syncMutation = useMutation(
    triggerPelotonSyncMutationOptions(wb2Client, queryClient, {
      onError: (err) => {
        setLastErrorCode(readPelotonErrorCode(err));
        setFormError(err instanceof Error ? err.message : 'Peloton sync failed.');
      },
    }),
  );

  const isConnectedOrErrored = status.state !== 'disconnected';
  const isSyncBusy = syncMutation.isPending || status.state === 'syncing';
  const isFormVisible = showConnectForm || !isConnectedOrErrored;
  const isMfaPrompt = lastErrorCode === 'mfa_required' || status.errorCode === 'mfa_required';

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (tab === 'password') {
      const submittedUser = username.trim();
      const submittedPassword = password;
      // Clear password field from React state synchronously before issuing the Auth0 request.
      setPassword('');
      if (!submittedUser || !submittedPassword) {
        setFormError('Email/username and password are required.');
        return;
      }
      connectMutation.mutate({
        mode: 'password',
        username: submittedUser,
        password: submittedPassword,
      });
      return;
    }

    const submittedToken = token.trim();
    if (!submittedToken) {
      setFormError('Paste a non-empty Peloton token.');
      return;
    }
    setToken('');
    connectMutation.mutate({
      mode: 'token',
      token: submittedToken,
      tokenKind,
    });
  };

  return (
    <div
      data-testid="peloton-connection-card"
      className="rounded-xl border border-line bg-bg p-4 space-y-4"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-ink">Peloton</h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-surface-2 text-muted">
              Enrichment Sidecar
            </span>
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${badge.className}`}>
              {badge.label}
            </span>
          </div>
          <p className="text-xs text-muted">
            Opt-in sidecar that enriches Health Connect-synced sessions with output, cadence,
            resistance, HR zones, and class metadata, and surfaces unmatched workouts. Your
            password is never stored.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted pt-0.5">
            <span>Last synced: {formatSyncFreshness(status.lastSyncedAt)}</span>
            <span className="num">{status.cachedWorkoutsCount} cached workout(s)</span>
            {status.state === 'connected' && !status.hasRefreshToken && (
              <span className="inline-flex items-center gap-1 text-accent-2 font-semibold">
                <Clock className="w-3 h-3" aria-hidden="true" />
                Bearer token only{status.expiringSoon ? ' — expiring soon' : ''}
              </span>
            )}
          </div>
          {status.state === 'needs-reconnect' && status.detail && (
            <p className="text-xs font-semibold text-danger pt-0.5">{status.detail}</p>
          )}
          {status.state === 'error' && status.detail && (
            <p className="text-xs font-semibold text-danger pt-0.5">{status.detail}</p>
          )}
        </div>

        {isConnectedOrErrored && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {status.state === 'needs-reconnect' ? (
              <button
                type="button"
                onClick={() => setShowConnectForm(true)}
                className="min-h-8 px-3 py-1 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reconnect</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSyncBusy}
                  onClick={() => syncMutation.mutate({ mode: 'default' })}
                  className="min-h-8 px-3 py-1 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isSyncBusy ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isSyncBusy ? 'Syncing…' : 'Sync Now'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncBusy}
                  onClick={() => syncMutation.mutate({ mode: 'full' })}
                  className="min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
                >
                  <History className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Full Backfill</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowConnectForm((prev) => !prev)}
                  className="min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2"
                >
                  <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{showConnectForm ? 'Hide Form' : 'Reconnect'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={disconnectMutation.isPending}
              onClick={() => disconnectMutation.mutate()}
              className="min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-danger-soft hover:text-danger disabled:opacity-50"
            >
              <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>

      {isFormVisible && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-line bg-surface p-4 space-y-3">
          <div
            role="tablist"
            aria-label="Peloton connection method"
            className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'password'}
              onClick={() => {
                setTab('password');
                setFormError(null);
              }}
              className={`min-h-7 px-3 py-1 rounded-lg text-xs transition ${
                tab === 'password'
                  ? 'bg-accent text-accent-ink font-bold'
                  : 'text-muted hover:text-ink font-medium'
              }`}
            >
              Email / Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'token'}
              onClick={() => {
                setTab('token');
                setFormError(null);
              }}
              className={`min-h-7 px-3 py-1 rounded-lg text-xs transition ${
                tab === 'token'
                  ? 'bg-accent text-accent-ink font-bold'
                  : 'text-muted hover:text-ink font-medium'
              }`}
            >
              Paste Token
            </button>
          </div>

          {tab === 'password' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold text-muted">Email or Username</span>
                <input
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full min-h-9 rounded-lg border border-line-strong bg-bg px-3 text-xs text-ink"
                  placeholder="you@example.com"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold text-muted">Password (one-time)</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-9 rounded-lg border border-line-strong bg-bg px-3 text-xs text-ink"
                  placeholder="Sent once, never saved"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 text-ink">
                  <input
                    type="radio"
                    name="peloton-token-kind"
                    checked={tokenKind === 'refresh_token'}
                    onChange={() => setTokenKind('refresh_token')}
                  />
                  <span>Refresh token (recommended)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-ink">
                  <input
                    type="radio"
                    name="peloton-token-kind"
                    checked={tokenKind === 'access_token'}
                    onChange={() => setTokenKind('access_token')}
                  />
                  <span>Bearer access token</span>
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold text-muted">Peloton Token</span>
                <textarea
                  rows={2}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full rounded-lg border border-line-strong bg-bg px-3 py-2 text-xs text-ink font-mono"
                  placeholder={
                    tokenKind === 'refresh_token'
                      ? 'Paste refresh_token from auth.onepeloton.com'
                      : 'Paste Bearer access_token (expires periodically)'
                  }
                />
              </label>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-line bg-danger-soft px-3 py-2 text-xs text-ink flex flex-wrap items-center justify-between gap-2"
            >
              <span>{formError}</span>
              {isMfaPrompt && tab === 'password' && (
                <button
                  type="button"
                  onClick={() => {
                    setTab('token');
                    setFormError(null);
                  }}
                  className="min-h-7 px-2.5 py-0.5 rounded-lg bg-accent text-accent-ink font-bold text-[11px]"
                >
                  Switch to Paste Token
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={connectMutation.isPending}
              className="min-h-8 px-3.5 py-1 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{connectMutation.isPending ? 'Connecting…' : 'Connect Peloton'}</span>
            </button>
            <span className="text-[11px] text-muted">
              Tokens stay local in SQLite and are scrubbed from backups.
            </span>
          </div>
        </form>
      )}
    </div>
  );
}
