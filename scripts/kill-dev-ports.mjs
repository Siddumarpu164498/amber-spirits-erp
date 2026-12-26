#!/usr/bin/env node
/** Stops processes listening on the default web (5173) and API (4000) dev ports on Windows. */
import { execSync } from 'node:child_process';

const ports = [Number(process.env.WEB_DEV_PORT) || 5173, 4000];

if (process.platform !== 'win32') {
  console.log('kill-dev-ports: run manually, e.g. lsof -ti :5173 | xargs kill');
  process.exit(0);
}

for (const port of ports) {
  try {
    const out = execSync(`netstat -ano | findstr ":${port}" | findstr LISTENING`, { encoding: 'utf8' });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/\s+(\d+)\s*$/);
      if (m) pids.add(m[1]);
    }
    for (const pid of pids) {
      console.log(`Stopping PID ${pid} (port ${port})`);
      execSync(`taskkill /PID ${pid} /F`, { stdio: 'inherit' });
    }
  } catch {
  }
}
console.log('Ports cleared.');