import type { ThemePalette } from '@wb2/core/types';
import { ChevronDown, Moon, Sun } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useShellPreferences } from './providers.js';

interface PaletteOption {
  id: ThemePalette;
  label: string;
  description: string;
}

const PALETTE_OPTIONS: readonly PaletteOption[] = [
  {
    id: 'mint-gold-black',
    label: 'Mint',
    description: 'Mint · Gold · Black',
  },
  {
    id: 'gold-black-white',
    label: 'Gold',
    description: 'Gold · Black · White',
  },
];

function PaletteSwatch({ paletteId }: { paletteId: ThemePalette }) {
  const swatchTheme = paletteId === 'mint-gold-black' ? 'dark' : 'light';
  return (
    <span
      data-palette={paletteId}
      data-theme={swatchTheme}
      aria-hidden="true"
      className="inline-flex items-center -space-x-1 shrink-0 rounded-full bg-invert/90 p-0.5 ring-1 ring-invert-ink/25"
    >
      <span className="w-2.5 h-2.5 rounded-full bg-accent ring-1 ring-invert-ink/30" />
      <span className="w-2.5 h-2.5 rounded-full bg-accent-2 ring-1 ring-invert-ink/30" />
    </span>
  );
}

export function DisplayPreferencesPopover() {
  const { palette, setPalette, mode, setMode, units, setUnits } = useShellPreferences();
  const [isOpen, setIsOpen] = useState(false);
  const popoverId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen]);

  const unitShorthand = units === 'imperial' ? 'US' : 'SI';

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={popoverId}
        onClick={() => setIsOpen((prev) => !prev)}
        title="Display preferences: palette, appearance, and measurement units"
        className="min-h-9 px-2.5 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2"
      >
        <PaletteSwatch paletteId={palette} />
        <span>Display</span>
        <span className="w-px h-3 bg-line-strong" aria-hidden="true" />
        {mode === 'dark' ? (
          <Moon className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
        ) : (
          <Sun className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
        )}
        <span className="num text-muted font-bold">{unitShorthand}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div
          id={popoverId}
          role="dialog"
          aria-label="Display preferences"
          className="absolute right-0 top-full mt-2 z-40 w-72 rounded-2xl border border-line-strong bg-surface p-3.5 shadow-xl space-y-3"
        >
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Color Palette
            </div>
            <div
              role="group"
              aria-label="Color palette"
              className="grid grid-cols-2 gap-1.5 p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              {PALETTE_OPTIONS.map((option) => {
                const isSelected = palette === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isSelected}
                    title={option.description}
                    onClick={() => setPalette(option.id)}
                    className={`min-h-8 px-2.5 py-1 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition ${
                      isSelected
                        ? 'bg-accent text-accent-ink font-bold'
                        : 'text-muted hover:text-ink font-medium'
                    }`}
                  >
                    <PaletteSwatch paletteId={option.id} />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Appearance
            </div>
            <div
              role="group"
              aria-label="Appearance"
              className="grid grid-cols-2 gap-1 p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              <button
                type="button"
                aria-pressed={mode === 'dark'}
                onClick={() => setMode('dark')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition ${
                  mode === 'dark'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Dark</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'light'}
                onClick={() => setMode('light')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition ${
                  mode === 'light'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Light</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Measurement Units
            </div>
            <div
              role="group"
              aria-label="Measurement units"
              className="grid grid-cols-2 gap-1 p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              <button
                type="button"
                aria-pressed={units === 'imperial'}
                onClick={() => setUnits('imperial')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs transition ${
                  units === 'imperial'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                US Imperial
              </button>
              <button
                type="button"
                aria-pressed={units === 'metric'}
                onClick={() => setUnits('metric')}
                className={`min-h-8 px-2.5 py-1 rounded-lg text-xs transition ${
                  units === 'metric'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                Metric (SI)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
