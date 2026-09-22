import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { CreatedPollReference, CreatePollPayload } from '../../types';
import { cn } from '../../lib/utils/cn';
import { createUuid } from '../../lib/utils/id';
import { nextPaletteColor, PALETTE_ROLES } from '../../lib/utils/colorContrast';
import { HybridDataService } from '../../lib/storage/HybridDataService';
import {
  buildPollWithResults,
  POLL_LIMITS,
  validateCreatePollPayload,
} from '../../lib/storage/StorageDriver';
import { HighContrastButton } from '../primitives/HighContrastButton';
import { ContrastCard } from '../primitives/ContrastCard';
import { HighContrastRealtimeBarChart } from './HighContrastRealtimeBarChart';

export interface OptionDraft {
  readonly id: string;
  readonly text: string;
}

export interface PollDraft {
  readonly title: string;
  readonly description: string;
  readonly category: string;
  /** `datetime-local` value; ignored when `hasDeadline` is false. */
  readonly expiresAtLocal: string;
  readonly hasDeadline: boolean;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly options: readonly OptionDraft[];
}

export interface PollCreationWizardProps {
  readonly onCreated: (reference: CreatedPollReference) => void;
  readonly onCancel: () => void;
  readonly service?: HybridDataService;
  readonly now?: () => Date;
  readonly defaultCategory?: string;
  readonly className?: string;
}

