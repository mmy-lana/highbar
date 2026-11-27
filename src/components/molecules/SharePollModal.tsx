import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils/cn';
import { HighContrastButton } from '../primitives/HighContrastButton';

export type ShareFeedbackTone = 'idle' | 'success' | 'warning' | 'error';

export interface SharePollModalProps {
  readonly isOpen: boolean;
  readonly pollTitle: string;
  readonly pollSlug: string;
  readonly onClose: () => void;
  /** Override for tests and non-browser runtimes. */
  readonly buildShareUrl?: (slug: string) => string;
  readonly onNotify?: (message: string, tone: ShareFeedbackTone) => void;
  readonly className?: string;
}

/**
 * Builds the canonical shareable poll URL. Falls back to a root-relative URL
 * when running outside a browser (SSR, tests, static prerender).
 */
export function buildPollShareUrl(
  slug: string,
  locationLike?: { origin?: string; pathname?: string },
): string {
  const encodedSlug = encodeURIComponent(slug);
  const location = locationLike ?? (typeof window === 'undefined' ? undefined : window.location);

  if (location?.origin === undefined || location.origin === '' || location.origin === 'null') {
    return `/?poll=${encodedSlug}`;
  }

  const pathname = location.pathname !== undefined && location.pathname !== '/' ? location.pathname : '/';
  return `${location.origin}${pathname}?poll=${encodedSlug}`;
}

interface FeedbackState {
  readonly tone: ShareFeedbackTone;
  readonly message: string;
}

const FEEDBACK_CLASSES: Readonly<Record<ShareFeedbackTone, string>> = {
  idle: 'text-text-muted',
  success: 'text-accent-emerald',
  warning: 'text-accent-amber',
  error: 'text-accent-crimson',
};

/**
 * Share sheet: copyable link, native share on devices that support it, and an
 * explicit manual-copy path for browsers that deny clipboard access.
 */
export const SharePollModal: React.FC<SharePollModalProps> = ({
  isOpen,
  pollTitle,
  pollSlug,
  onClose,
  buildShareUrl,
  onNotify,
  className,
}) => {
  const shareUrl = (buildShareUrl ?? buildPollShareUrl)(pollSlug);
  const [feedback, setFeedback] = useState<FeedbackState>({ tone: 'idle', message: '' });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const copyButtonRef = useRef<HTMLDivElement | null>(null);

  const publish = useCallback(
    (tone: ShareFeedbackTone, message: string): void => {
      setFeedback({ tone, message });
      onNotify?.(message, tone);
    },
    [onNotify],
  );

  // Reset transient feedback every time the sheet is reopened.
  useEffect(() => {
    if (isOpen) {
      setFeedback({ tone: 'idle', message: '' });
    }
  }, [isOpen]);

  // A11Y-002: remember the element that opened the sheet (the "Copy link"
  // trigger) and return keyboard focus to it when the sheet closes, instead of
  // dropping focus onto <body>. Keyed on `isOpen` only, so re-renders while the
  // sheet is open never re-capture the trigger or steal focus mid-dialog.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return;
    }
    const trigger = document.activeElement;
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [isOpen]);

  // Escape closes the sheet, and the page behind it stops scrolling.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleKeyDown);
    copyButtonRef.current?.querySelector('button')?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const selectLink = (): void => {
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const handleCopy = useCallback(async (): Promise<void> => {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;

    if (clipboard?.writeText !== undefined) {
      try {
        await clipboard.writeText(shareUrl);
        publish('success', 'Link copied to clipboard.');
        return;
      } catch {
        // Fall through to the manual path: permission denied or insecure origin.
      }
    }

    selectLink();
    publish('warning', 'Clipboard blocked — press Ctrl/⌘ + C to copy the selected link.');
  }, [publish, shareUrl]);

  const handleNativeShare = useCallback(async (): Promise<void> => {
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    if (!canShare) {
      await handleCopy();
      return;
    }

    try {
      await navigator.share({ title: pollTitle, url: shareUrl });
      publish('success', 'Shared.');
    } catch (error) {
      // A user dismissing the native sheet is not an error worth shouting about.
      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (!isAbort) {
        publish('error', 'Sharing was blocked by the browser — copy the link instead.');
      }
    }
  }, [handleCopy, pollTitle, publish, shareUrl]);

  if (!isOpen) {
    return null;
  }

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-end justify-center bg-surface-obsidian/85 p-4 sm:items-center',
        className,
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-poll-title"
        aria-describedby="share-poll-help"
        className="w-full max-w-md border-2 border-border-high bg-surface-midnight p-5 sm:p-6"
      >
        <header className="flex items-start justify-between gap-3 border-b-2 border-border-high pb-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-accent-cyan">
              Share ballot
            </p>
            <h2
              id="share-poll-title"
              className="mt-1 font-mono text-base font-black tracking-tight text-white"
            >
              {pollTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="flex h-12 w-12 shrink-0 items-center justify-center border-2 border-border-high bg-surface-track font-mono text-sm font-black text-white hover:border-accent-crimson hover:text-accent-crimson focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
          >
            ✕
          </button>
        </header>

        <div className="mt-4 space-y-3">
          <label
            htmlFor="share-poll-url"
            className="block font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted"
          >
            Direct link
          </label>
          <input
            id="share-poll-url"
            ref={inputRef}
            readOnly
            value={shareUrl}
            onFocus={(event) => event.currentTarget.select()}
            className="min-h-[48px] w-full border-2 border-border-high bg-surface-obsidian px-3 font-mono text-xs text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
          />
          <p id="share-poll-help" className="font-mono text-[11px] text-text-muted">
            Anyone with this link sees the same live tally. Ballots are de-duplicated per device
            fingerprint, so keep the link inside your team.
          </p>
        </div>

        <div ref={copyButtonRef} className="mt-5 flex flex-col gap-2 sm:flex-row">
          <HighContrastButton variant="primary" fullWidth onClick={() => void handleCopy()}>
            Copy link
          </HighContrastButton>
          <HighContrastButton
            variant={canNativeShare ? 'secondary' : 'ghost'}
            fullWidth
            onClick={() => void handleNativeShare()}
            title={canNativeShare ? 'Open the device share sheet' : 'Copy instead (native share unavailable)'}
          >
            {canNativeShare ? 'Share…' : 'Copy only'}
          </HighContrastButton>
        </div>

        <p
          role="status"
          aria-live="polite"
          className={cn('mt-3 min-h-[20px] font-mono text-[11px]', FEEDBACK_CLASSES[feedback.tone])}
        >
          {feedback.message}
        </p>
      </div>
    </div>
  );
};
