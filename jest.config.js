// Two test groups:
//   app   - React Native code (screen, controls, hook, API client) in a simulated RN environment
//   robot - the mock robot server and the app's API client talking to it over real HTTP
// The slow build checks live in test/build and run with `npm run test:build`.
module.exports = {
  projects: [
    {
      displayName: 'app',
      preset: 'jest-expo',
      testMatch: ['<rootDir>/test/app/**/*.test.ts?(x)'],
    },
    {
      displayName: 'robot',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/test/robot/**/*.test.ts'],
      transform: { '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
    },
  ],
};
