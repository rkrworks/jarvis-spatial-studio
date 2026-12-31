import { useEffect, useState } from 'react';

interface DraftNumberInputProps {
  value: number;
  onCommit: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  className?: string;
  ariaLabel?: string;
}

/**
 * CAD-grade numeric input (B14).
 * Holds a local draft string while editing so minus signs, decimals, and clearing
 * never fight the user or emit per-keystroke undo steps.
 * Commits on Enter or blur; cancels on Escape.
 */
export function DraftNumberInput({
  value,
  onCommit,
  min,
  max,
  step = 0.1,
  decimals = 2,
  className,
  ariaLabel,
}: DraftNumberInputProps) {
  const formatVal = (n: number) => (Number.isFinite(n) ? String(Number(n.toFixed(decimals))) : '0');
  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatVal(value));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(formatVal(value));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatVal(value));
      return;
    }
    let next = parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    if (Math.abs(next - value) > 1e-9) {
      onCommit(next);
    }
    setDraft(formatVal(next));
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      className={className}
      aria-label={ariaLabel}
      data-step={step}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(formatVal(value));
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const base = Number(draft);
          if (!Number.isFinite(base)) return;
          const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
          let next = base + delta;
          if (min !== undefined) next = Math.max(min, next);
          if (max !== undefined) next = Math.min(max, next);
          setDraft(formatVal(next));
          onCommit(next);
        }
      }}
    />
  );
}
