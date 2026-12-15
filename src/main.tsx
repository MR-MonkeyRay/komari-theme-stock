import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/tokens.css'
import './styles/base.css'
import './styles/chrome.css'
import './styles/board.css'
import './styles/detail.css'

import * as Tooltip from '@radix-ui/react-tooltip'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LazyMotion, MotionConfig } from 'motion/react'
import { NuqsAdapter } from 'nuqs/adapters/react-router/v8'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import App from './App.tsx'
import { CrashBoundary } from './components/CrashBoundary'
import { i18nReady } from './i18n'
import { isPermanent, recordRpcError } from './lib/rpc'

const loadMotionFeatures = () => import('./components/motionFeatures').then((m) => m.default)

const queryClient = new QueryClient({
  // Observe all queries and mutations centrally so any JSON-RPC -32601 (Method not found) response
  // surfaces the minimum Komari version banner.
  queryCache: new QueryCache({ onError: recordRpcError }),
  mutationCache: new MutationCache({ onError: recordRpcError }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => !isPermanent(error) && failureCount < 2,
      refetchOnWindowFocus: false,
      staleTime: 1000,
    },
  },
})

// Await the active locale chunk before first mount to avoid untranslated text flashes.
void i18nReady.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <CrashBoundary area="app">
        <QueryClientProvider client={queryClient}>
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            {/* Sync board search, group tab, quick filter, and sort with URL query parameters (src/lib/board.ts). */}
            <NuqsAdapter>
              <MotionConfig reducedMotion="user">
                <LazyMotion features={loadMotionFeatures} strict>
                  {/* Open tooltips after a brief rest, skip delay while moving across triggers, and dismiss immediately on pointer leave. */}
                  <Tooltip.Provider delayDuration={400} skipDelayDuration={300} disableHoverableContent>
                    <App />
                  </Tooltip.Provider>
                </LazyMotion>
              </MotionConfig>
            </NuqsAdapter>
          </BrowserRouter>
        </QueryClientProvider>
      </CrashBoundary>
    </StrictMode>,
  ),
)
