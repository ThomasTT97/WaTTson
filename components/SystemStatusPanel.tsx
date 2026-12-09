import React, { useState } from 'react';
import {
  Activity as ActivityIcon,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Cpu,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap
} from 'lucide-react';
import { Activity, IntervalsCredentials, PlannedWorkout, Wellness, AnnualPowerCurve } from '../types';
import { ClientLlmTelemetry, LlmStatusSnapshot } from '../services/geminiService';
import { IntervalsApiTelemetry } from '../services/intervalsService';

interface SystemStatusPanelProps {
  creds: IntervalsCredentials | null;
  activities: Activity[] | null;
  wellnessData: Wellness[];
  powerCurves: AnnualPowerCurve[];
  intervalsPlannedWorkouts: PlannedWorkout[] | null;
  hasCalendarAccess: boolean;
  stravaRestrictedCount: number;
  isSyncingIntervals: boolean;
  syncError: string | null;
  onResyncIntervals: () => void;
  intervalsTelemetry: IntervalsApiTelemetry;
  llmStatus: LlmStatusSnapshot | null;
  llmStatusLoading: boolean;
  llmStatusError: string | null;
  onRefreshLlmStatus: () => void;
  clientLlmTelemetry: ClientLlmTelemetry;
  isCloudSignedIn: boolean;
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedAt: Date | null;
}

