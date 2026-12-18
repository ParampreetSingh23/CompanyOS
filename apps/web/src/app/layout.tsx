import type { Metadata, Viewport } from 'next';
import { Cal_Sans, Inter, JetBrains_Mono } from 'next/font/google';
import { Providers } from '@/components/providers';
import './globals.css';

// Cal Sans ships a single weight that is its "600" display cut; font-synthesis is off so it is never faux-bolded.
const cal = Cal_Sans({ subsets: ['latin'], weight: '400', variable: '--font-cal', display: 'swap', adjustFontFallback: false });
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Rabbitt AI', template: '%s · Rabbitt AI' },
  description: 'One workspace for chat, meetings, documents, projects and your calendar.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${cal.variable} ${inter.variable} ${jetbrains.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
