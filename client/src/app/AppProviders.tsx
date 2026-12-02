import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { useEffect, type PropsWithChildren } from 'react';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { Toaster } from '@/components/ui/sonner';
import { useCompanyProfile } from '@/hooks/useCompanyProfile';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});

function CompanyBootstrapSync() {
  const { tradeName, themeKey } = useCompanyProfile();

  useEffect(() => {
    if (tradeName) {
      document.title = tradeName;
    }
  }, [tradeName]);

  useEffect(() => {
    if (!themeKey) return;
    if (themeKey === 'default') {
      delete document.documentElement.dataset.brandTheme;
    } else {
      document.documentElement.dataset.brandTheme = themeKey;
    }
    try {
      localStorage.setItem('fire-safety-brand-theme', themeKey);
    } catch {
      // Ignore storage quota or privacy-mode errors
    }
  }, [themeKey]);

  return null;
}

export function AppProviders({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>
      <CompanyBootstrapSync />
      <MotionConfig reducedMotion="user">
        <ThemeProvider>{children}<Toaster closeButton richColors /></ThemeProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
