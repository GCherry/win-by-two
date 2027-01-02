import {
  getPersonalRecordHighlightSegments,
  type PersonalRecordQueryMatchKind,
} from '@wb2/core/domain';
import type {
  PersonalRecordExerciseDirectoryItem,
  PersonalRecordMuscleGroupSummary,
} from '@wb2/core/types';
import { Dumbbell, Layers, Search, X } from 'lucide-react';
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  buildPersonalRecordAutocomplete,
  formatMatchKindLabel,
  type PersonalRecordAutocompleteOption,
} from './personal-records-search-ui.js';

export interface PersonalRecordsComboboxProps {
  value: string;
  selectedMuscleGroup: string | null;
  selectedExercise: string | null;
  muscleGroups: readonly PersonalRecordMuscleGroupSummary[];
  exerciseDirectory: readonly PersonalRecordExerciseDirectoryItem[];
  fallbackExercises: readonly string[];
  onInputChange: (nextValue: string) => void;
  onSelectMuscleGroup: (muscleGroup: string) => void;
  onSelectExercise: (exerciseName: string, muscleGroup: string | null) => void;
  onClear: () => void;
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const segments = getPersonalRecordHighlightSegments(text, query);
  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <mark
            key={`${index}-${segment.text}`}
            className="rounded-sm bg-accent-soft text-ink font-extrabold"
          >
            {segment.text}
          </mark>
        ) : (
          <Fragment key={`${index}-${segment.text}`}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

function getMatchBadgeClasses(kind: PersonalRecordQueryMatchKind): string {
  switch (kind) {
    case 'both':
      return 'bg-accent-soft text-accent';
    case 'name':
      return 'bg-surface-2 text-ink';
    case 'muscle-group':
      return 'bg-accent-2-soft text-accent-2';
  }
}

export function PersonalRecordsCombobox({
  value,
  selectedMuscleGroup,
  selectedExercise,
  muscleGroups,
  exerciseDirectory,
  fallbackExercises,
  onInputChange,
  onSelectMuscleGroup,
  onSelectExercise,
  onClear,
}: PersonalRecordsComboboxProps) {
  const inputId = useId();
  const listboxId = useId();
  const bodyPartGroupId = useId();
  const exercisesGroupId = useId();

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const [isOpen, setIsOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const highlightQuery = selectedExercise ? '' : value;
  const autocomplete = buildPersonalRecordAutocomplete({
    muscleGroups,
    exerciseDirectory,
    fallbackExercises,
    query: highlightQuery,
    selectedMuscleGroup,
  });

  const { muscleGroupOptions, exerciseOptions, flatOptions } = autocomplete;
  const effectiveActiveIndex =
    activeIndex >= 0 && activeIndex < flatOptions.length ? activeIndex : -1;
  const hasSuggestions = flatOptions.length > 0;
  const trimmedValue = value.trim();
  const showListbox = isOpen && hasSuggestions;
  const showEmptyNotice = isOpen && !hasSuggestions && trimmedValue.length > 0;

  const getOptionId = (index: number) => `${listboxId}-opt-${index}`;
  const activeOptionId =
    showListbox && effectiveActiveIndex >= 0 ? getOptionId(effectiveActiveIndex) : undefined;

  const setOptionRef = (index: number, node: HTMLDivElement | null) => {
    if (node) {
      optionRefs.current.set(index, node);
    } else {
      optionRefs.current.delete(index);
    }
  };

  // Global "/" shortcut to focus the PR History combobox from anywhere outside form fields or open dialogs.
  useEffect(() => {
    const handleGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (document.querySelector('dialog[open], [role="dialog"]')) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
      setIsOpen(true);
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Dismiss autocomplete popover when clicking/tapping outside the combobox container.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  // Keep the keyboard-highlighted option visible inside the scrollable listbox.
  useEffect(() => {
    if (!showListbox || effectiveActiveIndex < 0) {
      return;
    }
    optionRefs.current.get(effectiveActiveIndex)?.scrollIntoView?.({ block: 'nearest' });
  }, [showListbox, effectiveActiveIndex]);

  const commitOption = (option: PersonalRecordAutocompleteOption) => {
    if (option.kind === 'muscle-group') {
      onSelectMuscleGroup(option.muscleGroup);
    } else {
      onSelectExercise(option.exerciseName, option.muscleGroup);
    }
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(flatOptions.length > 0 ? 0 : -1);
        return;
      }
      if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatOptions.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(flatOptions.length > 0 ? flatOptions.length - 1 : -1);
        return;
      }
      if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? flatOptions.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === 'Enter') {
      if (showListbox && effectiveActiveIndex >= 0) {
        event.preventDefault();
        commitOption(flatOptions[effectiveActiveIndex]!);
      } else if (isOpen) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        setIsOpen(false);
        setActiveIndex(-1);
      } else if (value.length > 0 || selectedExercise) {
        event.preventDefault();
        onClear();
      }
    }
  };

  const exerciseIndexOffset = muscleGroupOptions.length;

  return (
    <div ref={containerRef} className="relative w-full sm:w-80">
      <label htmlFor={inputId} className="visually-hidden">
        Search exercise or body part
      </label>

      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showListbox}
          aria-controls={showListbox ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder="Search exercise or body part…"
          onFocus={() => {
            setIsFocused(true);
            setIsOpen(true);
          }}
          onBlur={(event) => {
            setIsFocused(false);
            if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
              setIsOpen(false);
              setActiveIndex(-1);
            }
          }}
          onChange={(event) => {
            onInputChange(event.target.value);
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          className="min-h-9 w-full rounded-xl border border-line-strong bg-bg pl-8 pr-9 py-1.5 text-xs font-medium text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent"
        />

        {value.length > 0 ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              onClear();
              setActiveIndex(-1);
              inputRef.current?.focus();
            }}
            className="absolute right-1.5 inline-flex min-h-6 min-w-6 items-center justify-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          !isFocused && (
            <kbd
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 inline-flex items-center rounded border border-line-strong bg-surface px-1.5 py-0.5 text-[10px] font-bold text-muted"
            >
              /
            </kbd>
          )
        )}
      </div>

      {showEmptyNotice && (
        <div
          role="status"
          aria-live="polite"
          className="absolute right-0 top-full z-30 mt-1.5 w-full sm:w-96 rounded-2xl border border-line-strong bg-surface px-3 py-4 text-center shadow-2xl space-y-1"
        >
          <p className="text-xs font-semibold text-ink">
            No matching body parts or exercises for &ldquo;{trimmedValue}&rdquo;
          </p>
          <p className="text-[11px] text-muted">
            Try a body part like Biceps or Hamstrings, or an exercise keyword like curl or press.
          </p>
        </div>
      )}

      {showListbox && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Exercise and body part suggestions"
          className="absolute right-0 top-full z-30 mt-1.5 max-h-80 w-full sm:w-96 overflow-y-auto rounded-2xl border border-line-strong bg-surface p-1.5 shadow-2xl space-y-2"
        >
          {muscleGroupOptions.length > 0 && (
            <div role="group" aria-labelledby={bodyPartGroupId} className="space-y-1">
              <div
                id={bodyPartGroupId}
                className="flex items-center gap-1.5 px-2.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-muted"
              >
                <Layers className="h-3 w-3" aria-hidden="true" />
                <span>Filter by Body Part</span>
              </div>

              {muscleGroupOptions.map((option, idx) => {
                const isHighlighted = effectiveActiveIndex === idx;
                const isPinned =
                  selectedMuscleGroup?.toLowerCase() === option.muscleGroup.toLowerCase();
                return (
                  <div
                    key={`mg-${option.muscleGroup}`}
                    ref={(node) => setOptionRef(idx, node)}
                    id={getOptionId(idx)}
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commitOption(option)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                      isHighlighted
                        ? 'bg-surface-2 ring-1 ring-accent'
                        : 'hover:bg-surface-2'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="truncate font-bold text-ink">
                        <HighlightedText text={option.muscleGroup} query={highlightQuery} />
                      </span>
                      {isPinned && (
                        <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent">
                          Active
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold text-muted num">
                      {option.prCount} {option.prCount === 1 ? 'PR' : 'PRs'} ·{' '}
                      {option.exerciseCount}{' '}
                      {option.exerciseCount === 1 ? 'exercise' : 'exercises'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {exerciseOptions.length > 0 && (
            <div
              role="group"
              aria-labelledby={exercisesGroupId}
              className={`space-y-1 ${
                muscleGroupOptions.length > 0 ? 'border-t border-line pt-2' : ''
              }`}
            >
              <div
                id={exercisesGroupId}
                className="flex items-center gap-1.5 px-2.5 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted"
              >
                <Dumbbell className="h-3 w-3" aria-hidden="true" />
                <span>Matching Exercises</span>
              </div>

              {exerciseOptions.map((option, idx) => {
                const flatIdx = exerciseIndexOffset + idx;
                const isHighlighted = effectiveActiveIndex === flatIdx;
                return (
                  <div
                    key={`ex-${option.exerciseName}`}
                    ref={(node) => setOptionRef(flatIdx, node)}
                    id={getOptionId(flatIdx)}
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => commitOption(option)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                      isHighlighted
                        ? 'bg-surface-2 ring-1 ring-accent'
                        : 'hover:bg-surface-2'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="truncate font-bold text-ink">
                        <HighlightedText text={option.exerciseName} query={highlightQuery} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {option.muscleGroup && (
                          <span className="text-[11px] text-muted">
                            <HighlightedText text={option.muscleGroup} query={highlightQuery} />
                          </span>
                        )}
                        {option.matchKind && (
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${getMatchBadgeClasses(
                              option.matchKind,
                            )}`}
                          >
                            {formatMatchKindLabel(option.matchKind)}
                          </span>
                        )}
                      </div>
                    </div>

                    {option.prCount > 0 && (
                      <span className="shrink-0 rounded-full bg-accent-2-soft px-2 py-0.5 text-[10px] font-bold text-accent-2 num">
                        {option.prCount} {option.prCount === 1 ? 'PR' : 'PRs'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
