import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

try {
  const snapshot = JSON.parse(
    readFileSync(join(tmpdir(), 'student-portal-worker-health.json'), 'utf8'),
  ) as { healthy: boolean; pid: number; timestamp: number };
  process.kill(snapshot.pid, 0);
  if (!snapshot.healthy || Date.now() - snapshot.timestamp > 60_000)
    process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
