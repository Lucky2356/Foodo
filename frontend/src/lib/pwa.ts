import { useCallback, useEffect, useState } from 'react';
import { NATIVE_BUILD, STATIC_BUILD } from './config';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'foodo:pwa-install-dismissed';

function isDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function isStandalone(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/**
 * Registers the service worker with an explicit update prompt: a new version is activated only
 * when the user presses «Обновить», so an open menu is never reloaded unexpectedly. Updating the
 * app never touches IndexedDB (guest data stays). The Android app registers no service worker:
 * its updates come as APKs (src/native/updateStore.ts).
 */
export function usePwaUpdate(): { needRefresh: boolean; update: () => void } {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updater, setUpdater] = useState<null | ((reload?: boolean) => Promise<void>)>(null);
  useEffect(() => {
    if (NATIVE_BUILD || !('serviceWorker' in navigator) || import.meta.env.DEV) return;
    let cancelled = false;
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (cancelled) return;
        const update = registerSW({
          immediate: true,
          onNeedRefresh: () => setNeedRefresh(true),
          onRegisterError: () => undefined,
        });
        setUpdater(() => update);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return { needRefresh, update: () => void updater?.(true) };
}

/**
 * Exposes a deferred browser install prompt (`beforeinstallprompt`) when available on the web build.
 */
export function usePwaInstall(): { canInstall: boolean; install: () => Promise<boolean>; dismiss: () => void } {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(() => isDismissed());

  useEffect(() => {
    if (NATIVE_BUILD || isStandalone()) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') setPromptEvent(null);
    return outcome === 'accepted';
  }, [promptEvent]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage failure
    }
  }, []);

  return {
    canInstall: !NATIVE_BUILD && !isStandalone() && !dismissed && promptEvent !== null,
    install,
    dismiss,
  };
}

export const isStatic = STATIC_BUILD;
