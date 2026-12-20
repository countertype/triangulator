// Run the benchmark before the tests so that the tests do not affect V8 feedback
await import('./bench-sweeps.mjs');
await import('../js/test/check-fast.mjs');
