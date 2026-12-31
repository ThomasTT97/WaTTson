import React, { useState, useEffect, useCallback } from 'react';
import {
  Send,
  Link2,
  Unlink,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  Radio,
  Globe,
  MessageSquare
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  TelegramStatusSnapshot,
  TelegramLinkMetadata,
  requestTelegramPairingCode,
  unlinkTelegramAccount,
  sendTelegramTestMessage,
  setTelegramTransportMode
} from '../services/telegramService';

interface TelegramSettingsPanelProps {
  currentUser: User | null;
  status: TelegramStatusSnapshot | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onLinkConfirmed: (link: TelegramLinkMetadata) => Promise<void>;
  onUnlinked: () => Promise<void>;
  onSyncNow: () => Promise<void>;
}

const formatRelative = (ts: number | null | undefined): string => {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export const TelegramSettingsPanel: React.FC<TelegramSettingsPanelProps> = ({
  currentUser,
  status,
  loading,
  error,
  onRefresh,
  onLinkConfirmed,
  onUnlinked,
  onSyncNow
}) => {
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [webhookInput, setWebhookInput] = useState(() =>
    typeof window !== 'undefined' ? `${window.location.origin}/api/telegram/webhook` : ''
  );

  // Auto-poll while waiting for pairing confirmation in Telegram
  useEffect(() => {
    if (!currentUser || !status?.pendingPairing || status.linked) return;
    const timer = setInterval(() => {
      onRefresh().catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [currentUser, status?.pendingPairing?.code, status?.linked, onRefresh]);

  // Persist newly detected Telegram link metadata to Firestore
  useEffect(() => {
    if (status?.linked && status.link) {
      onLinkConfirmed(status.link).catch(() => {});
    }
  }, [status?.linked, status?.link?.chatId, onLinkConfirmed]);

  const clearFeedback = () => {
    setActionError(null);
    setActionNotice(null);
  };

  const handleGenerateCode = useCallback(async () => {
    clearFeedback();
    setActionBusy('pair');
    try {
      await requestTelegramPairingCode();
      await onRefresh();
      setActionNotice('Pairing code ready. Open Telegram and press Start, or send the code.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not generate pairing code.');
    } finally {
      setActionBusy(null);
    }
  }, [onRefresh]);

  const handleTogglePolling = useCallback(async () => {
    clearFeedback();
    setActionBusy('mode');
    try {
      const nextMode = status?.pollingActive ? 'off' : 'polling';
      await setTelegramTransportMode(nextMode);
      await onRefresh();
      setActionNotice(
        nextMode === 'polling'
          ? 'Live polling enabled. waTTson will now listen for Telegram messages directly.'
          : 'Live polling stopped.'
      );
    } catch (err: any) {
      setActionError(err?.message || 'Could not switch Telegram connection mode.');
    } finally {
      setActionBusy(null);
    }
  }, [status?.pollingActive, onRefresh]);

  const handleRegisterWebhook = useCallback(async () => {
    clearFeedback();
    setActionBusy('webhook');
    try {
      await setTelegramTransportMode('webhook', webhookInput.trim());
      await onRefresh();
      setActionNotice('Webhook registered with Telegram.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not register Telegram webhook.');
    } finally {
      setActionBusy(null);
    }
  }, [webhookInput, onRefresh]);

  const handleDisableWebhook = useCallback(async () => {
    clearFeedback();
    setActionBusy('webhook-off');
    try {
      await setTelegramTransportMode('off');
      await onRefresh();
      setActionNotice('Webhook disabled.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not disable Telegram webhook.');
    } finally {
      setActionBusy(null);
    }
  }, [onRefresh]);

  const handleSendTest = useCallback(async () => {
    clearFeedback();
    setActionBusy('test');
    try {
      await sendTelegramTestMessage();
      setActionNotice('Test message sent to your Telegram chat.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not send test message.');
    } finally {
      setActionBusy(null);
    }
  }, []);

  const handleUnlink = useCallback(async () => {
    clearFeedback();
    setActionBusy('unlink');
    try {
      await unlinkTelegramAccount();
      await onUnlinked();
      await onRefresh();
      setActionNotice('Telegram account unlinked.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not unlink Telegram.');
    } finally {
      setActionBusy(null);
    }
  }, [onUnlinked, onRefresh]);

  const handleSyncContext = useCallback(async () => {
    clearFeedback();
    setActionBusy('sync');
    try {
      await onSyncNow();
      await onRefresh();
      setActionNotice('Training context & chat synced with Telegram.');
    } catch (err: any) {
      setActionError(err?.message || 'Could not sync training context.');
    } finally {
      setActionBusy(null);
    }
  }, [onSyncNow, onRefresh]);

  const handleCopyCommand = (code: string) => {
    navigator.clipboard.writeText(`/start ${code}`).then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    });
  };

  if (!currentUser) {
    return (
      <div className="space-y-4 animate-in fade-in duration-200 max-w-2xl">
        <div className="bg-white/[0.02] border border-white/[0.08] rounded-2xl p-5 flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-400 shrink-0">
            <Send size={18} />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-sm font-bold text-white">Sign in with Google to Link Telegram</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Telegram linking binds your private chat securely to your waTTson account and syncs your conversations with Cloud Sync. Sign in with Google from the Profile sidebar to get started.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isConfigured = Boolean(status?.configured);
  const isLinked = Boolean(status?.linked && status.link);
  const activeModeLabel = status?.pollingActive
    ? 'Live Polling'
    : status?.mode === 'webhook'
      ? 'Webhook Active'
      : 'Standby';

  return (
    <div className="space-y-4 animate-in fade-in duration-200 max-w-2xl pb-6">
      {/* Status Overview Strip */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06]">
        <div className="p-4 space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">Bot Status</span>
          <p className="text-sm font-bold text-white tracking-tight truncate">
            {loading && !status ? 'Checking...' : isConfigured ? (status?.bot?.username ? `@${status.bot.username}` : 'Configured') : 'Needs Secret'}
          </p>
          <p className="text-[11px] text-slate-400 truncate">
            {isConfigured ? (status?.botError ? 'API check error' : 'Telegram Bot API ready') : 'Set TELEGRAM_BOT_TOKEN'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">Account Link</span>
          <p className="text-sm font-bold text-white tracking-tight truncate">
            {isLinked
              ? (status?.link?.username ? `@${status.link.username}` : status?.link?.firstName || 'Linked')
              : 'Not Linked'}
          </p>
          <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
            {isLinked ? `Context ${formatRelative(status?.contextUpdatedAt)}` : 'Pair via 1-time code'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">Listener Mode</span>
          <p className="text-sm font-bold text-white tracking-tight truncate">{activeModeLabel}</p>
          <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
            {status?.lastUpdateAt ? `Last msg ${formatRelative(status.lastUpdateAt)}` : 'No messages yet'}
          </p>
        </div>
      </div>

      {/* Feedback banners */}
      {(error || actionError || status?.botError || status?.lastPollError || status?.webhookLastError) && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-start gap-2.5 text-xs text-rose-300">
          <AlertCircle size={15} className="text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">
            {actionError || error || status?.botError || status?.lastPollError || `Webhook error from Telegram: ${status?.webhookLastError}`}
          </span>
        </div>
      )}

      {actionNotice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-xs text-emerald-300">
          <CheckCircle2 size={15} className="text-emerald-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{actionNotice}</span>
        </div>
      )}

      {status && status.kvConfigured === false && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertCircle size={15} className="text-amber-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">
            Cloudflare KV storage isn&apos;t bound yet. Create a KV namespace in Cloudflare and bind it as <code className="font-mono text-amber-100">TELEGRAM_KV</code> in <strong>Pages &rarr; Settings &rarr; Bindings</strong>, then redeploy.
          </span>
        </div>
      )}

      {status && status.pollingSupported === false && status.webhookSecretConfigured === false && (
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertCircle size={15} className="text-amber-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">
            Add <code className="font-mono text-amber-100">TELEGRAM_WEBHOOK_SECRET</code> (any long random string) in Cloudflare <strong>Pages &rarr; Settings &rarr; Variables and secrets</strong> and redeploy before registering your webhook.
          </span>
        </div>
      )}

      {/* Step 1: Bot token setup guide when missing */}
      {!isConfigured && (
        <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-400 shrink-0">
                <Send size={15} />
              </div>
              <div>
                <h3 className="text-xs font-bold text-white">Connect Your Telegram Bot</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">Configure your bot token securely on the server.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRefresh()}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin text-sky-400' : 'text-sky-400'} />
              <span>Recheck</span>
            </button>
          </div>

          <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-300 leading-relaxed pt-1">
            <li>Open Telegram, message <strong>@BotFather</strong>, and run <code className="text-sky-300 font-mono">/newbot</code>.</li>
            <li>Copy the HTTP API token BotFather gives you.</li>
            <li>Add it as a server secret named <code className="text-emerald-300 font-mono">TELEGRAM_BOT_TOKEN</code> in <strong>Settings &rarr; Secrets</strong> (and optionally set <code className="text-slate-300 font-mono">TELEGRAM_WEBHOOK_SECRET</code>).</li>
            <li>Click <strong>Recheck</strong> above to enable account pairing.</li>
          </ol>
        </div>
      )}

      {/* Step 2: Pairing / Linked Account Management */}
      {isConfigured && (
        <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                isLinked
                  ? 'bg-emerald-500/15 border-emerald-500/25 text-emerald-400'
                  : 'bg-sky-500/15 border-sky-500/25 text-sky-400'
              }`}>
                {isLinked ? <CheckCircle2 size={15} /> : <Link2 size={15} />}
              </div>
              <div>
                <h3 className="text-xs font-bold text-white">
                  {isLinked ? 'Telegram Connected' : 'Link Your Telegram Chat'}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {isLinked
                    ? `Linked to ${status?.link?.firstName || 'Telegram user'}${status?.link?.username ? ` (@${status.link.username})` : ''}. Messages sync with waTTson Chat.`
                    : 'Generate a one-time pairing code and send it to your bot in Telegram.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onRefresh()}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin text-sky-400' : 'text-sky-400'} />
              <span>Refresh</span>
            </button>
          </div>

          {!isLinked ? (
            <div className="space-y-3 pt-1">
              {status?.pendingPairing ? (
                <div className="p-3.5 rounded-xl bg-sky-500/[0.06] border border-sky-500/20 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 block">One-Time Pairing Command</span>
                      <code className="text-lg font-mono font-bold text-white tracking-wider">
                        /start {status.pendingPairing.code}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyCommand(status.pendingPairing!.code)}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                      <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {status.pendingPairing.deepLink && (
                      <a
                        href={status.pendingPairing.deepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition-colors"
                      >
                        <ExternalLink size={13} />
                        <span>Open in Telegram</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleGenerateCode}
                      disabled={actionBusy === 'pair'}
                      className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
                    >
                      New Code
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Waiting for Telegram confirmation. Make sure <strong>Live Polling</strong> or a <strong>Webhook</strong> is active below so the bot receives your <code className="font-mono text-slate-200">/start</code> message.
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateCode}
                  disabled={actionBusy === 'pair'}
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Link2 size={14} />
                  <span>{actionBusy === 'pair' ? 'Generating...' : 'Generate Pairing Code'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <button
                type="button"
                onClick={handleSendTest}
                disabled={actionBusy !== null}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <MessageSquare size={13} />
                <span>{actionBusy === 'test' ? 'Sending...' : 'Send Test Message'}</span>
              </button>

              <button
                type="button"
                onClick={handleSyncContext}
                disabled={actionBusy !== null}
                className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={13} className={actionBusy === 'sync' ? 'animate-spin' : ''} />
                <span>Sync Context Now</span>
              </button>

              <button
                type="button"
                onClick={handleUnlink}
                disabled={actionBusy !== null}
                className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
              >
                <Unlink size={13} />
                <span>{actionBusy === 'unlink' ? 'Unlinking...' : 'Unlink'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Transport Mode (Polling for preview / Webhook for public HTTPS deployments) */}
      {isConfigured && (
        <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-violet-500/15 border border-violet-500/25 flex items-center justify-center text-violet-400 shrink-0 mt-0.5">
                <Radio size={15} />
              </div>
              <div>
                <h3 className="text-xs font-bold text-white">Live Polling Mode</h3>
                <p className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                  {status?.pollingSupported === false
                    ? 'Not available on serverless Cloudflare Pages—use Webhook Mode below instead.'
                    : 'Best for preview or local testing. The server fetches updates directly from Telegram without needing a public webhook URL.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleTogglePolling}
              disabled={actionBusy !== null || status?.pollingSupported === false}
              aria-label="Toggle Telegram live polling"
              className={`w-12 h-7 rounded-full transition-colors relative shrink-0 disabled:opacity-40 ${
                status?.pollingSupported === false ? 'cursor-not-allowed' : 'cursor-pointer'
              } ${
                status?.pollingActive ? 'bg-emerald-500' : 'bg-white/10'
              }`}
            >
              <div className={`w-5 h-5 rounded-full bg-white absolute top-1 transition-transform ${
                status?.pollingActive ? 'translate-x-6' : 'translate-x-1'
              }`} />
            </button>
          </div>

          <div className="border-t border-white/[0.06] pt-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Globe size={14} className="text-sky-400" />
              <span>Webhook Mode (Published HTTPS App)</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              For an always-on published HTTPS deployment, register this webhook URL with Telegram. Requests are verified with your <code className="font-mono text-slate-300">TELEGRAM_WEBHOOK_SECRET</code> header.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={webhookInput}
                onChange={(e) => setWebhookInput(e.target.value)}
                placeholder="https://wattson-coach.pages.dev/api/telegram/webhook"
                className="flex-1 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-slate-200 placeholder:text-slate-600 outline-none focus:border-sky-500/40"
              />
              <button
                type="button"
                onClick={handleRegisterWebhook}
                disabled={actionBusy !== null || !webhookInput.trim()}
                className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                {actionBusy === 'webhook' ? 'Registering...' : 'Register Webhook'}
              </button>
            </div>
            {status?.webhookUrl && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-[11px] text-emerald-400 font-mono truncate">
                    Active: {status.webhookUrl}
                  </p>
                  <button
                    type="button"
                    onClick={handleDisableWebhook}
                    disabled={actionBusy !== null}
                    className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 cursor-pointer disabled:opacity-50"
                  >
                    {actionBusy === 'webhook-off' ? 'Disabling...' : 'Disable'}
                  </button>
                </div>
                {typeof status.webhookPendingUpdates === 'number' && status.webhookPendingUpdates > 0 && (
                  <p className="text-[11px] text-amber-300 font-mono">
                    Pending updates queued on Telegram: {status.webhookPendingUpdates}
                  </p>
                )}
                {status.webhookLastError && (
                  <p className="text-[11px] text-rose-300">
                    Last Telegram delivery error{status.webhookLastErrorAt ? ` (${formatRelative(status.webhookLastErrorAt)})` : ''}: {status.webhookLastError}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Webhook Origin Mismatch Warning (e.g. viewing AI Studio preview while webhook points to Cloudflare Pages) */}
      {status?.webhookUrl && typeof window !== 'undefined' && (() => {
        try {
          const whOrigin = new URL(status.webhookUrl).origin;
          if (whOrigin !== window.location.origin) {
            return (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertCircle size={15} className="text-amber-400 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  Your active Telegram webhook points to <code className="font-mono text-amber-100">{whOrigin}</code>, but you are currently viewing <code className="font-mono text-amber-100">{window.location.origin}</code>. Changes synced here are NOT sent to that webhook&apos;s storage — open <strong>{whOrigin}</strong> (after deploying) and press <strong>Sync Context Now</strong> there.
                </span>
              </div>
            );
          }
        } catch {}
        return null;
      })()}

      {/* Synced Plan Preview */}
      {isLinked && (
        <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Synced Plan Stored for Telegram
            </span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              {status?.contextUpdatedAt ? formatRelative(status.contextUpdatedAt) : 'Not synced yet'}
            </span>
          </div>
          {status?.contextPlanPreview ? (
            <pre className="text-[11px] leading-relaxed text-slate-300 font-mono whitespace-pre-wrap break-words bg-black/25 border border-white/[0.05] rounded-xl p-3 max-h-48 overflow-y-auto custom-scrollbar">
              {status.contextPlanPreview}
            </pre>
          ) : (
            <p className="text-[11px] text-amber-300/90">
              No upcoming plan is currently stored for Telegram on this server. Click <strong>Sync Context Now</strong> above after your plan loads.
            </p>
          )}
        </div>
      )}

      {/* Quick Commands Guide */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 space-y-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Telegram Commands</span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-300">
          <div><code className="font-mono text-emerald-300">/today</code> — Today&apos;s workout &amp; readiness</div>
          <div><code className="font-mono text-emerald-300">/week</code> — Upcoming weekly schedule</div>
          <div><code className="font-mono text-emerald-300">/clear</code> — Reset chat thread</div>
          <div><code className="font-mono text-emerald-300">/unlink</code> — Disconnect Telegram</div>
        </div>
      </div>
    </div>
  );
};
