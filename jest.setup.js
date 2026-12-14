/* global jest */
jest.mock('@react-native-async-storage/async-storage', () => {
  let store = {};
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async k => store[k] ?? null),
      setItem: jest.fn(async (k, v) => { store[k] = v; }),
      removeItem: jest.fn(async k => { delete store[k]; }),
      clear: jest.fn(async () => { store = {}; }),
    },
  };
});
