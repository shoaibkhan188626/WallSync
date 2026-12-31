import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, PanResponder } from 'react-native';
import { storage } from '../../../services/storage';
import { useReducedMotion } from '../../../hooks/useReducedMotion';
import {
  DOUBLE_TAP_WINDOW_MS,
  resolveDetailsSwipe,
  resolveTap,
} from '../../../utils/detailsSwipe';

const ZOOM_HINT_STORAGE_KEY = 'wallsync:detailsZoomHintSeen';
const MIN_SCALE = 1;
const MAX_SCALE = 4;

function getTouchDistance(touches) {
  if (!touches || touches.length < 2) {
    return 0;
  }
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.hypot(dx, dy);
}

const clampOffset = (value, maxAxisOffset) =>
  Math.max(-maxAxisOffset, Math.min(maxAxisOffset, value));

/**
 * Pinch-zoom / pan / tap / swipe gesture engine for Wallpaper
 * Details, extracted verbatim from the screen: same thresholds,
 * damping, springs and tap timing. The screen supplies
 * onToggleHud (single tap), onDoubleTapFavourite and onSwipe
 * ('next' | 'previous' | 'close'); latest callbacks are read via
 * a ref so the once-created PanResponder never acts on stale
 * wallpaper/index state.
 */
export function useZoomPan({
  screenWidth,
  screenHeight,
  onToggleHud,
  onDoubleTapFavourite,
  onSwipe,
}) {
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(false);
  reducedMotionRef.current = reducedMotion;
  const [isZoomed, setIsZoomed] = useState(false);
  const [showZoomHint, setShowZoomHint] = useState(false);
  const tapTimerRef = useRef(null);
  const gestureHandlersRef = useRef({});

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const translateXAnim = useRef(new Animated.Value(0)).current;
  const translateYAnim = useRef(new Animated.Value(0)).current;

  const gestureStateRef = useRef({
    scale: 1,
    baseScale: 1,
    initialDistance: 0,
    isPinching: false,
    offsetX: 0,
    offsetY: 0,
    lastPanX: 0,
    lastPanY: 0,
    moved: false,
    lastTapTime: 0,
  });

  const animateToTransform = useCallback(
    (nextScale, nextX, nextY) => {
      const g = gestureStateRef.current;
      g.scale = nextScale;
      g.offsetX = nextX;
      g.offsetY = nextY;
      setIsZoomed(nextScale > 1.02);

      if (reducedMotionRef.current) {
        scaleAnim.setValue(nextScale);
        translateXAnim.setValue(nextX);
        translateYAnim.setValue(nextY);
        return;
      }
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: nextScale,
          friction: 7,
          tension: 120,
          useNativeDriver: true,
        }),
        Animated.spring(translateXAnim, {
          toValue: nextX,
          friction: 7,
          tension: 120,
          useNativeDriver: true,
        }),
        Animated.spring(translateYAnim, {
          toValue: nextY,
          friction: 7,
          tension: 120,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [scaleAnim, translateXAnim, translateYAnim],
  );

  const dismissZoomHint = useCallback(() => {
    setShowZoomHint(false);
    storage.setString(ZOOM_HINT_STORAGE_KEY, '1').catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    storage
      .getString(ZOOM_HINT_STORAGE_KEY)
      .then(seen => {
        if (!cancelled && !seen) {
          setShowZoomHint(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
    };
  }, []);

  const resetZoom = useCallback(() => {
    dismissZoomHint();
    animateToTransform(1, 0, 0);
  }, [dismissZoomHint, animateToTransform]);

  const handleTap = useCallback(() => {
    const now = Date.now();
    const g = gestureStateRef.current;
    const action = resolveTap({
      now,
      lastTapAt: g.lastTapTime,
      scale: g.scale,
    });

    if (action === 'single') {
      g.lastTapTime = now;
      if (tapTimerRef.current) {
        clearTimeout(tapTimerRef.current);
      }
      // Delay the HUD toggle by the double-tap window so a second
      // tap can cancel it instead of toggling then favouriting.
      tapTimerRef.current = setTimeout(() => {
        g.lastTapTime = 0;
        gestureHandlersRef.current.onToggleHud?.();
      }, DOUBLE_TAP_WINDOW_MS);
      return;
    }

    if (tapTimerRef.current) {
      clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
    g.lastTapTime = 0;
    dismissZoomHint();
    if (action === 'double-reset-zoom') {
      animateToTransform(1, 0, 0);
    } else {
      gestureHandlersRef.current.onDoubleTapFavourite?.();
    }
  }, [dismissZoomHint, animateToTransform]);

  // Refresh the ref after every render so the PanResponder always
  // acts on the current wallpaper/index/favourite state.
  useEffect(() => {
    gestureHandlersRef.current = {
      handleTap,
      onToggleHud,
      onDoubleTapFavourite,
      onSwipe,
    };
  });

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 3 || Math.abs(gesture.dy) > 3,

      onPanResponderGrant: evt => {
        const g = gestureStateRef.current;
        const touches = evt.nativeEvent.touches;
        g.moved = false;
        g.lastPanX = 0;
        g.lastPanY = 0;

        if (touches.length >= 2) {
          g.isPinching = true;
          g.initialDistance = getTouchDistance(touches);
          g.baseScale = g.scale;
        } else {
          g.isPinching = false;
        }
      },

      onPanResponderMove: (evt, gesture) => {
        const g = gestureStateRef.current;
        const touches = evt.nativeEvent.touches;

        if (Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5) {
          g.moved = true;
        }

        if (touches.length >= 2) {
          dismissZoomHint();
          g.moved = true;
          const currentDistance = getTouchDistance(touches);
          if (!g.isPinching || g.initialDistance <= 0) {
            g.isPinching = true;
            g.initialDistance = currentDistance;
            g.baseScale = g.scale;
            return;
          }

          const rawScale = g.baseScale * (currentDistance / g.initialDistance);
          const clampedScale = Math.max(
            MIN_SCALE,
            Math.min(MAX_SCALE, rawScale),
          );
          g.scale = clampedScale;
          scaleAnim.setValue(clampedScale);
          setIsZoomed(clampedScale > 1.02);
        } else if (!g.isPinching && g.scale > 1.02) {
          const deltaX = gesture.dx - g.lastPanX;
          const deltaY = gesture.dy - g.lastPanY;
          g.lastPanX = gesture.dx;
          g.lastPanY = gesture.dy;

          const maxX = ((g.scale - 1) * screenWidth) / 2;
          const maxY = ((g.scale - 1) * screenHeight) / 2;

          g.offsetX = clampOffset(g.offsetX + deltaX, maxX);
          g.offsetY = clampOffset(g.offsetY + deltaY, maxY);

          translateXAnim.setValue(g.offsetX);
          translateYAnim.setValue(g.offsetY);
        } else if (!g.isPinching && g.scale <= 1.02) {
          // Unzoomed drag-follow, damped: horizontal for
          // next/previous, downward for close. Touches starting on
          // the bottom sheet or similar rail never reach this
          // canvas responder, so their scrolling cannot trigger a
          // wallpaper swipe; dominance thresholds on release do
          // the rest.
          const horizontalDominant =
            Math.abs(gesture.dx) >= Math.abs(gesture.dy);
          translateXAnim.setValue(
            horizontalDominant ? clampOffset(gesture.dx * 0.35, 72) : 0,
          );
          translateYAnim.setValue(
            !horizontalDominant && gesture.dy > 0
              ? clampOffset(gesture.dy * 0.35, 72)
              : 0,
          );
        }
      },

      onPanResponderRelease: (_, gesture) => {
        const g = gestureStateRef.current;
        const wasPinching = g.isPinching;
        g.isPinching = false;
        g.initialDistance = 0;

        if (g.scale <= 1.02) {
          if (
            wasPinching ||
            g.offsetX !== 0 ||
            g.offsetY !== 0 ||
            g.scale !== 1
          ) {
            animateToTransform(1, 0, 0);
          }
        } else {
          const maxX = ((g.scale - 1) * screenWidth) / 2;
          const maxY = ((g.scale - 1) * screenHeight) / 2;
          const clampedX = clampOffset(g.offsetX, maxX);
          const clampedY = clampOffset(g.offsetY, maxY);
          if (clampedX !== g.offsetX || clampedY !== g.offsetY) {
            animateToTransform(g.scale, clampedX, clampedY);
          }
        }

        if (!g.moved && !wasPinching) {
          gestureHandlersRef.current.handleTap?.();
          return;
        }

        if (!wasPinching && g.scale <= 1.02) {
          const action = resolveDetailsSwipe({
            dx: gesture.dx,
            dy: gesture.dy,
            vx: gesture.vx,
            vy: gesture.vy,
            scale: g.scale,
          });
          if (action !== 'none') {
            gestureHandlersRef.current.onSwipe?.(action);
            return;
          }
          // Sub-threshold drag: spring the canvas back (instant
          // under reduced motion).
          if (reducedMotionRef.current) {
            translateXAnim.setValue(0);
            translateYAnim.setValue(0);
            return;
          }
          Animated.parallel([
            Animated.spring(translateXAnim, {
              toValue: 0,
              friction: 7,
              tension: 140,
              useNativeDriver: true,
            }),
            Animated.spring(translateYAnim, {
              toValue: 0,
              friction: 7,
              tension: 140,
              useNativeDriver: true,
            }),
          ]).start();
        }
      },
    }),
  ).current;

  const bounceCanvas = useCallback(
    direction => {
      if (reducedMotionRef.current) {
        translateXAnim.setValue(0);
        translateYAnim.setValue(0);
        return;
      }
      Animated.sequence([
        Animated.timing(translateXAnim, {
          toValue: direction === 'next' ? -28 : 28,
          duration: 110,
          useNativeDriver: true,
        }),
        Animated.spring(translateXAnim, {
          toValue: 0,
          friction: 6,
          tension: 140,
          useNativeDriver: true,
        }),
      ]).start();
      translateYAnim.setValue(0);
    },
    [translateXAnim, translateYAnim],
  );

  // Per-wallpaper gesture reset on swipe swap. translateX is
  // deliberately left for the incoming slide animation.
  const resetGesture = useCallback(() => {
    const g = gestureStateRef.current;
    g.scale = 1;
    g.baseScale = 1;
    g.offsetX = 0;
    g.offsetY = 0;
    g.lastTapTime = 0;
    setIsZoomed(false);
    scaleAnim.setValue(1);
    translateYAnim.setValue(0);
  }, [scaleAnim, translateYAnim]);

  const setCropScale = useCallback(
    nextScale => {
      const g = gestureStateRef.current;
      const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextScale));
      g.scale = clamped;
      g.baseScale = clamped;
      if (clamped <= 1.02) {
        g.offsetX = 0;
        g.offsetY = 0;
        translateXAnim.setValue(0);
        translateYAnim.setValue(0);
      }
      setIsZoomed(clamped > 1.02);
      scaleAnim.setValue(clamped);
    },
    [scaleAnim, translateXAnim, translateYAnim],
  );

  const currentCrop = useCallback(() => {
    const g = gestureStateRef.current;
    return {
      scale: g.scale,
      offsetX: screenWidth ? g.offsetX / screenWidth : 0,
      offsetY: screenHeight ? g.offsetY / screenHeight : 0,
    };
  }, [screenWidth, screenHeight]);

  return {
    panResponder,
    isZoomed,
    showZoomHint,
    dismissZoomHint,
    resetZoom,
    bounceCanvas,
    resetGesture,
    setCropScale,
    currentCrop,
    scaleAnim,
    translateXAnim,
    translateYAnim,
  };
}