/** Formats a date for `<input type="datetime-local">` in local time. */
export function toLocalDateTimeInput(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Converts a `datetime-local` value into an ISO string, or null when invalid. */
export function fromLocalDateTimeInput(value: string): string | null {
  if (value.trim() === '') {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** Fresh draft: two option rows and a one week deadline. */
export function createEmptyDraft(now: Date = new Date(), category = 'Engineering'): PollDraft {
  const deadline = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  return {
    title: '',
    description: '',
    category,
    expiresAtLocal: toLocalDateTimeInput(deadline),
    hasDeadline: true,
    allowMultiple: false,
    maxChoices: 1,
    options: [
      { id: createUuid(), text: '' },
      { id: createUuid(), text: '' },
    ],
  };
}

/**
 * Converts a draft into the write payload. Colour tokens are assigned from the
 * high-contrast palette in row order, so a freshly created poll can never ship
 * an unreadable or duplicated bar colour. Blank rows are preserved rather than
 * silently dropped, so the validator can tell the author which row is empty.
 */
export function draftToPayload(draft: PollDraft): CreatePollPayload {
  return {
    title: draft.title.trim(),
    description: draft.description.trim(),
    category: draft.category.trim(),
    expiresAt: draft.hasDeadline ? fromLocalDateTimeInput(draft.expiresAtLocal) : null,
    allowMultiple: draft.allowMultiple,
    maxChoices: draft.allowMultiple ? Math.max(2, Math.trunc(draft.maxChoices)) : 1,
    options: draft.options.map((option, index) => ({
      text: option.text.trim(),
      colorToken: nextPaletteColor(index),
    })),
  };
}

/** Drops blank rows and re-packs palette colours for the preview chart. */
export function toPreviewOptions(payload: CreatePollPayload): readonly { text: string; colorToken: string }[] {
  return payload.options
    .filter((option) => option.text.trim() !== '')
    .map((option, index) => ({ text: option.text, colorToken: nextPaletteColor(index) }));
}

/** Synthetic preview distribution: one ballot per option, so bars are visible. */
export function buildPreviewOptions(payload: CreatePollPayload) {
  const pollId = 'preview-poll';
  const now = new Date();
  const options = payload.options.map((option, index) => ({
    id: `${pollId}-opt-${index + 1}`,
    pollId,
    text: option.text,
    orderIndex: index,
    voteCount: 1,
    colorToken: option.colorToken,
    createdAt: now.toISOString(),
  }));
  return buildPollWithResults(
    {
      id: pollId,
      title: payload.title,
      description: payload.description,
      category: payload.category,
      slug: 'preview',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt: payload.expiresAt,
      isClosed: false,
      allowMultiple: payload.allowMultiple,
      maxChoices: payload.maxChoices,
      requireAuth: false,
      createdBy: null,
      totalVotes: options.length,
    },
    options,
    [],
    1,
    now,
  );
}

/**
 * Poll authoring flow. Validates against the same rules the storage drivers
 * enforce, assigns palette colours automatically and previews the chart with a
 * synthetic distribution before the poll is published.
 */
export const PollCreationWizard: React.FC<PollCreationWizardProps> = ({
  onCreated,
  onCancel,
  service,
  now,
  defaultCategory = 'Engineering',
  className,
}) => {
  const dataService = service ?? HybridDataService.getInstance();
  const clockRef = useRef<() => Date>(now ?? ((): Date => new Date()));
  clockRef.current = now ?? clockRef.current;

  const [draft, setDraft] = useState<PollDraft>(() => createEmptyDraft(clockRef.current(), defaultCategory));
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hasAttempted, setHasAttempted] = useState<boolean>(false);

  const payload = useMemo(() => draftToPayload(draft), [draft]);
  const issues = useMemo(() => validateCreatePollPayload(payload, clockRef.current()), [payload]);
  const visibleIssues = hasAttempted ? issues : [];

  const patchDraft = useCallback((patch: Partial<PollDraft>): void => {
    setDraft((current) => ({ ...current, ...patch }));
  }, []);

  const setOptionText = useCallback((id: string, text: string): void => {
    setDraft((current) => ({
      ...current,
      options: current.options.map((option) => (option.id === id ? { ...option, text } : option)),
    }));
  }, []);

  const addOption = useCallback((): void => {
    setDraft((current) => {
      if (current.options.length >= POLL_LIMITS.maxOptions) {
        return current;
      }
      return { ...current, options: [...current.options, { id: createUuid(), text: '' }] };
    });
  }, []);

  const removeOption = useCallback((id: string): void => {
    setDraft((current) => {
      if (current.options.length <= POLL_LIMITS.minOptions) {
        return current;
      }
      const nextOptions = current.options.filter((option) => option.id !== id);
      const clampedMaxChoices = current.allowMultiple
        ? Math.max(1, Math.min(current.maxChoices, nextOptions.length))
        : 1;

      return {
        ...current,
        options: nextOptions,
        maxChoices: clampedMaxChoices,
      };
    });
  }, []);

  const moveOption = useCallback((id: string, direction: -1 | 1): void => {
    setDraft((current) => {
      const index = current.options.findIndex((option) => option.id === id);
      const target = index + direction;
      if (index === -1 || target < 0 || target >= current.options.length) {
        return current;
      }
      const next = [...current.options];
      const [moved] = next.splice(index, 1);
      if (moved === undefined) {
        return current;
      }
      next.splice(target, 0, moved);
      return { ...current, options: next };
    });
  }, []);

  const previewOptions = useMemo(() => toPreviewOptions(payload), [payload]);
  const previewPoll = useMemo(
    () =>
      previewOptions.length >= POLL_LIMITS.minOptions
        ? buildPreviewOptions({ ...payload, options: previewOptions })
        : null,
    [payload, previewOptions],
  );

  const handleSubmit = useCallback((): void => {
    setHasAttempted(true);
    setSubmitError(null);

    if (issues.length > 0) {
      return;
    }

    setIsSubmitting(true);
    void (async () => {
      try {
        const reference = await dataService.createPoll(payload);
        setIsSubmitting(false);
        onCreated(reference);
      } catch (caught) {
        setIsSubmitting(false);
        setSubmitError(HybridDataService.describeError(caught));
      }
    })();
  }, [dataService, issues.length, onCreated, payload]);

  const canAddOption = draft.options.length < POLL_LIMITS.maxOptions;
  const canRemoveOption = draft.options.length > POLL_LIMITS.minOptions;
  const issueFor = (field: string): string | undefined =>
    visibleIssues.find((issue) => issue.field === field)?.message;

  const fieldClasses = (field: string): string =>
    cn(
      'min-h-[48px] w-full border-2 bg-surface-obsidian px-3 font-mono text-sm text-white',
      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan',
      issueFor(field) !== undefined ? 'border-accent-crimson' : 'border-border-high',
    );

  return (
    <div className={cn('grid grid-cols-1 gap-6 lg:grid-cols-12', className)}>
      <div className="lg:col-span-7">
        <ContrastCard
          eyebrow="Authoring"
          title="Create a new poll"
          description={`${POLL_LIMITS.minOptions} to ${POLL_LIMITS.maxOptions} options. Colours are assigned automatically from the high-contrast palette.`}
          actions={
            <HighContrastButton size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </HighContrastButton>
          }
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              handleSubmit();
            }}
          >
            {visibleIssues.length > 0 && (
              <div role="alert" className="border-2 border-accent-crimson bg-accent-crimson/10 p-3">
                <p className="font-mono text-[11px] font-black uppercase tracking-[0.16em] text-accent-crimson">
                  {visibleIssues.length} field{visibleIssues.length === 1 ? '' : 's'} need attention
                </p>
                <ul className="mt-1 space-y-0.5">
                  {visibleIssues.map((issue) => (
                    <li key={`${issue.field}-${issue.message}`} className="font-mono text-[11px] text-white">
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <label
                htmlFor="wizard-title"
                className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted"
              >
                Poll question
              </label>
              <input
                id="wizard-title"
                value={draft.title}
                onChange={(event) => patchDraft({ title: event.target.value })}
                maxLength={POLL_LIMITS.maxTitleLength}
                aria-invalid={issueFor('title') !== undefined}
                aria-describedby={issueFor('title') !== undefined ? 'wizard-title-error' : undefined}
                placeholder="Which stack should we standardise on?"
                className={fieldClasses('title')}
              />
              {issueFor('title') !== undefined && (
                <p id="wizard-title-error" className="mt-1 font-mono text-[11px] text-accent-crimson">
                  {issueFor('title')}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="wizard-description"
                className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted"
              >
                Description
              </label>
              <textarea
                id="wizard-description"
                value={draft.description}
                onChange={(event) => patchDraft({ description: event.target.value })}
                maxLength={POLL_LIMITS.maxDescriptionLength}
                rows={3}
                aria-invalid={issueFor('description') !== undefined}
                placeholder="Context for the voters (optional)."
                className={cn(fieldClasses('description'), 'min-h-[96px] py-2')}
              />
              {issueFor('description') !== undefined && (
                <p className="mt-1 font-mono text-[11px] text-accent-crimson">{issueFor('description')}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="wizard-category"
                  className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted"
                >
                  Category
                </label>
                <input
                  id="wizard-category"
                  value={draft.category}
                  onChange={(event) => patchDraft({ category: event.target.value })}
                  maxLength={POLL_LIMITS.maxCategoryLength}
                  aria-invalid={issueFor('category') !== undefined}
                  className={fieldClasses('category')}
                />
                {issueFor('category') !== undefined && (
                  <p className="mt-1 font-mono text-[11px] text-accent-crimson">{issueFor('category')}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="wizard-expiry"
                  className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted"
                >
                  Closes at
                </label>
                <input
                  id="wizard-expiry"
                  type="datetime-local"
                  value={draft.expiresAtLocal}
                  disabled={!draft.hasDeadline}
                  onChange={(event) => patchDraft({ expiresAtLocal: event.target.value })}
                  aria-invalid={issueFor('expiresAt') !== undefined}
                  className={cn(fieldClasses('expiresAt'), !draft.hasDeadline && 'hatch-disabled opacity-70')}
                />
                <label className="mt-2 flex min-h-[48px] items-center gap-2 font-mono text-[11px] text-text-muted">
                  <input
                    type="checkbox"
                    checked={!draft.hasDeadline}
                    onChange={(event) => patchDraft({ hasDeadline: !event.target.checked })}
                    className="h-4 w-4 border-2 border-border-strong bg-surface-track"
                  />
                  No deadline (open ended)
                </label>
                {issueFor('expiresAt') !== undefined && (
                  <p className="mt-1 font-mono text-[11px] text-accent-crimson">{issueFor('expiresAt')}</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 border-2 border-border-high bg-surface-track/40 p-3">
              <label className="flex min-h-[48px] items-center gap-2 font-mono text-[11px] text-white">
                <input
                  type="checkbox"
                  checked={draft.allowMultiple}
                  onChange={(event) =>
                    patchDraft({
                      allowMultiple: event.target.checked,
                      maxChoices: event.target.checked ? Math.max(2, draft.maxChoices) : 1,
                    })
                  }
                  className="h-4 w-4 border-2 border-border-strong bg-surface-track"
                />
                Allow multiple choices
              </label>

              {draft.allowMultiple && (
                <label className="flex min-h-[48px] items-center gap-2 font-mono text-[11px] text-white">
                  Max choices
                  <input
                    type="number"
                    min={2}
                    max={POLL_LIMITS.maxOptions}
                    value={draft.maxChoices}
                    onChange={(event) => patchDraft({ maxChoices: Number(event.target.value) })}
                    className="no-spinner h-11 w-20 border-2 border-border-high bg-surface-obsidian px-2 font-mono text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
                  />
                </label>
              )}
            </div>

            <fieldset className="border-0 p-0">
              <legend className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
                Options ({draft.options.length}/{POLL_LIMITS.maxOptions})
              </legend>

              <div className="space-y-2">
                {draft.options.map((option, index) => {
                  const rowIssue = issueFor(`options.${index}`);

                  return (
                    <div key={option.id}>
                      {/* UI-01: the row wraps, so at 360px the text input keeps a
                          full line (>= 180px) and the three 48px actions drop to
                          their own line instead of crushing it to ~128px. From
                          400px up the original single-line layout is restored. */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="h-6 w-6 shrink-0 border-2 border-border-high"
                          style={{ backgroundColor: nextPaletteColor(index) }}
                          title={PALETTE_ROLES[nextPaletteColor(index)]}
                        />
                        <label className="sr-only" htmlFor={`wizard-option-${option.id}`}>
                          Option {index + 1}
                        </label>
                        <input
                          id={`wizard-option-${option.id}`}
                          value={option.text}
                          onChange={(event) => setOptionText(option.id, event.target.value)}
                          maxLength={POLL_LIMITS.maxOptionTextLength}
                          placeholder={`Option ${index + 1}`}
                          aria-invalid={rowIssue !== undefined}
                          aria-describedby={rowIssue !== undefined ? `wizard-option-${option.id}-error` : undefined}
                          className={cn(
                            'min-h-[48px] w-full min-w-[180px] flex-1 basis-[180px] border-2 bg-surface-obsidian px-3 font-mono text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan min-[400px]:w-auto',
                            rowIssue !== undefined ? 'border-accent-crimson' : 'border-border-high',
                          )}
                        />
                        <div className="flex w-full items-center gap-2 min-[400px]:w-auto">
                          <button
                            type="button"
                            aria-label={`Move option ${index + 1} up`}
                            disabled={index === 0}
                            onClick={() => moveOption(option.id, -1)}
                            className="flex h-12 min-w-12 flex-1 items-center justify-center border-2 border-border-high bg-surface-track font-mono text-xs text-white hover:border-accent-cyan disabled:cursor-not-allowed disabled:opacity-40 min-[400px]:w-12 min-[400px]:flex-none"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`Move option ${index + 1} down`}
                            disabled={index === draft.options.length - 1}
                            onClick={() => moveOption(option.id, 1)}
                            className="flex h-12 min-w-12 flex-1 items-center justify-center border-2 border-border-high bg-surface-track font-mono text-xs text-white hover:border-accent-cyan disabled:cursor-not-allowed disabled:opacity-40 min-[400px]:w-12 min-[400px]:flex-none"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove option ${index + 1}`}
                            disabled={!canRemoveOption}
                            onClick={() => removeOption(option.id)}
                            className="flex h-12 min-w-12 flex-1 items-center justify-center border-2 border-border-high bg-surface-track font-mono text-xs text-white hover:border-accent-crimson hover:text-accent-crimson disabled:cursor-not-allowed disabled:opacity-40 min-[400px]:w-12 min-[400px]:flex-none"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                      {rowIssue !== undefined && (
                        <p
                          id={`wizard-option-${option.id}-error`}
                          className="mt-1 font-mono text-[11px] text-accent-crimson"
                        >
                          {rowIssue}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <HighContrastButton
                size="sm"
                variant="secondary"
                className="mt-3"
                disabled={!canAddOption}
                onClick={addOption}
              >
                + Add option
              </HighContrastButton>
              {issueFor('options') !== undefined && (
                <p className="mt-2 font-mono text-[11px] text-accent-crimson">{issueFor('options')}</p>
              )}
            </fieldset>

            {submitError !== null && (
              <p role="alert" className="border-2 border-accent-crimson bg-accent-crimson/10 p-3 font-mono text-xs text-accent-crimson">
                {submitError}
              </p>
            )}

            <div className="flex flex-wrap gap-2 border-t-2 border-border-high pt-4">
              <HighContrastButton
                type="submit"
                variant="primary"
                isLoading={isSubmitting}
                loadingLabel="Publishing poll"
              >
                Publish poll
              </HighContrastButton>
              <HighContrastButton variant="ghost" onClick={onCancel}>
                Cancel
              </HighContrastButton>
            </div>
          </form>
        </ContrastCard>
      </div>

      <div className="lg:col-span-5">
        <div className="lg:sticky lg:top-24">
          <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
            Live preview · synthetic distribution
          </p>
          {previewPoll === null ? (
            <div className="border-2 border-dashed border-border-high bg-surface-midnight p-6 text-center">
              <p className="font-mono text-xs text-text-muted">
                Fill in the question and at least two options to preview the chart.
              </p>
            </div>
          ) : (
            <HighContrastRealtimeBarChart
              options={previewPoll.options}
              totalVotes={previewPoll.totalSelections}
              isLive={false}
              statusLabel="Preview"
              title={payload.title === '' ? 'Untitled poll' : payload.title}
              eyebrow="Preview"
            />
          )}
        </div>
      </div>
    </div>
  );
};
