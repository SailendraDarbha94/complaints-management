import type { Metadata } from 'next';
import { Suspense } from 'react';
import { API_URL } from '@/lib/api';
import { frameIdentity, frameNavCounts } from '@/lib/frame-identity';
import { AppFrame } from './components/app-frame';
import { NavigationProgress } from './components/navigation-progress';
import './globals.css';
import './screens.css';

export const metadata: Metadata = {
  title: 'Complaints Register — KSDC',
  description: 'Karnataka State Dental Council complaints register and follow-up queue',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Only whether to draw the sidebar, whose name it shows and the counts beside its links,
  // asked together. Never a gate: each page still calls officerOnly() before it fetches
  // anything (lib/frame-identity.ts says why). Neither throws: a failure draws no sidebar,
  // or a sidebar without counts.
  const [identity, counts] = await Promise.all([frameIdentity(), frameNavCounts()]);
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
      </head>
      <body>
        {/* Suspense because it reads the search params; it renders nothing until clicked. */}
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {/* The progress bar stays outside the frame on purpose: it is position: fixed, and
            the framed content wrapper is a size container, which would re-anchor it. */}
        <AppFrame identity={identity} counts={counts} apiUrl={process.env.NEXT_PUBLIC_API_URL ?? API_URL}>
          {children}
        </AppFrame>
      </body>
    </html>
  );
}
