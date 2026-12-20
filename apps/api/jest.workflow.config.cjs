/**
 * Workflow test campaign, server lane (docs/audit/2026-12-20-workflow-test): the cases the browser lane cannot reach
 * because the local AI model is the fake keyword brain — recap, confirmation, pack offer, « cart » unfinished orders,
 * reminders. Here the model's tool calls are SCRIPTED (`fakeAi(app).script(...)`) and the real reply path runs.
 * Same infrastructure as `test:int` (own database on the embedded Postgres, a free Redis db). Rows are written by
 * `test/workflow/kit.ts` into `.local/qa/workflow-results/`, like the browser lane.
 */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/workflow/**/*.wf.spec.ts'],
  transform: { '^.+\\.ts$': ['@swc/jest'] },
  moduleNameMapper: { '^@api/(.*)$': '<rootDir>/src/$1' },
  globalSetup: '<rootDir>/test/setup/global-setup.cjs',
  globalTeardown: '<rootDir>/test/setup/global-teardown.cjs',
  setupFiles: ['<rootDir>/test/setup/env.cjs'],
  testTimeout: 120000,
  passWithNoTests: true,
};
