'use client';
import { use } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { MatchReport } from '@/components/MatchReport';
import { Shell } from '@/components/Shell';

/** A report has its own address, because people share and print it. */
export default function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Shell wide>
      <Link href="/reports" className="btn btn-bare no-print -ml-3 mb-2"><ArrowLeft size={18} aria-hidden /> All reports</Link>
      <div className="mx-auto max-w-[1480px]"><MatchReport productId={id} /></div>
    </Shell>
  );
}
