// The https address: the player's own ngrok, pointed at the server on this computer.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const stop = (message) => {
  console.error(message);
  process.exit(1);
};

export function openTunnel(port) {
  process.env.MERIDIAN_TRUST_PROXY = '1';
  // --inspect=false: ngrok's local request viewer would otherwise record passwords and tokens.
  const tunnel = spawn('ngrok', ['http', String(port), '--inspect=false', '--log=stdout', '--log-format=json'], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => tunnel.kill());
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
  tunnel.on('error', () => stop('Could not run ngrok. Install it from https://ngrok.com/download and try again.'));
  tunnel.on('exit', () => stop('The https tunnel closed.'));
  createInterface({ input: tunnel.stdout }).on('line', (line) => {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (entry.msg === 'started tunnel' && entry.url?.startsWith('https://')) {
      process.env.MERIDIAN_PUBLIC_URL = entry.url;
      console.log(`\nMeridian co-op is online.\n  You:     http://localhost:${port}\n  Friends: ${entry.url}\n\nPress Ctrl+C to go offline.`);
    } else if (entry.lvl === 'eror' || entry.lvl === 'crit') console.error(`ngrok: ${entry.err ?? entry.msg}`);
  });
}
