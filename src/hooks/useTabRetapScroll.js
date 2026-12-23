import { useEffect, useRef } from 'react';

/**
 * Re-tapping the already-focused tab runs onRetap (scroll to top).
 *
 * The scroll is deferred to a microtask so the whole tabPress
 * dispatch finishes first (WS78): a listener registered after
 * this screen's may still preventDefault(), and checking
 * event.defaultPrevented synchronously inside our own listener
 * would miss that cancellation and scroll anyway. Focus is also
 * re-checked at dispatch-complete time, so arriving from another
 * tab never scrolls.
 */
export function useTabRetapScroll(navigation, onRetap) {
  const onRetapRef = useRef(onRetap);
  useEffect(() => {
    onRetapRef.current = onRetap;
  }, [onRetap]);

  useEffect(() => {
    if (!navigation?.addListener) {
      return undefined;
    }
    let cancelled = false;
    const unsubscribe = navigation.addListener('tabPress', event => {
      const wasFocused = Boolean(navigation.isFocused?.());
      const defer =
        typeof queueMicrotask === 'function'
          ? queueMicrotask
          : callback => Promise.resolve().then(callback);
      defer(() => {
        if (cancelled || event?.defaultPrevented || !wasFocused) {
          return;
        }
        if (!navigation.isFocused?.()) {
          return;
        }
        onRetapRef.current?.();
      });
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [navigation]);
}

export default useTabRetapScroll;
