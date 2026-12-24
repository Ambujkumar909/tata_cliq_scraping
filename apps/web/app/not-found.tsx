import Link from 'next/link';
import { Logo } from '@/components/ui';

export const metadata = { title: 'Page not found' };
export default function NotFound() {
  return (
    <main className="stage grid min-h-[100dvh] place-items-center p-6 text-center">
      <div><div className="mb-10 flex justify-center"><Logo /></div><h1 className="display title-1">This page does not exist</h1><p className="mx-auto mt-3 max-w-[44ch] text-soft">The address may be mistyped, or the page may have moved.</p><Link href="/" className="btn btn-main mt-8">Go to the catalogue</Link></div>
    </main>
  );
}
