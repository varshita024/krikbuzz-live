import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz_test',
      JWT_SECRET: 'test-secret-test-secret-test-secret',
      ADMIN_EMAIL: 'admin@test.dev',
      ADMIN_PASSWORD: 'admin-password-1',
      BALL_INTERVAL_MS: '500',
      SIM_ENABLED: 'false',
      LLM_PROVIDER: 'mock',
    },
  },
});
