import type { ReaderPrefs } from '@omni/shared';
import { Minus, Plus } from 'lucide-react';

export function TypographyPopover({
  prefs,
  onChange,
  onClose,
}: {
  prefs: ReaderPrefs;
  onChange: (patch: Partial<ReaderPrefs>) => void;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="Typography and theme controls"
      className="absolute right-3 top-12 z-40 w-72 rounded-xl border p-4 shadow-xl space-y-4 text-xs"
      style={{
        backgroundColor: 'var(--omni-surface)',
        borderColor: 'var(--omni-border)',
      }}
    >
      <div>
        <div
          className="font-semibold uppercase tracking-wider text-[10px] mb-2"
          style={{ color: 'var(--omni-text-muted)' }}
        >
          Theme
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'light', label: 'Light', swatch: '#faf7f2' },
              { id: 'sepia', label: 'Sepia', swatch: '#e5d4bc' },
              { id: 'dark', label: 'Dark', swatch: '#241710' },
            ] as const
          ).map(({ id, label, swatch }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChange({ theme: id })}
              className="flex items-center justify-center gap-1.5 rounded-lg border py-1.5 font-medium cursor-pointer transition"
              style={
                prefs.theme === id
                  ? {
                      backgroundColor: 'var(--omni-accent-soft)',
                      color: 'var(--omni-accent-fg)',
                      borderColor: 'var(--omni-accent-fg)',
                    }
                  : { borderColor: 'var(--omni-border)' }
              }
            >
              <span
                className="h-3 w-3 rounded-full border shrink-0"
                style={{
                  backgroundColor: swatch,
                  borderColor: 'var(--omni-border-strong)',
                }}
              />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div
          className="font-semibold uppercase tracking-wider text-[10px] mb-2"
          style={{ color: 'var(--omni-text-muted)' }}
        >
          Typeface
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(['serif', 'sans', 'mono'] as const).map((font) => (
            <button
              key={font}
              type="button"
              onClick={() => onChange({ fontFamily: font })}
              className="rounded-lg border py-1.5 capitalize font-medium cursor-pointer"
              style={
                prefs.fontFamily === font
                  ? {
                      backgroundColor: 'var(--omni-accent-soft)',
                      color: 'var(--omni-accent-fg)',
                      borderColor: 'var(--omni-accent-fg)',
                    }
                  : { borderColor: 'var(--omni-border)' }
              }
            >
              {font}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span style={{ color: 'var(--omni-text-muted)' }}>Font size</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Decrease font size"
              onClick={() =>
                onChange({ fontSizePx: Math.max(14, prefs.fontSizePx - 1) })
              }
              className="p-1 rounded border cursor-pointer"
              style={{ borderColor: 'var(--omni-border)' }}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="w-8 text-center font-mono">
              {prefs.fontSizePx}px
            </span>
            <button
              type="button"
              aria-label="Increase font size"
              onClick={() =>
                onChange({ fontSizePx: Math.min(28, prefs.fontSizePx + 1) })
              }
              className="p-1 rounded border cursor-pointer"
              style={{ borderColor: 'var(--omni-border)' }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span style={{ color: 'var(--omni-text-muted)' }}>Line height</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Decrease line height"
              onClick={() =>
                onChange({
                  lineHeight: Number(
                    Math.max(1.3, prefs.lineHeight - 0.1).toFixed(2),
                  ),
                })
              }
              className="p-1 rounded border cursor-pointer"
              style={{ borderColor: 'var(--omni-border)' }}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="w-8 text-center font-mono">
              {prefs.lineHeight.toFixed(1)}
            </span>
            <button
              type="button"
              aria-label="Increase line height"
              onClick={() =>
                onChange({
                  lineHeight: Number(
                    Math.min(2.2, prefs.lineHeight + 0.1).toFixed(2),
                  ),
                })
              }
              className="p-1 rounded border cursor-pointer"
              style={{ borderColor: 'var(--omni-border)' }}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div>
          <div
            className="font-semibold uppercase tracking-wider text-[10px] mb-1.5"
            style={{ color: 'var(--omni-text-muted)' }}
          >
            Column Width
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['narrow', 'medium', 'wide'] as const).map((width) => (
              <button
                key={width}
                type="button"
                onClick={() => onChange({ contentWidth: width })}
                className="rounded-lg border py-1 capitalize cursor-pointer"
                style={
                  prefs.contentWidth === width
                    ? {
                        backgroundColor: 'var(--omni-accent-soft)',
                        color: 'var(--omni-accent-fg)',
                        borderColor: 'var(--omni-accent-fg)',
                      }
                    : { borderColor: 'var(--omni-border)' }
                }
              >
                {width}
              </button>
            ))}
          </div>
        </div>

        <div
          className="pt-2.5 border-t flex items-center justify-between gap-3"
          style={{ borderColor: 'var(--omni-border)' }}
        >
          <div>
            <div className="font-medium">Bionic reading</div>
            <div
              className="text-[11px]"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              Bold word prefixes for faster scanning
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Bionic reading"
            aria-checked={prefs.bionicReading}
            onClick={() => onChange({ bionicReading: !prefs.bionicReading })}
            className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition cursor-pointer"
            style={{
              backgroundColor: prefs.bionicReading
                ? 'var(--omni-accent)'
                : 'var(--omni-surface-muted)',
              borderColor: prefs.bionicReading
                ? 'var(--omni-accent)'
                : 'var(--omni-border-strong)',
            }}
          >
            <span
              className="inline-block h-3.5 w-3.5 rounded-full transition-transform"
              style={{
                backgroundColor: prefs.bionicReading
                  ? 'var(--omni-accent-on)'
                  : 'var(--omni-surface)',
                transform: prefs.bionicReading
                  ? 'translateX(17px)'
                  : 'translateX(2px)',
              }}
            />
          </button>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="text-xs font-medium cursor-pointer"
          style={{ color: 'var(--omni-accent-fg)' }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
