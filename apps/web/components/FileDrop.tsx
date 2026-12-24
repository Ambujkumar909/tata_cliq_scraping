'use client';
import { useRef, useState, type ReactNode } from 'react';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { Busy } from './ui';

/** Choosing a spreadsheet, by press or by dropping it. */
export function FileDrop({ file, busy, hint, onFile }: { file: File | null; busy?: boolean; hint: ReactNode; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <button type="button" onClick={() => input.current?.click()} aria-busy={busy}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
        className={`flex w-full flex-col items-center rounded-lg border-2 border-dashed px-5 py-9 text-center transition-colors ${over ? 'border-act bg-sunk' : 'border-edge hover:bg-sunk'}`}>
        <span className="grid h-12 w-12 place-items-center rounded-full bg-sunk text-soft">{busy ? <Busy /> : file ? <FileSpreadsheet size={22} aria-hidden /> : <Upload size={22} aria-hidden />}</span>
        <span className="mt-3 max-w-full break-words text-[17px] font-semibold">{busy ? 'Reading the file' : file ? file.name : 'Choose a file, or drop it here'}</span>
        <span className="mt-1 text-[14px] text-soft">{file && !busy ? 'Press to choose a different file' : hint}</span>
      </button>
      {/* The value is cleared so that the same file can be chosen again after a fix. */}
      <input ref={input} type="file" accept=".xlsx,.xlsm,.csv" className="hidden" tabIndex={-1} aria-hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </>
  );
}
