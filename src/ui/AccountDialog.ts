import type { Game } from '../game/Game';
import { changePassword, getProfile, getSession, isInsecureServer, login, logout, register } from '../net/account';
import { h } from './dom';
import { Modal } from './Menus';

type Mode = 'signin' | 'create' | 'password';

/**
 * Sign in, create an account, change its password or sign out for online co-op. Made fresh on each open and
 * removed on close; it keeps its own keys from the game, since UI does not track it.
 */
class AccountDialog extends Modal {
  private mode: Mode = 'signin';
  private busy = false;
  private returnFocus: HTMLElement | null = null;

  constructor(game: Game, private serverUrl: string) {
    super(game, 'Account', 'narrow');
    const box = this.el.firstElementChild as HTMLElement;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Account');
  }

  open(): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    document.getElementById('ui')!.append(this.el);
    window.addEventListener('keydown', this.onKey, true);
    super.open();
    this.render();
  }

  close(): void {
    super.close();
    window.removeEventListener('keydown', this.onKey, true);
    this.el.remove();
    this.returnFocus?.focus();
    if (current === this) current = null;
  }

  private onKey = (e: KeyboardEvent): void => {
    e.stopPropagation(); // no game shortcuts while this is up
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.code === 'Tab') {
      const stops = [...this.el.querySelectorAll<HTMLElement>('button:not(:disabled), input')];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  private render(name = ''): void {
    const b = this.body;
    b.innerHTML = '';
    const close = (label: string) => h('button', { class: 'btn primary', type: 'button', onclick: () => this.close() }, label);
    if (isInsecureServer(this.serverUrl)) {
      const done = close('Close');
      b.append(
        h('p', { class: 'confirm-text' }, 'This server’s connection is not encrypted, so anyone on the network could copy a password. Signing in is turned off here; you can still play as a guest.'),
        h('div', { class: 'modal-actions' }, done),
      );
      done.focus();
      return;
    }
    const session = getSession(this.serverUrl);
    if (session && this.mode !== 'password') {
      const out = h('button', { class: 'btn danger', onclick: () => { void logout(); this.mode = 'signin'; this.render(); } }, 'Sign out');
      // Focus lands on Done, so a second Enter after signing in cannot sign straight out.
      const done = close('Done');
      const id = h('p', { class: 'muted small' });
      void getProfile().then((p) => (id.textContent = `Your user ID is ${p.id}.`)).catch(() => {});
      b.append(
        h('p', { class: 'confirm-text' }, 'Signed in as ', h('b', null, session.name), '.'),
        id,
        h('div', { class: 'modal-actions' }, out, h('button', { class: 'btn', onclick: () => { this.mode = 'password'; this.render(); } }, 'Change password'), done),
      );
      done.focus();
      return;
    }
    if (!session && this.mode === 'password') this.mode = 'signin'; // the session ran out meanwhile

    const mode = this.mode;
    const fresh = { autocomplete: 'new-password', required: true, minlength: 12, maxlength: 128 };
    const user = h('input', { class: 'text-input', name: 'username', autocomplete: 'username', spellcheck: 'false', required: true, minlength: 3, maxlength: 20, value: session?.name ?? name, readonly: mode === 'password' });
    const pass = h('input', { class: 'text-input', type: 'password', name: 'password', ...(mode === 'create' ? fresh : { autocomplete: 'current-password', required: true, maxlength: 128 }) });
    const next = mode === 'password' ? h('input', { class: 'text-input', type: 'password', name: 'new-password', ...fresh }) : null;
    const error = h('div', { class: 'cl-error', role: 'alert' });
    const go = (m: Mode) => () => { this.mode = m; this.render(user.value); };
    const submit = h('button', { class: 'btn primary', type: 'submit' }, mode === 'create' ? 'Create account' : mode === 'password' ? 'Change password' : 'Sign in');
    const swap = h('button', { class: 'btn', type: 'button', onclick: go(mode === 'signin' ? 'create' : 'signin') }, mode === 'signin' ? 'New account' : mode === 'create' ? 'I have an account' : 'Cancel');
    const form = h('form', {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        if (this.busy) return;
        this.busy = submit.disabled = swap.disabled = true;
        error.textContent = '';
        try {
          if (mode === 'password') await changePassword(this.serverUrl, user.value, pass.value, next!.value);
          else await (mode === 'create' ? register : login)(this.serverUrl, user.value.trim(), pass.value);
          this.mode = 'signin';
          if (this.el.isConnected) this.render();
        } catch (err) {
          error.textContent = (err as Error).message;
          pass.focus();
        } finally {
          this.busy = submit.disabled = swap.disabled = false;
        }
      },
    },
      h('label', { class: 'field' }, h('span', null, 'Name'), user),
      h('label', { class: 'field' }, h('span', null, mode === 'password' ? 'Current password' : 'Password'), pass),
      next ? h('label', { class: 'field' }, h('span', null, 'New password'), next) : null,
      error,
      h('div', { class: 'hint' }, mode === 'create'
        ? 'Use at least 12 characters you use nowhere else; a few unrelated words work well. There is no email, so a forgotten password cannot be recovered.'
        : mode === 'password'
          ? 'Changing it signs this account out on every other device.'
          : 'You can join with an invite code without an account. An account reserves your name on this server.'),
      h('div', { class: 'modal-actions' }, swap, submit),
    );
    b.append(form);
    (name || session ? pass : user).focus();
  }
}

let current: AccountDialog | null = null;

export function openAccountDialog(game: Game, serverUrl: string): void {
  if (current) return;
  current = new AccountDialog(game, serverUrl);
  current.open();
}
