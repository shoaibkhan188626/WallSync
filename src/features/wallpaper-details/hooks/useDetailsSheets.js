import { useCallback, useReducer } from 'react';

// Sheet/modal visibility flags for Wallpaper Details, as one
// reducer instead of five independent useStates: cross-links
// (info -> attribution) and reset-on-wallpaper-swap are single
// atomic transitions.
const initialSheets = {
  picker: false,
  apply: false,
  studio: false,
  attribution: false,
  info: false,
};

function sheetsReducer(state, action) {
  switch (action.type) {
    case 'set':
      return { ...state, [action.sheet]: action.visible };
    case 'openAttributionFromInfo':
      return { ...state, info: false, attribution: true };
    case 'reset':
      return initialSheets;
    default:
      return state;
  }
}

export function useDetailsSheets({ initialInfoVisible = false } = {}) {
  const [sheets, dispatch] = useReducer(sheetsReducer, {
    ...initialSheets,
    info: initialInfoVisible,
  });

  const setSheet = useCallback((sheet, visible) => {
    dispatch({ type: 'set', sheet, visible });
  }, []);
  const resetSheets = useCallback(() => dispatch({ type: 'reset' }), []);
  const openAttributionFromInfo = useCallback(
    () => dispatch({ type: 'openAttributionFromInfo' }),
    [],
  );

  return { sheets, setSheet, resetSheets, openAttributionFromInfo };
}
