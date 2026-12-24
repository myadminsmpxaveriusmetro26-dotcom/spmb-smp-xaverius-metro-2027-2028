import { useEffect, useRef } from 'react';

interface OverlayHandler {
  id: string;
  priority: number;
  onBack: () => void;
}

const activeHandlers: OverlayHandler[] = [];
let rootExitHandler: { onWarnExit: () => void } | null = null;
let lastRootBackAt = 0;
let listenerAttached = false;
let suppressNextPopCount = 0;

function ensureGlobalPopstateListener() {
  if (listenerAttached || typeof window === 'undefined') return;
  listenerAttached = true;

  window.addEventListener('popstate', () => {
    if (suppressNextPopCount > 0) {
      suppressNextPopCount -= 1;
      return;
    }

    if (activeHandlers.length > 0) {
      // Pick highest priority; on tie, most recently registered
      let top = activeHandlers[0];
      for (let i = 1; i < activeHandlers.length; i++) {
        if (activeHandlers[i].priority >= top.priority) {
          top = activeHandlers[i];
        }
      }
      top.onBack();
      return;
    }

    if (rootExitHandler) {
      window.history.pushState({ __spmbRootSentinel: true }, '');
      const now = Date.now();
      if (now - lastRootBackAt < 250) {
        return;
      }
      lastRootBackAt = now;
      rootExitHandler.onWarnExit();
    }
  });
}

function registerHandler(handler: OverlayHandler) {
  const idx = activeHandlers.findIndex((h) => h.id === handler.id);
  if (idx !== -1) {
    activeHandlers.splice(idx, 1);
  }
  activeHandlers.push(handler);
}

function unregisterHandler(id: string) {
  const idx = activeHandlers.findIndex((h) => h.id === id);
  if (idx !== -1) {
    activeHandlers.splice(idx, 1);
  }
}

/**
 * Integrates an open modal, drawer, preview, or sub-navigation state with the
 * Android hardware / browser Back button via a single deterministic History stack.
 * Priority guide:
 * - ConfirmDialog: 500
 * - Document/Print Preview: 400
 * - Top-level Modal: 300
 * - Mobile Drawer: 200
 * - Sub-tab / Non-Dashboard section: 100
 */
export function useMobileBackGuard(
  active: boolean,
  onBack: () => void,
  priority = 300,
) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  const idRef = useRef<string>(
    `spmb-guard-${Math.random().toString(36).slice(2)}-${Date.now()}`,
  );
  const pushedRef = useRef(false);

  useEffect(() => {
    ensureGlobalPopstateListener();
    const id = idRef.current;

    if (!active) {
      unregisterHandler(id);
      if (pushedRef.current) {
        pushedRef.current = false;
        const currentState = window.history.state as { __spmbId?: string } | null;
        if (currentState?.__spmbId === id) {
          suppressNextPopCount += 1;
          window.history.back();
        }
      }
      return;
    }

    const handleBack = () => {
      pushedRef.current = false;
      onBackRef.current();
      // Keep sentinel state ready if the caller intentionally kept `active` true
      // (for example, opening an unsaved-changes confirmation dialog on Back)
      window.setTimeout(() => {
        if (
          activeHandlers.some((h) => h.id === id) &&
          !pushedRef.current
        ) {
          pushedRef.current = true;
          window.history.pushState({ __spmbGuard: true, __spmbId: id }, '');
        }
      }, 0);
    };

    registerHandler({ id, priority, onBack: handleBack });

    const currentState = window.history.state as { __spmbId?: string } | null;
    if (!pushedRef.current && currentState?.__spmbId !== id) {
      pushedRef.current = true;
      window.history.pushState({ __spmbGuard: true, __spmbId: id }, '');
    }

    return () => {
      unregisterHandler(id);
    };
  }, [active, priority]);

  useEffect(() => {
    const id = idRef.current;
    return () => {
      unregisterHandler(id);
      if (pushedRef.current) {
        pushedRef.current = false;
        const currentState = window.history.state as { __spmbId?: string } | null;
        if (currentState?.__spmbId === id) {
          suppressNextPopCount += 1;
          window.history.back();
        }
      }
    };
  }, []);
}

/**
 * Sentinel guard on the root Dashboard view so pressing Back on Android, iPhone,
 * or desktop browsers keeps the user on the Dashboard and opens the centered
 * exit confirmation dialog instead of leaving abruptly.
 */
export function useDashboardExitGuard(
  active: boolean,
  onWarnExit: () => void,
) {
  const onWarnRef = useRef(onWarnExit);
  onWarnRef.current = onWarnExit;

  useEffect(() => {
    if (typeof window === 'undefined' || !active) {
      rootExitHandler = null;
      return;
    }

    ensureGlobalPopstateListener();
    rootExitHandler = {
      onWarnExit: () => onWarnRef.current(),
    };

    const currentState = window.history.state as { __spmbRootSentinel?: boolean } | null;
    if (!currentState?.__spmbRootSentinel) {
      window.history.pushState({ __spmbRootSentinel: true }, '');
    }

    return () => {
      rootExitHandler = null;
    };
  }, [active]);
}
