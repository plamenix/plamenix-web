import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@plamenix/ui';
import { App } from '@/App';
import { hasApiToken } from '@/transport/fetch';
import '@/styles/globals.css';

/**
 * Shown in production when the tab has no token, for example after the
 * URL was opened without the `#token=` fragment. Without it every
 * request 401s and the app looks broken.
 */
function SignInNotice() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 560, margin: '15vh auto', padding: 24 }}>
      <h1 style={{ fontSize: 20, marginBottom: 12 }}>Sign-in needed</h1>
      <p style={{ lineHeight: 1.5 }}>
        Open the address printed in the terminal where the Plamenix server is running. It ends in{' '}
        <code>#token=…</code>, and that part is what signs this browser tab in.
      </p>
    </main>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

const container = document.getElementById('root');
if (!container) throw new Error('root element missing');

createRoot(container).render(
  <StrictMode>
    {/* Outside the query provider so a failure in the provider's own
        tree is caught too. Without a boundary, any uncaught render
        error unmounts the whole root — a white page with no
        explanation and every open tab's state gone. */}
    <ErrorBoundary>
      {import.meta.env.PROD && !hasApiToken() ? (
        <SignInNotice />
      ) : (
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
);
