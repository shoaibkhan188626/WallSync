import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';

/**
 * Details status toast: message + tone + fade animation.
 * showStatus(message, tone, autoDismiss) — auto-dismisses after
 * 3.5s unless told not to (in-flight apply/download states).
 * With reduced motion the fades are skipped (instant show/hide);
 * the 3.5s reading time is kept.
 */
export function useToast() {
  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone, setStatusTone] = useState('primary');
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef(null);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        if (mounted) reducedMotionRef.current = Boolean(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      enabled => {
        reducedMotionRef.current = Boolean(enabled);
      },
    );
    return () => {
      mounted = false;
      subscription?.remove?.();
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showStatus = useCallback(
    (message, tone = 'primary', autoDismiss = true) => {
      setStatusTone(tone);
      setStatusMessage(message);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      const reduced = reducedMotionRef.current;
      if (reduced) {
        toastOpacity.setValue(1);
      } else {
        Animated.timing(toastOpacity, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }).start();
      }
      if (autoDismiss) {
        toastTimerRef.current = setTimeout(() => {
          if (reducedMotionRef.current) {
            toastOpacity.setValue(0);
            setStatusMessage('');
          } else {
            Animated.timing(toastOpacity, {
              toValue: 0,
              duration: 220,
              useNativeDriver: true,
            }).start(() => setStatusMessage(''));
          }
        }, 3500);
      }
    },
    [toastOpacity],
  );

  return { statusMessage, statusTone, toastOpacity, showStatus };
}
