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
  // Watch every query and mutation in one place so a -32601 (Method not found) from any feature
  // — including charts, sparklines, or ping stats — surfaces the minimum Komari version notice.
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

// The first render waits for the visitor's language (a small chunk), so no text changes under them.
void i18nReady.then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <CrashBoundary area="app">
        <QueryClientProvider client={queryClient}>
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            {/* The board's search, group, filter and sort live in the URL query (lib/board.ts). */}
            <NuqsAdapter>
              <MotionConfig reducedMotion="user">
                <LazyMotion features={loadMotionFeatures} strict>
                  {/* Hints open after a short rest, then at once while moving between triggers; they
                      close when the pointer leaves the trigger, so none sits over what it points at. */}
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