const formatRelativeTime = (timestamp: number | null | undefined): string => {
  if (!timestamp) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export const SystemStatusPanel: React.FC<SystemStatusPanelProps> = ({
  creds,
  activities,
  wellnessData,
  powerCurves,
  intervalsPlannedWorkouts,
  hasCalendarAccess,
  stravaRestrictedCount,
  isSyncingIntervals,
  syncError,
  onResyncIntervals,
  intervalsTelemetry,
  llmStatus,
  llmStatusLoading,
  llmStatusError,
  onRefreshLlmStatus,
  clientLlmTelemetry,
  isCloudSignedIn,
  cloudSyncStatus,
  lastSyncedAt
}) => {
  const [intervalsExpanded, setIntervalsExpanded] = useState(false);
  const [llmChainExpanded, setLlmChainExpanded] = useState(false);

  const isDemoMode = creds?.apiKey === 'demo';
  const isIntervalsConnected = Boolean(creds && !syncError);

  const activeLlm = clientLlmTelemetry.lastUsed
    ? {
        providerLabel: clientLlmTelemetry.lastUsed.providerLabel,
        model: clientLlmTelemetry.lastUsed.model,
        displayName: clientLlmTelemetry.lastUsed.displayName,
        latencyMs: clientLlmTelemetry.lastUsed.latencyMs,
        timestamp: clientLlmTelemetry.lastUsed.timestamp,
        fallbackUsed: clientLlmTelemetry.lastUsed.fallbackUsed
      }
    : llmStatus?.lastUsed || null;

  const sortedDates = (activities || [])
    .map(a => a.start_date_local?.split('T')[0])
    .filter((d): d is string => Boolean(d))
    .sort();
  const oldestActivityDate = sortedDates[0];
  const newestActivityDate = sortedDates[sortedDates.length - 1];

  const transportLabel =
    intervalsTelemetry.lastTransport === 'proxy'
      ? 'Proxy (/api/intervals-proxy)'
      : intervalsTelemetry.lastTransport === 'demo'
        ? 'Local Demo Dataset'
        : intervalsTelemetry.lastTransport === 'direct'
          ? 'Direct HTTPS (intervals.icu)'
          : isDemoMode
            ? 'Local Demo Dataset'
            : 'Direct HTTPS (intervals.icu)';

  const readyModelsCount = llmStatus?.readyModels ?? 0;
  const configuredModelsCount = llmStatus?.configuredModels ?? 0;
  const totalModelsCount = llmStatus?.totalModels ?? 0;
  const configuredProvidersCount = llmStatus?.configuredProviders?.length ?? 0;

  const intervalsCompactSummary = syncError
    ? 'Sync error · Expand for details'
    : `${(activities?.length ?? 0).toLocaleString()} sessions · ${
        intervalsTelemetry.lastTransport === 'proxy' ? 'Proxy' : isDemoMode ? 'Demo' : 'Direct'
      }${intervalsTelemetry.lastLatencyMs ? ` · ${intervalsTelemetry.lastLatencyMs}ms` : ''}`;

  const llmCompactSummary = llmStatusError
    ? 'Status error · Expand for details'
    : llmStatus
      ? `${readyModelsCount} / ${totalModelsCount} ready · ${
          activeLlm ? `Active: ${activeLlm.displayName}` : `${configuredProvidersCount} provider${configuredProvidersCount === 1 ? '' : 's'} active`
        }`
      : 'Checking configured LLM providers...';

  return (
    <div className="space-y-4 animate-in fade-in duration-200 pb-6">
      {/* Top 3-column Summary Strip (Always visible) */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06]">
        <div className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <ActivityIcon size={12} className={isIntervalsConnected ? 'text-emerald-400' : 'text-rose-400'} />
            <span>Intervals.icu API</span>
          </div>
          <p className="text-sm font-bold text-white tracking-tight">
            {syncError ? 'Sync Error' : isDemoMode ? 'Demo Mode' : isIntervalsConnected ? 'Connected' : 'Disconnected'}
          </p>
          <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
            {intervalsTelemetry.lastLatencyMs ? `${intervalsTelemetry.lastLatencyMs}ms` : 'Standby'}
            {' · '}
            {intervalsTelemetry.lastTransport === 'proxy' ? 'Via Proxy' : isDemoMode ? 'Local' : 'Direct'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Server size={12} className="text-sky-400" />
            <span>LLM Fallback Chain</span>
          </div>
          <p className="text-sm font-bold text-white tracking-tight font-mono tabular-nums">
            {llmStatus ? `${readyModelsCount} / ${totalModelsCount} Ready` : llmStatusLoading ? 'Checking...' : 'Unavailable'}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums">
            {llmStatus
              ? `${configuredProvidersCount} provider${configuredProvidersCount === 1 ? '' : 's'} · ${configuredModelsCount} configured`
              : 'Querying server endpoints'}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <Cpu size={12} className="text-violet-400" />
            <span>Active / Last LLM</span>
          </div>
          <p className="text-sm font-bold text-white tracking-tight truncate">
            {activeLlm ? activeLlm.displayName : 'Standby (No calls yet)'}
          </p>
          <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
            {activeLlm
              ? `${activeLlm.providerLabel} · ${activeLlm.latencyMs ? `${activeLlm.latencyMs}ms` : 'OK'} · ${formatRelativeTime(activeLlm.timestamp)}`
              : 'Will activate on next AI call'}
          </p>
        </div>
      </div>

      {/* Section 1: Intervals.icu API Insights (Expandable) */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setIntervalsExpanded(prev => !prev)}
            aria-expanded={intervalsExpanded}
            className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left cursor-pointer group focus:outline-none"
          >
            <ChevronDown
              size={15}
              className={`text-slate-400 group-hover:text-white shrink-0 transition-transform duration-200 ${
                intervalsExpanded ? 'rotate-180 text-white' : ''
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-white tracking-tight truncate">
                  Intervals.icu API Insights
                </h3>
                {syncError && (
                  <AlertCircle size={12} className="text-rose-400 shrink-0" />
                )}
              </div>
              <p className={`text-[11px] mt-0.5 font-mono tabular-nums truncate ${syncError ? 'text-rose-300' : 'text-slate-400'}`}>
                {intervalsExpanded
                  ? 'Telemetry transport, synced datasets, and calendar bridge status'
                  : intervalsCompactSummary}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={onResyncIntervals}
            disabled={isSyncingIntervals || !creds}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={isSyncingIntervals ? 'animate-spin text-emerald-400' : 'text-emerald-400'} />
            <span>{isSyncingIntervals ? 'Syncing...' : 'Resync Data'}</span>
          </button>
        </div>

        {intervalsExpanded && (
          <div className="border-t border-white/[0.06]">
            {syncError && (
              <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-start gap-2.5 text-xs text-rose-300">
                <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-400" />
                <span className="leading-relaxed">{syncError}</span>
              </div>
            )}

            <div className="divide-y divide-white/[0.05] text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Connection &amp; Athlete</span>
                <div className="flex items-center gap-2 font-mono tabular-nums text-slate-200 text-right">
                  {isIntervalsConnected ? (
                    <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle size={13} className="text-rose-400 shrink-0" />
                  )}
                  <span>
                    {isDemoMode ? 'Demo Account' : creds?.athleteId ? `Athlete ${creds.athleteId}` : 'Not connected'}
                  </span>
                </div>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Transport Route</span>
                <span className="font-mono text-slate-200 text-right truncate">{transportLabel}</span>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Last API Response</span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {intervalsTelemetry.lastStatus ? `HTTP ${intervalsTelemetry.lastStatus}` : 'Cached'}
                  {intervalsTelemetry.lastLatencyMs ? ` · ${intervalsTelemetry.lastLatencyMs}ms` : ''}
                  {intervalsTelemetry.lastCheckedAt ? ` · ${formatRelativeTime(intervalsTelemetry.lastCheckedAt)}` : ''}
                </span>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Session API Requests</span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {intervalsTelemetry.requestCount} calls · {intervalsTelemetry.proxyFallbackCount} proxy fallbacks · {intervalsTelemetry.rateLimitHits} rate limits
                </span>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Synced Activities</span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {(activities?.length ?? 0).toLocaleString()} sessions
                  {oldestActivityDate && newestActivityDate ? ` (${oldestActivityDate} to ${newestActivityDate})` : ''}
                </span>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Wellness &amp; Power Curves</span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {wellnessData.length.toLocaleString()} wellness days · {powerCurves.length} annual curves
                </span>
              </div>

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400">Two-Way Calendar Sync</span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {hasCalendarAccess
                    ? `Enabled · ${intervalsPlannedWorkouts ? `${intervalsPlannedWorkouts.length} planned events` : 'Checking events'}`
                    : 'Read-only (Demo mode)'}
                </span>
              </div>

              {stravaRestrictedCount > 0 && (
                <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                  <span className="text-amber-300/90">Strava-Restricted Stubs</span>
                  <span className="font-mono tabular-nums text-amber-300 text-right">
                    {stravaRestrictedCount} hidden by Intervals.icu API
                  </span>
                </div>
              )}

              <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <Cloud size={12} className="text-slate-500" />
                  <span>Cloud Backup (Firestore)</span>
                </span>
                <span className="font-mono tabular-nums text-slate-200 text-right">
                  {isCloudSignedIn
                    ? `${cloudSyncStatus === 'synced' ? 'Synced' : cloudSyncStatus === 'syncing' ? 'Syncing' : cloudSyncStatus === 'error' ? 'Error' : 'Connected'}${lastSyncedAt ? ` · ${lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                    : 'Local browser cache only'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Section 2: LLM API Availability & Fallback Chain (Expandable) */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setLlmChainExpanded(prev => !prev)}
            aria-expanded={llmChainExpanded}
            className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left cursor-pointer group focus:outline-none"
          >
            <ChevronDown
              size={15}
              className={`text-slate-400 group-hover:text-white shrink-0 transition-transform duration-200 ${
                llmChainExpanded ? 'rotate-180 text-white' : ''
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-white tracking-tight truncate">
                  LLM API Fallback Chain
                </h3>
                {llmStatusError && (
                  <AlertCircle size={12} className="text-rose-400 shrink-0" />
                )}
              </div>
              <p className={`text-[11px] mt-0.5 font-mono tabular-nums truncate ${llmStatusError ? 'text-rose-300' : 'text-slate-400'}`}>
                {llmChainExpanded
                  ? `${llmStatus?.runtime || 'Server runtime'}${llmStatus?.host ? ` (${llmStatus.host})` : ''}${
                      llmStatus?.detectedEnvVars && llmStatus.detectedEnvVars.length > 0
                        ? ` · Env: ${llmStatus.detectedEnvVars.join(', ')}`
                        : ''
                    }`
                  : llmCompactSummary}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={onRefreshLlmStatus}
            disabled={llmStatusLoading}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={llmStatusLoading ? 'animate-spin text-sky-400' : 'text-sky-400'} />
            <span>{llmStatusLoading ? 'Checking...' : 'Refresh Status'}</span>
          </button>
        </div>

        {llmChainExpanded && (
          <div className="border-t border-white/[0.06]">
            {llmStatusError && (
              <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-start gap-2.5 text-xs text-rose-300">
                <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-400" />
                <span>{llmStatusError}</span>
              </div>
            )}

            <div className="divide-y divide-white/[0.05]">
              {(llmStatus?.models || []).map((item) => {
                const isActiveFromClient =
                  clientLlmTelemetry.lastUsed?.provider === item.provider &&
                  clientLlmTelemetry.lastUsed?.model === item.id;
                const isActive = item.isCurrentlyActive || isActiveFromClient;

                const statusLabel =
                  item.status === 'ready'
                    ? 'Available'
                    : item.status === 'cooldown'
                      ? `Cooldown (${item.cooldownRemainingSec}s)`
                      : 'Key Not Configured';

                return (
                  <div
                    key={`${item.provider}-${item.id}`}
                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      isActive ? 'bg-emerald-500/[0.04]' : ''
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 w-6 shrink-0 pt-0.5 sm:pt-0">
                        #{item.priority}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-white truncate">
                            {item.displayName}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {item.providerLabel} · {item.tierLabel}
                          </span>
                          {isActive && (
                            <span className="text-[10.5px] font-semibold text-emerald-400 flex items-center gap-1">
                              <Zap size={11} />
                              <span>In Use</span>
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                          {item.id}
                          {!item.configured ? ` · Needs server secret ${item.envVar}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 pl-9 sm:pl-0 shrink-0">
                      <div className="text-[11px] font-mono tabular-nums text-slate-400">
                        {item.successCount > 0 ? `${item.successCount} ok` : ''}
                        {item.successCount > 0 && item.lastLatencyMs ? ' · ' : ''}
                        {item.lastLatencyMs ? `${item.lastLatencyMs}ms` : ''}
                        {item.errorCount > 0 ? `${item.successCount > 0 || item.lastLatencyMs ? ' · ' : ''}${item.errorCount} err` : ''}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap">
                        {item.status === 'ready' ? (
                          <>
                            <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
                            <span className="text-emerald-400">{statusLabel}</span>
                          </>
                        ) : item.status === 'cooldown' ? (
                          <>
                            <Clock size={13} className="text-amber-400 shrink-0" />
                            <span className="text-amber-300 font-mono tabular-nums">{statusLabel}</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck size={13} className="text-slate-600 shrink-0" />
                            <span className="text-slate-500">{statusLabel}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {!llmStatus && !llmStatusError && (
                <div className="px-4 py-6 text-center text-xs text-slate-400">
                  Checking configured LLM providers...
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Section 3: Recent LLM Requests (This Session) */}
      <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden">
        <div className="px-4 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-white tracking-tight">Recent AI Usage (This Session)</h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Live log showing which provider and model served each coaching request
            </p>
          </div>
          <span className="font-mono tabular-nums text-[11px] text-slate-400">
            {clientLlmTelemetry.recentCalls.length} recorded
          </span>
        </div>

        {clientLlmTelemetry.recentCalls.length === 0 ? (
          <div className="px-4 py-6 text-center space-y-1">
            <Database size={18} className="mx-auto text-slate-600 mb-1.5" />
            <p className="text-xs font-medium text-slate-300">No live LLM calls recorded yet in this browser</p>
            <p className="text-[11px] text-slate-500">
              Cached plans or suggestions do not call an API. Send a chat message or refresh a plan to log live model routing.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {clientLlmTelemetry.recentCalls.slice(0, 8).map((entry) => (
              <div key={entry.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-slate-200">{entry.task}</span>
                    <span className="text-slate-500">·</span>
                    <span className="font-mono text-[11px] text-slate-300 truncate">
                      {entry.providerLabel} ({entry.model})
                    </span>
                    {entry.fallbackUsed && (
                      <span className="text-[10.5px] font-medium text-amber-300">
                        Fallback #{entry.attemptCount}
                      </span>
                    )}
                  </div>
                  {entry.errorMessage && (
                    <p className="text-[11px] text-rose-400 truncate mt-0.5">{entry.errorMessage}</p>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums text-[11px]">
                  <span className="text-slate-400">{entry.latencyMs}ms</span>
                  <span className={entry.status === 'ok' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {entry.status === 'ok' ? 'OK' : 'Error'}
                  </span>
                  <span className="text-slate-500 hidden sm:inline">{formatRelativeTime(entry.timestamp)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
