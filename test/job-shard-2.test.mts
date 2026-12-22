// Shard 2 of the job lifecycle tests: see the comment at the top of test/job.test.mts.
await import(new URL('./job.test.mts?shard=2', import.meta.url).href);
