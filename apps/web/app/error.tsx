'use client';
/** Shown if a screen fails to draw. The cause goes to the browser's own log, never to the reader. */
import { useEffect } from 'react';
import { Logo } from '@/components/ui';

export default function ScreenError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main className="stage grid min-h-[100dvh] place-items-center p-6 text-center">
      <div role="alert"><div className="mb-10 flex justify-center"><Logo /></div><h1 className="display title-1">This page could not be shown</h1><p className="mx-auto mt-3 max-w-[44ch] text-soft">Your saved work is not affected. Try again, or go back to the catalogue.</p>
        <div className="mt-8 flex justify-center gap-3"><button type="button" onClick={reset} className="btn btn-main">Try again</button><a href="/" className="btn btn-line">Go to the catalogue</a></div></div>
    </main>
  );
}
