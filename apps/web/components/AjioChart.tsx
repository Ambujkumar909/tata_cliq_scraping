'use client';
/**
 * The size chart that stands for the Ajio listing when Ajio's own could not be
 * read: from the same product on Myntra, or from the brand's other listings.
 * Always headed with where it came from, and never compared as if it were Ajio's.
 */
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { AjioChart as Chart } from '@/lib/types';
import { plain } from '@/lib/messages';
import { whenIn } from './Shell';
import { Segments, ShopMark } from './ui';

type Unit = 'inch' | 'cm';
type Value = Chart['sizes'][number]['measurements'][number];
const num = (n: number, unit: Unit) => String(Number(n.toFixed(unit === 'inch' ? 2 : 1)));
function text(v: Value | undefined, unit: Unit) {
  const r = unit === 'inch' ? v?.inchRange : v?.cmRange, n = unit === 'inch' ? v?.inch : v?.cm;
  return r ? `${num(r[0], unit)} to ${num(r[1], unit)}` : n == null ? null : num(n, unit);
}

export function AjioChart({ chart }: { chart: Chart }) {
  const [unit, setUnit] = useState<Unit>('inch');
  const names = [...new Set(chart.sizes.flatMap((s) => s.measurements.map((m) => m.name)))];
  if (chart.route === 'missing' || !names.length) {
    return <p className="mt-6 flex items-start gap-3 text-[15px] text-soft"><ShopMark shop="ajio" /><span>{plain(chart.message, 'No size chart was found for the Ajio listing.')}</span></p>;
  }
  const body = chart.sizes.some((s) => s.measurements.some((m) => m.measures === 'body'));
  return (
    <section aria-labelledby="ajio-chart" className="card mt-6 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-4 p-5 md:p-7">
        <div className="min-w-0">
          <h3 id="ajio-chart" className="flex items-center gap-2.5 text-[18px] font-semibold"><ShopMark shop="ajio" />Sizes for the Ajio listing</h3>
          <p className="mt-1 text-soft">{chart.source}{chart.readAt ? `, read ${whenIn(chart.readAt)}` : ''}. Ajio’s own chart may differ.</p>
        </div>
        <Segments label="Unit" value={unit} onChange={setUnit} options={[{ value: 'inch', label: 'Inches' }, { value: 'cm', label: 'Centimetres' }]} />
      </div>
      <div className="scroll-x scroll-hint border-t border-line" tabIndex={0} role="region" aria-labelledby="ajio-chart">
        <table className="num w-full border-separate border-spacing-0 text-[15px]">
          <thead><tr><th scope="col" className="sticky left-0 bg-surface px-4 py-3 text-left font-semibold md:pl-7">Size</th>{names.map((n) => <th key={n} scope="col" className="whitespace-nowrap px-4 py-3 text-right font-semibold">{n}</th>)}</tr></thead>
          <tbody>{chart.sizes.map((s) => (
            <tr key={s.size}>
              <th scope="row" className="sticky left-0 border-t border-line bg-surface px-4 py-3 text-left font-bold md:pl-7">{s.size}{s.brandSize && s.brandSize !== s.size && <span className="block text-[13px] font-normal text-mute">Brand size {s.brandSize}</span>}</th>
              {names.map((n) => { const t = text(s.measurements.find((m) => m.name === n), unit); return <td key={n} className={`whitespace-nowrap border-t border-line px-4 py-3 text-right ${t ? '' : 'text-mute'}`}>{t ?? 'None'}</td>; })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {(body || chart.links.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-6 border-t border-line px-5 py-3 text-[14px] text-soft md:px-7">
          {body && <span>Some measurements are of the body, not the garment.</span>}
          {chart.links.slice(0, 5).map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" className="no-print inline-flex min-h-[44px] items-center gap-1 font-semibold text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">{chart.links.length === 1 ? 'See the source' : `Source ${i + 1}`}<ExternalLink size={13} aria-hidden /></a>)}
        </div>
      )}
    </section>
  );
}
