import type { Game } from '../game/Game';
import { getSession } from '../net/account';
import { openAccountDialog } from './AccountDialog';
import { h } from './dom';
import { icon } from './icons';
import { Modal } from './Menus';

const SERVER_KEY = 'meridian.coopServer';

/** The relay usually serves the game itself; the dev server and the desktop app do not. */
function defaultServer(): string {
  // An invite link came from the server to use.
  if (new URLSearchParams(location.search).has('room')) return location.origin;
  const saved = localStorage.getItem(SERVER_KEY);
  const app = !location.protocol.startsWith('http');
  // shortcut: 0.2.11 saved its old localhost default, so the app ignores that one address; drop once nobody is on 0.2.11.
  if (saved && !(app && saved === 'http://localhost:8787')) return saved;
  if (app) return 'https://meridian-city-5t0a.onrender.com';
  return location.port.startsWith('517') ? `http://${location.hostname}:8787` : location.origin;
}

/** Invite others into this city, or join theirs with a code. */
export class CoopDialog extends Modal {
  private server = '';
  private name = '';
  private code = '';
  private error = '';
  private busy = false;
  private timer = 0;
  private shown = '';

  constructor(game: Game) {
    super(game, 'Build together', 'narrow');
  }

  open(code = ''): void {
    this.server = defaultServer();
    this.name ||= localStorage.getItem('meridian.coopName') ?? '';
    if (code) this.code = code;
    this.error = '';
    this.shown = '';
    this.render();
    super.open();
    // Players come and go, and signing in happens in another dialog.
    this.timer = window.setInterval(() => this.state() !== this.shown && this.render(), 500);
  }

  close(): void {
    clearInterval(this.timer);
    super.close();
  }

  private state(): string {
    const coop = this.game.coop;
    return [coop ? [...coop.players.values()].join() : '-', coop?.synced, getSession(this.server)?.name, this.busy, this.error].join('|');
  }

  private async connect(run: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    localStorage.setItem(SERVER_KEY, this.server);
    localStorage.setItem('meridian.coopName', this.name);
    this.busy = true;
    this.error = '';
    this.render();
    try {
      await run();
    } catch (e) {
      this.error = (e as Error).message;
    }
    this.busy = false;
    if (this.isOpen) this.render();
  }

  private field(label: string, value: string, set: (v: string) => void, attrs: Record<string, string> = {}): HTMLElement {
    const input = h('input', { class: 'text-input', value, ...attrs }) as HTMLInputElement;
    input.addEventListener('input', () => set(input.value));
    return h('label', { class: 'field' }, h('span', null, label), input);
  }

  private friendsButton(): HTMLElement {
    return h('button', { class: 'btn small', onclick: () => this.game.ui.friends.open() }, 'Friends & inbox');
  }

  private render(): void {
    this.shown = this.state();
    const b = this.body;
    b.innerHTML = '';
    const coop = this.game.coop;
    const room = this.game.room;
    if (coop && room) {
      const link = room.link;
      b.append(
        h('p', { class: 'confirm-text' }, coop.isHost ? 'Send this code or link to your friends.' : coop.synced ? 'You are building in a shared city.' : 'Waiting for the host’s city…'),
        h('div', { class: 'field' }, h('span', null, 'Invite code'), h('input', { class: 'text-input mono', value: room.code, readonly: 'true', 'aria-label': 'Invite code' })),
        h('div', { class: 'field' }, h('span', null, 'Invite link'), h('input', { class: 'text-input', value: link, readonly: 'true', 'aria-label': 'Invite link' })),
        ...(getSession(room.server) ? [h('div', { class: 'modal-actions left' }, this.friendsButton())] : []),
        h('p', { class: 'muted small' }, coop.players.size ? `With you: ${[...coop.players.values()].join(', ')}` : 'Nobody else is here yet.'),
        h('p', { class: 'muted small' }, 'Roads, zones, buildings, transit, terrain, districts and budget are shared. The host controls the clock. Design Studio, research labs and disasters are not shared yet.'),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn danger', onclick: () => { this.game.leaveCoop(); this.render(); } }, coop.isHost ? 'End session' : 'Leave'),
          h('button', { class: 'btn', onclick: () => void navigator.clipboard?.writeText(link).then(() => this.game.coopNotice('Invite link copied')) }, 'Copy link'),
          h('button', { class: 'btn primary', onclick: () => this.close() }, 'Done'),
        ),
      );
      return;
    }
    const account = getSession(this.server);
    b.append(
      account
        ? h('p', { class: 'confirm-text' }, 'Signed in as ', h('b', null, account.name), '.')
        : this.field('Your name', this.name, (v) => (this.name = v), { maxlength: '24' }),
      this.field('Server', this.server, (v) => (this.server = v.trim()), { spellcheck: 'false' }),
      h('div', { class: 'modal-actions left' },
        h('button', { class: 'btn small', onclick: () => openAccountDialog(this.game, this.server) }, account ? 'Account' : 'Sign in (optional)'),
        account ? this.friendsButton() : null,
      ),
    );
    if (this.game.state === 'playing') {
      b.append(h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', disabled: this.busy ? 'true' : null, onclick: () => void this.connect(() => this.game.hostCoop(this.server, this.name)) }, icon('people', 16), 'Invite players to this city')));
    }
    b.append(
      this.field('Invite code', this.code, (v) => (this.code = v), { maxlength: '6', spellcheck: 'false' }),
      h('div', { class: 'cl-error', role: 'alert' }, this.error),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', disabled: this.busy ? 'true' : null, onclick: () => void this.connect(() => this.game.joinCoop(this.server, this.code, this.name)) }, this.busy ? 'Connecting…' : 'Join')),
    );
    if (this.game.state !== 'playing') b.append(h('p', { class: 'muted small' }, 'To host, open a city first, then choose Build together from the pause menu.'));
  }
}
