// Shard 1 of the job lifecycle tests: see the comment at the top of test/job.test.mts.
await import(new URL('./job.test.mts?shard=1', import.meta.url).href);
