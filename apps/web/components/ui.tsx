'use client';
/** The small set of parts every screen is built from. */
import { useEffect, useRef, type ReactNode, type SelectHTMLAttributes } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Info, Loader2, X } from 'lucide-react';
import type { Platform } from '@/lib/types';
import { SHOP } from '@/lib/price';
import { img } from '@/lib/format';

/** Three tags on a rail: the product, in one mark. */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden className="flex-none">
        <path d="M3 6h26" stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M8 6v5M16 6v9M24 6v3" stroke="var(--ink)" strokeWidth="1.4" />
        <rect x="4.6" y="11" width="6.8" height="10" rx="2.2" fill="var(--myntra)" />
        <rect x="12.6" y="15" width="6.8" height="13" rx="2.2" fill="var(--ink)" />
        <rect x="20.6" y="9" width="6.8" height="10" rx="2.2" fill="var(--ajio)" />
      </svg>
      <span className={compact ? 'sr' : 'leading-none'}>
        <span className="display block text-[19px]">PriceLens</span>
        <span className="mt-0.5 block text-[13px] text-mute">for Tata CLiQ</span>
      </span>
    </span>
  );
}

// Written out in full so the stylesheet keeps them.
const MARK: Record<Platform, string> = { tatacliq: 'shop shop-tatacliq', myntra: 'shop shop-myntra', ajio: 'shop shop-ajio' };
export function ShopMark({ shop, large }: { shop: Platform; large?: boolean }) {
  return <span aria-hidden className={`${MARK[shop]} ${large ? 'shop-lg' : ''}`}>{SHOP[shop].letter}</span>;
}

/** A product photo on its plate. `alt` empty when the name is right beside it. */
export function Photo({ src, alt = '', className = '', eager }: { src?: string | null; alt?: string; className?: string; eager?: boolean }) {
  return (
    <div className={`plate ${className}`}>
      {src
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={img(src)} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" />
        : <div className="grid h-full w-full place-items-center px-2 text-center text-[13px] text-mute">No photo</div>}
    </div>
  );
}

export function Notice({ tone = 'error', children, id, className = 'mb-5' }: { tone?: 'error' | 'info' | 'success' | 'warn'; children: ReactNode; id?: string; className?: string }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertCircle;
  const look = { error: 'tone-lose', success: 'tone-win', warn: 'tone-warn', info: 'tone-none' }[tone];
  return (
    <div id={id} role={tone === 'error' ? 'alert' : 'status'} className={`flex items-start gap-3 rounded px-4 py-3 text-[15px] ${look} ${className}`}>
      <Icon size={19} className="mt-0.5 flex-none" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** What a list says when it has nothing in it. */
export function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center md:py-20">
      <span className="mb-5 grid h-14 w-14 place-items-center rounded-full bg-sunk text-soft">{icon}</span>
      <h2 className="title-2">{title}</h2>
      {children && <p className="mt-2 max-w-md text-soft">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/** A native list with a drawn arrow, so it reads as something that opens. `className` sizes the box. */
export function Pick({ icon, className = '', field = '', ...rest }: { icon?: ReactNode; field?: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative inline-flex min-w-0 ${className}`}>
      {icon && <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2" aria-hidden>{icon}</span>}
      <select {...rest} className={`${field} !pr-10`} />
      <ChevronDown size={18} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" aria-hidden />
    </span>
  );
}

export const Busy = ({ size = 18 }: { size?: number }) => <Loader2 size={size} className="spin flex-none" aria-hidden />;

/**
 * A window. The browser's own <dialog> gives it a focus trap, Escape, an inert
 * page behind it and focus returned to what opened it.
 */
export function Window({ title, onClose, children, side, bottom, footer, width, hideTitle, className = '' }: {
  title: string; onClose: () => void; children: ReactNode; side?: boolean; /** Rises from the bottom edge, for choices made with a thumb. */ bottom?: boolean; /** Stays in place under what scrolls. */ footer?: ReactNode; width?: number; hideTitle?: boolean; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current;
    if (!d) return undefined;
    if (!d.open) d.showModal();
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = before; d.close(); };
  }, []);
  return (
    <dialog
      ref={ref} aria-label={title} className={`sheet ${side ? 'sheet-side' : bottom ? 'sheet-bottom' : 'sheet-centre'} ${className}`}
      style={width ? ({ '--w': `${width}px` } as React.CSSProperties) : undefined}
      onCancel={(e) => { e.preventDefault(); close.current(); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close.current(); }}
    >
      {!hideTitle && (
        <div className="sticky top-0 z-10 flex flex-none items-center justify-between gap-4 bg-ground px-5 py-4 md:px-7 md:py-5">
          <h2 className="title-2">{title}</h2>
          <button type="button" onClick={() => close.current()} className="btn btn-bare btn-icon -mr-2" aria-label="Close"><X size={22} /></button>
        </div>
      )}
      {footer ? <><div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>{footer}</> : children}
    </dialog>
  );
}

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: ReactNode; name?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={value === o.value} aria-label={o.name} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}
