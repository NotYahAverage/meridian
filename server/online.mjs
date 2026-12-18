// npm run online: the co-op server with an https address for friends elsewhere, through
// your own ngrok (https://ngrok.com; sign in once with `ngrok config add-authtoken`).
//
// Host from http://localhost:8787, friends use the https link. The host's updates then stay
// on this computer; sent through a free ngrok plan they would use up its monthly allowance.
// ngrok ends the encryption on its own servers, so it could read what passes through.
//
// Any other https tunnel works with `npm run coop` and two environment variables:
// MERIDIAN_PUBLIC_URL (its address) and MERIDIAN_TRUST_PROXY=1.
import { createRelay } from './relay.mjs';
import { openTunnel } from './tunnel.mjs';

const port = Number(process.env.PORT ?? 8787);
const server = createRelay();
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use: is co-op already running?` : e.message);
  process.exit(1);
});
server.listen(port, () => openTunnel(port));
