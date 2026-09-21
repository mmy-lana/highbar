import React from 'react';
import type { StorageEngineKind, StorageHealthReport } from '../../types';
import { cn } from '../../lib/utils/cn';
import { HighContrastButton } from '../primitives/HighContrastButton';
import { StatusPulseBadge, type StatusPulseTone } from '../primitives/StatusPulseBadge';

export interface StorageModePresentation {
  readonly label: string;
  readonly tone: StatusPulseTone;
  readonly detail: string;
  readonly realtimeLabel: string;
  readonly endpointLabel: string;
}

const MODE_LABELS: Readonly<Record<StorageHealthReport['mode'], string>> = {
  'supabase-docker': 'Supabase live (docker)',
  'supabase-cloud': 'Supabase live (cloud)',
  'offline-mock': 'Offline simulation (broadcast)',
};

/**
 * Maps a health report onto the badge vocabulary. A live-configured engine that
 * just failed its probe reports as degraded rather than pretending to be
 * healthy, and an explicitly healthy mock engine reports as simulated.
 */
export function describeStorageMode(report: StorageHealthReport): StorageModePresentation {
  const baseLabel = MODE_LABELS[report.mode];
  const isLiveEngine = report.engine === 'supabase';

  const tone: StatusPulseTone =
    report.status === 'offline'
      ? isLiveEngine
        ? 'offline'
        : 'simulated'
      : report.status === 'degraded'
        ? 'warning'
        : isLiveEngine
          ? 'live'
          : 'simulated';

  const detail =
    report.measuredLatencyMs > 0
      ? `${report.measuredLatencyMs}ms probe`
      : report.isConfigured
        ? 'in-browser'
        : 'no credentials';

  return {
    label: baseLabel,
    tone,
    detail,
    realtimeLabel: report.isRealtimeConnected ? 'Realtime push active' : 'Manual refresh fallback',
    endpointLabel: report.endpoint ?? 'local browser storage',
  };
}

/** Truncates a long endpoint (tokens, query strings) for safe display. */
export function truncateEndpoint(endpoint: string, maxLength = 46): string {
  if (endpoint.length <= maxLength) {
    return endpoint;
  }
  return `${endpoint.slice(0, maxLength - 1)}…`;
}

export interface StorageModeIndicatorProps {
  readonly report: StorageHealthReport;
  /** Manual engine pinning for demos and fault injection. */
  readonly onRequestEngine?: (engine: StorageEngineKind | 'auto') => void;
  readonly onRefresh?: () => void;
  readonly onResetOfflineData?: () => void;
  readonly isSwitching?: boolean;
  readonly activeOverride?: StorageEngineKind | 'auto';
  readonly showDeveloperControls?: boolean;
  readonly className?: string;
}

interface OverrideOption {
  readonly value: StorageEngineKind | 'auto';
  readonly label: string;
  readonly title: string;
}

const OVERRIDE_OPTIONS: readonly OverrideOption[] = [
  { value: 'auto', label: 'Auto', title: 'Probe for Supabase and fall back to the offline engine' },
  { value: 'supabase', label: 'Live', title: 'Pin the Supabase driver; fail loudly if unreachable' },
  { value: 'offline-mock', label: 'Offline', title: 'Pin the offline broadcast engine' },
];

/**
 * Status bar for the dual-layer data engine: which driver is serving reads, how
 * healthy it is, how to force the other one, and how to wipe local demo data.
 */
export const StorageModeIndicator: React.FC<StorageModeIndicatorProps> = ({
  report,
  onRequestEngine,
  onRefresh,
  onResetOfflineData,
  isSwitching = false,
  activeOverride = 'auto',
  showDeveloperControls = true,
  className,
}) => {
  const presentation = describeStorageMode(report);
  const checkedAt = new Date(report.checkedAt);
  const checkedLabel = Number.isNaN(checkedAt.getTime())
    ? 'unknown'
    : checkedAt.toISOString().slice(11, 19);

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-2 border-border-high bg-surface-midnight p-3 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div id="storage-telemetry-panel" className="flex min-w-0 flex-col gap-1">
        <StatusPulseBadge
          label={presentation.label}
          tone={presentation.tone}
          detail={presentation.detail}
          isPulsing={report.status === 'healthy'}
        />
        <p className="font-mono text-[11px] text-text-muted" title={presentation.endpointLabel}>
          {truncateEndpoint(presentation.endpointLabel)} · {presentation.realtimeLabel} · checked {checkedLabel}
        </p>
        <p className="font-mono text-[11px] text-text-muted">{report.message}</p>
      </div>

      {showDeveloperControls && (
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Storage engine override"
            aria-controls="storage-telemetry-panel"
            className="flex items-center gap-1 border-2 border-border-high p-1"
          >
            {OVERRIDE_OPTIONS.map((option) => {
              const isActive = activeOverride === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  title={option.title}
                  aria-pressed={isActive}
                  disabled={isSwitching || onRequestEngine === undefined}
                  onClick={() => onRequestEngine?.(option.value)}
                  className={cn(
                    'min-h-[48px] px-3 font-mono text-[10px] font-black uppercase tracking-[0.14em]',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan',
                    isActive
                      ? 'bg-accent-cyan text-surface-obsidian'
                      : 'bg-surface-track text-text-muted hover:text-white',
                    (isSwitching || onRequestEngine === undefined) && 'cursor-not-allowed opacity-60',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {onRefresh !== undefined && (
            <HighContrastButton
              size="sm"
              variant="secondary"
              isLoading={isSwitching}
              loadingLabel="Probing"
              onClick={onRefresh}
            >
              Re-probe
            </HighContrastButton>
          )}

          {onResetOfflineData !== undefined && (
            <HighContrastButton size="sm" variant="danger" onClick={onResetOfflineData}>
              Reset local data
            </HighContrastButton>
          )}
        </div>
      )}
    </div>
  );
};
