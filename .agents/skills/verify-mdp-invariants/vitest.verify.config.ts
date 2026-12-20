import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['.agents/skills/verify-mdp-invariants/scripts/mdp-invariants.test.ts'],
    testTimeout: 120000,
  },
});
