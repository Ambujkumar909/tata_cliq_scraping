import type { Viewport } from 'next';
import { Cormorant } from 'next/font/google';

// The pages before the door: sign-in, first setup, an invitation, a new
// password. One length of silk behind all of them, and one serif, for their
// titles only. Styles are under .silk in app/globals.css.
const serif = Cormorant({ subsets: ['latin'], weight: '400', variable: '--font-serif', display: 'swap' });

export const viewport: Viewport = { themeColor: '#2a0d20' };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className={`silk ${serif.variable}`}><div className="silk-cloth" aria-hidden />{children}</div>;
}
