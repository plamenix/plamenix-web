import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The first run creates the Firebird metadata database, and parallel
    // test files all wait on it. The default 10 s hook budget is too
    // tight for that on a cold machine.
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
});
