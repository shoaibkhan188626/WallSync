import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * useReducedMotion() -> boolean
 *
 * True when the OS "reduce motion" accessibility setting is on.
 * Conservative initial value: true until the platform answers, so
 * no decorative motion runs before the setting is known. If the
 * platform API is missing or errors, motion stays reduced rather
 * than animating against an unknown accessibility preference.
 */
export function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(true);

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
      // Keep the conservative fallback; motion stays reduced.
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
