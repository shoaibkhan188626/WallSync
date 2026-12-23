import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * useReducedMotion() -> boolean
 *
 * True when the OS "reduce motion" accessibility setting is on.
 * Reads the initial value asynchronously and subscribes to changes.
 * Falls back to false (motion allowed) if the platform API is missing
 * or errors, so callers can always treat the result as a boolean.
 */
export function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    let subscription;

    try {
      const initial = AccessibilityInfo.isReduceMotionEnabled?.();
      if (initial && typeof initial.then === 'function') {
        initial
          .then(enabled => {
            if (mounted) {
              setReducedMotion(Boolean(enabled));
            }
          })
          .catch(() => {});
      }

      subscription = AccessibilityInfo.addEventListener?.(
        'reduceMotionChanged',
        enabled => {
          if (mounted) {
            setReducedMotion(Boolean(enabled));
          }
        },
      );
    } catch (error) {
      // Keep the false fallback; motion stays enabled.
    }

    return () => {
      mounted = false;
      try {
        if (subscription && typeof subscription.remove === 'function') {
          subscription.remove();
        } else if (
          typeof AccessibilityInfo.removeEventListener === 'function'
        ) {
          AccessibilityInfo.removeEventListener('reduceMotionChanged');
        }
      } catch (error) {
        // Nothing to clean up if the platform already dropped it.
      }
    };
  }, []);

  return reducedMotion;
}

export default useReducedMotion;
