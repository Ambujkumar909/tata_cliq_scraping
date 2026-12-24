/**
 * A garment outline with the measurement in question drawn on it, so nobody has
 * to guess what "Front rise" is. Nothing is drawn for a measurement it has no
 * place for.
 */
type Line = [x1: number, y1: number, x2: number, y2: number];
interface Shape { outline: string; detail?: string; lines: Record<string, Line> }

const TOP: Shape = {
  outline: 'M76 28 L52 38 L20 92 L42 108 L58 86 L58 206 H142 V86 L158 108 L180 92 L148 38 L124 28 Q100 48 76 28 Z',
  detail: 'M76 28 Q100 58 124 28',
  lines: {
    Chest: [58, 92, 142, 92], Waist: [58, 142, 142, 142], Hip: [58, 196, 142, 196], Shoulder: [52, 38, 148, 38], Neck: [76, 30, 124, 30],
    Length: [100, 44, 100, 206], 'Front Length': [100, 44, 100, 206], 'Back Length': [100, 34, 100, 206], 'Sleeve Length': [148, 38, 171, 98], Cuff: [158, 108, 180, 92],
  },
};
const BOTTOM: Shape = {
  outline: 'M60 24 H140 L154 212 H112 L100 92 L88 212 H46 Z',
  detail: 'M59 38 H141 M100 38 V92',
  lines: {
    Waist: [60, 28, 140, 28], Hip: [56, 76, 144, 76], 'Front Rise': [100, 26, 100, 90], Inseam: [103, 96, 114, 210], Outseam: [143, 26, 156, 210], Length: [143, 26, 156, 210],
    Thigh: [52, 104, 97, 104], 'Leg Opening': [46, 208, 88, 208],
  },
};
const SHOE: Shape = {
  outline: 'M24 150 Q22 112 44 104 L92 96 Q104 118 134 126 L166 134 Q184 140 182 160 Q182 170 170 170 H36 Q24 170 24 150 Z',
  detail: 'M24 156 H182',
  lines: { 'Foot Length': [30, 186, 178, 186] },
};
const shapeFor = (all: string[]) => (all.includes('Foot Length') ? SHOE
  : all.some((a) => ['Chest', 'Shoulder', 'Sleeve Length', 'Neck', 'Front Length', 'Back Length'].includes(a)) ? TOP
  : all.some((a) => ['Inseam', 'Outseam', 'Front Rise', 'Thigh', 'Leg Opening', 'Waist', 'Hip'].includes(a)) ? BOTTOM : null);

export function GarmentFigure({ axis, all, className = '' }: { axis: string; all: string[]; className?: string }) {
  const shape = shapeFor(all);
  const line = shape?.lines[axis];
  if (!shape || !line) return null;
  const [x1, y1, x2, y2] = line;
  return (
    <svg viewBox="0 0 200 224" role="img" aria-label={`Where ${axis.toLowerCase()} is measured`} className={className}>
      <path d={shape.outline} fill="var(--sunk)" stroke="var(--edge)" strokeWidth="1.6" strokeLinejoin="round" />
      {shape.detail && <path d={shape.detail} fill="none" stroke="var(--edge)" strokeWidth="1.2" />}
      <path d={`M${x1} ${y1}L${x2} ${y2}`} stroke="var(--ink)" strokeWidth="3.4" strokeLinecap="round" />
      <circle cx={x1} cy={y1} r="5.5" fill="var(--ink)" /><circle cx={x2} cy={y2} r="5.5" fill="var(--ink)" />
    </svg>
  );
}
