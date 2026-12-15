import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated } from 'react-native';

/**
 * Details status toast: message + tone + fade animation.
 * showStatus(message, tone, autoDismiss) — auto-dismisses after
 * 3.5s unless told not to (in-flight apply/download states).
 */
export function useToast() {
  const [statusMessage, setStatusMessage] = useState('');
  const [statusTone, setStatusTone] = useState('primary');
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef(null);

  useEffect(
    () => () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    },
    [],
  );

  const showStatus = useCallback(
    (message, tone = 'primary', autoDismiss = true) => {
      setStatusTone(tone);
      setStatusMessage(message);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      Animated.timing(toastOpacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
      if (autoDismiss) {
        toastTimerRef.current = setTimeout(() => {
          Animated.timing(toastOpacity, {
            toValue: 0,
            duration: 220,
            useNativeDriver: true,
          }).start(() => setStatusMessage(''));
        }, 3500);
      }
    },
    [toastOpacity],
  );

  return { statusMessage, statusTone, toastOpacity, showStatus };
}
