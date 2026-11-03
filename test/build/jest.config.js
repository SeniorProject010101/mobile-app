// Slow checks that the app type-checks and bundles for every platform.
// Run with `npm run test:build`.
module.exports = {
  rootDir: '../..',
  displayName: 'build',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/build/**/*.test.ts'],
  transform: { '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
};
