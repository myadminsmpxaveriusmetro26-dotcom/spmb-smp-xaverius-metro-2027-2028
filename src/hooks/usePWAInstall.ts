import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type PwaDeviceType = 'android' | 'ios' | 'desktop';
export type PwaInstallStatus = 'installed' | 'ready' | 'not_installed';

let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
let globalAppInstalled = false;
const promptListeners = new Set<() => void>();

function notifyPromptListeners() {
  promptListeners.forEach((cb) => cb());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyPromptListeners();
  });

  window.addEventListener('appinstalled', () => {
    globalAppInstalled = true;
    globalDeferredPrompt = null;
    notifyPromptListeners();
  });
}

function detectDeviceType(): {
  deviceType: PwaDeviceType;
  isIOS: boolean;
  isAndroid: boolean;
  browserLabel: string;
} {
  if (typeof navigator === 'undefined') {
    return {
      deviceType: 'desktop',
      isIOS: false,
      isAndroid: false,
      browserLabel: 'Browser',
    };
  }
  const ua = navigator.userAgent.toLowerCase();
  const isIOS =
    /iphone|ipad|ipod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /android/.test(ua);
  const deviceType: PwaDeviceType = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  let browserLabel = 'Browser Web';
  if (/edg\//.test(ua)) browserLabel = 'Microsoft Edge';
  else if (/chrome|crios/.test(ua) && !/edg|opr/.test(ua)) browserLabel = 'Google Chrome';
  else if (/safari/.test(ua) && !/chrome|crios/.test(ua)) browserLabel = 'Safari';
  else if (/firefox|fxios/.test(ua)) browserLabel = 'Mozilla Firefox';

  return { deviceType, isIOS, isAndroid, browserLabel };
}

function checkStandaloneInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    globalAppInstalled ||
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(globalDeferredPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    checkStandaloneInstalled(),
  );
  const [swReady, setSwReady] = useState<boolean>(false);
  const [isSecure, setIsSecure] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.isSecureContext : true,
  );
  const [{ deviceType, isIOS, isAndroid, browserLabel }] = useState(() =>
    detectDeviceType(),
  );

  useEffect(() => {
    setIsSecure(window.isSecureContext);

    const syncState = () => {
      setDeferredPrompt(globalDeferredPrompt);
      if (checkStandaloneInstalled()) {
        setIsInstalled(true);
      }
    };

    promptListeners.add(syncState);
    syncState();

    // Check Chromium getInstalledRelatedApps API if supported for real install detection
    const navWithRelated = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string }>>;
    };
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            setIsInstalled(true);
          }
        })
        .catch(() => {});
    }

    // Check Service Worker registration status
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          setSwReady(Boolean(reg?.active || reg?.installing || reg?.waiting || navigator.serviceWorker.controller));
        })
        .catch(() => {});
    }

    const mqStandalone = window.matchMedia('(display-mode: standalone)');
    const onDisplayChange = () => {
      if (checkStandaloneInstalled()) {
        setIsInstalled(true);
      }
    };
    mqStandalone.addEventListener('change', onDisplayChange);

    return () => {
      promptListeners.delete(syncState);
      mqStandalone.removeEventListener('change', onDisplayChange);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt || globalDeferredPrompt;
    if (!promptEvent) return 'unavailable';
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      globalAppInstalled = true;
      globalDeferredPrompt = null;
      setIsInstalled(true);
      setDeferredPrompt(null);
      notifyPromptListeners();
      return 'accepted';
    }
    return 'dismissed';
  };

  const installStatus: PwaInstallStatus = isInstalled
    ? 'installed'
    : deferredPrompt
      ? 'ready'
      : 'not_installed';

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    installStatus,
    isIOS,
    isAndroid,
    deviceType,
    browserLabel,
    swReady,
    isSecure,
    install,
  };
}
