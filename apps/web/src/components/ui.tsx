import { AlertTriangle, CheckCircle2, Loader2, OctagonAlert, X } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useEffect,
  useRef,
} from 'react';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
export { cx };

export function Card({ title, action, children, className }: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-xl border border-border bg-surface-1 p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]', className)}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  loading?: boolean;
};

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        variant === 'primary' && 'bg-accent text-white hover:opacity-90',
        variant === 'secondary' && 'border border-border bg-surface-1 text-ink hover:bg-surface-2',
        variant === 'ghost' && 'text-ink-2 hover:bg-surface-2 hover:text-ink',
        variant === 'danger' && 'border border-border bg-surface-1 text-critical-text hover:bg-surface-2',
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Badge({ children, tone = 'neutral', title }: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'warning' | 'critical' | 'good';
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap',
        tone === 'neutral' && 'bg-surface-2 text-ink-2',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'warning' && 'bg-surface-2 text-ink',
        tone === 'critical' && 'bg-surface-2 text-critical-text',
        tone === 'good' && 'bg-surface-2 text-good-text',
      )}
    >
      {children}
    </span>
  );
}

export type Severity = 'good' | 'warning' | 'serious' | 'critical';

/** Health factor → state. 1.0 is liquidation. */
export function healthSeverity(hf: number | null): Severity | null {
  if (hf === null) return null;
  if (hf < 1.1) return 'critical';
  if (hf < 1.3) return 'serious';
  if (hf < 1.6) return 'warning';
  return 'good';
}

const SEVERITY_LABEL: Record<Severity, string> = {
  good: 'Safe',
  warning: 'Watch',
  serious: 'At risk',
  critical: 'Near liquidation',
};

/** Status always ships with an icon and a word, never color alone. */
export function StatusChip({ severity, children }: { severity: Severity; children?: ReactNode }) {
  const Icon = severity === 'good' ? CheckCircle2 : severity === 'critical' ? OctagonAlert : AlertTriangle;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-ink whitespace-nowrap">
      <Icon className="size-3.5 shrink-0" style={{ color: `var(--${severity})` }} aria-hidden />
      {children ?? SEVERITY_LABEL[severity]}
    </span>
  );
}

export function severityLabel(s: Severity) {
  return SEVERITY_LABEL[s];
}

/** Signed money/percent in text tokens, with the sign spelled out (never color alone). */
export function Signed({ value, children, className }: { value: number | null; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        'tabular',
        value === null || value === 0 ? 'text-ink' : value > 0 ? 'text-good-text' : 'text-critical-text',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-4 animate-spin text-ink-2', className)} aria-label="Loading" />;
}

/** Native <dialog>: focus trap, Escape and backdrop for free. `side` renders it as a drawer. */
export function Dialog({ open, onClose, title, children, side = false, footer, wide = false }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  side?: boolean;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cx(
        'bg-surface-1 text-ink backdrop:bg-black/40 open:flex flex-col border border-border shadow-2xl p-0 max-h-none',
        side
          ? 'ml-auto mr-0 h-dvh w-full max-w-[min(720px,100vw)] my-0 rounded-none'
          : cx('m-auto w-[calc(100vw-2rem)] max-h-[calc(100dvh-4rem)] rounded-xl', wide ? 'max-w-3xl' : 'max-w-lg'),
      )}
    >
      {open && (
        <>
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">{typeof title === 'string' ? <h2 className="text-base font-semibold">{title}</h2> : title}</div>
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
              <X className="size-4" />
            </Button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs">
      <span className="font-medium text-ink-2">{label}</span>
      {children}
      {error ? <span className="text-critical-text">{error}</span> : hint ? <span className="text-ink-3">{hint}</span> : null}
    </label>
  );
}

const inputClass =
  'h-9 w-full min-w-0 rounded-lg border border-border bg-surface-1 px-2.5 text-sm text-ink placeholder:text-ink-3 focus:outline-2 focus:outline-accent';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputClass, 'pr-7', props.className)} />;
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-lg bg-surface-2 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          type="button"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
            value === o.value ? 'bg-surface-1 text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
          {o.count !== undefined && <span className="ml-1 text-ink-3">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
