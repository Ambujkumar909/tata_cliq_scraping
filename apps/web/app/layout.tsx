import type { Metadata, Viewport } from 'next';
import { Anek_Latin } from 'next/font/google';
import './globals.css';

// One family with a width axis: expanded for prices and headlines, normal for
// reading, condensed for dense tables. latin-ext carries the rupee sign.
const anek = Anek_Latin({ subsets: ['latin', 'latin-ext'], axes: ['wdth'], variable: '--font-sans', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'PriceLens for Tata CLiQ', template: '%s · PriceLens' },
  description: 'Compare every Tata CLiQ product with the same item on Myntra and Ajio: price, sizes and proof of the match.',
};

export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#f4f1f2' }, { media: '(prefers-color-scheme: dark)', color: '#120d12' }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the theme script may add .dark or .light before React hydrates.
    <html lang="en-IN" className={anek.variable} suppressHydrationWarning>
      <body>
        {/* The saved theme is applied before first paint, so it never flashes. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "try{var t=localStorage.getItem('pl-theme');if(t==='dark'||t==='light')document.documentElement.classList.add(t)}catch(e){}",
          }}
        />
        {children}
      </body>
    </html>
  );
}
