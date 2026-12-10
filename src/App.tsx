import { useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { VisualEraProvider } from './hooks/useVisualEra';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OpeningIntro } from './components/OpeningIntro';
import { LandingPage } from './pages/LandingPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { BuilderDashboard } from './dashboards/BuilderDashboard';
import { ContractorDashboard } from './dashboards/ContractorDashboard';
import { WorkerDashboard } from './dashboards/WorkerDashboard';
import { AgnesHoverProvider } from './components/agnes';
import { BB_EASE, GlassAmbientBackdrop } from './components/ui/MotionPrimitives';

function AppRouter() {
  const { isAuthenticated, firebaseUser, account, authReady, loadingAccount, activeRole } =
    useAuth();
  const [showIntro, setShowIntro] = useState<boolean>(() => {
    try {
      return !sessionStorage.getItem('bb_intro_seen');
    } catch {
      return true;
    }
  });

  const handleIntroComplete = () => {
    try {
      sessionStorage.setItem('bb_intro_seen', '1');
    } catch {
      // Ignore storage errors inside restricted frames
    }
    setShowIntro(false);
  };

  if (!authReady || (firebaseUser && loadingAccount)) {
    return (
      <div className="relative min-h-screen bg-[#07070B] text-white flex items-center justify-center p-6 overflow-hidden">
        <GlassAmbientBackdrop theme="dark" />
        <div className="relative z-10 bb-glass-dark-elevated rounded-2xl px-8 py-6 flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-red-500" />
          <span className="font-display text-sm font-semibold tracking-tight text-white">
            Bhritak <span className="text-red-500">Bandhu</span>
          </span>
          <span className="text-xs text-zinc-400">Initializing workspace...</span>
        </div>
      </div>
    );
  }

  const viewKey = !isAuthenticated
    ? 'landing'
    : !account
      ? 'onboarding'
      : activeRole === 'builder'
        ? 'builder'
        : activeRole === 'contractor'
          ? 'contractor'
          : 'worker';

  return (
    <>
      {showIntro && <OpeningIntro onComplete={handleIntroComplete} />}
      <AnimatePresence mode="wait">
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.28, ease: BB_EASE }}
        >
          {viewKey === 'landing' ? (
            <LandingPage onReplayIntro={() => setShowIntro(true)} />
          ) : viewKey === 'onboarding' ? (
            <OnboardingPage />
          ) : viewKey === 'builder' ? (
            <BuilderDashboard />
          ) : viewKey === 'contractor' ? (
            <ContractorDashboard />
          ) : (
            <WorkerDashboard />
          )}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <VisualEraProvider>
          <AgnesHoverProvider>
            <AuthProvider>
              <AppRouter />
            </AuthProvider>
          </AgnesHoverProvider>
        </VisualEraProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
