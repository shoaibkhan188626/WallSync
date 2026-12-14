module.exports = {
  preset: '@react-native/jest-preset',
  transform: { '^.+\\.(js|jsx|ts|tsx)$': 'babel-jest' },
  transformIgnorePatterns: [
    'node_modules/(?!(react-native|@react-native|@react-navigation|lucide-react-native)/)',
  ],
  moduleNameMapper: { '^lucide-react-native$': '<rootDir>/__mocks__/lucide.js' },
  setupFiles: ['<rootDir>/jest.setup.js'],
};
