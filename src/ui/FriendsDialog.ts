import type { Game } from '../game/Game';
import { type Invite, type Player, type Profile, addFriend, dismissInvite, getProfile, getSession, removeFriend, sendInvite, sessionServer } from '../net/account';
import { h } from './dom';
import { Modal } from './Menus';

export const inviteText = (name: string): string => `${name} has invited you to build a city together`;

/** Joins the city in an invite. False if the player backed out; throws if it cannot be joined. */
export async function acceptInvite(game: Game, invite: Invite): Promise<boolean> {
  const server = sessionServer();
  if (!server) throw new Error('Sign in first.');
  try {
    if (!(await game.joinCoop(server, invite.code, ''))) return false;
  } catch (e) {
    const message = (e as Error).message;
    throw new Error(message.startsWith('No city') ? `That city is closed right now. Ask ${invite.name} to invite you again.` : message);
  }
  await dismissInvite(invite.id).catch(() => {});
  return true;
}

/** Your user ID, your inbox of invites, and the friends you can invite. */
export class FriendsDialog extends Modal {
  private profile: Profile | null = null;
  private status = '';
  private error = '';
  private busy = false;

  constructor(game: Game) {
    super(game, 'Friends & inbox', 'narrow');
  }

  open(): void {
    this.profile = null;
    this.status = this.error = '';
    this.render();
    super.open();
    void this.run(async () => (this.profile = await getProfile()));
  }

  private async run(task: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.status = this.error = '';
    try {
      await task();
    } catch (e) {
      this.error = (e as Error).message;
    }
    this.busy = false;
    this.render();
  }

  /** Invites a friend to the open city, sharing it first if it is not shared yet. */
  private async invite(friend: Player): Promise<void> {
    const server = sessionServer();
    if (!server) throw new Error('Sign in first.');
    if (!this.game.room) await this.game.hostCoop(server, '');
    // A code means nothing to a friend if the city is on a different server from the account.
    else if (!getSession(this.game.room.server)) throw new Error('This city is shared on a different server from your account.');
    await sendInvite(friend.id, this.game.room!.code);
    this.status = `Invite sent to ${friend.name}.`;
  }

  private render(): void {
    const b = this.body;
    b.innerHTML = '';
    const p = this.profile;
    const messages = [h('div', { class: 'cl-error', role: 'alert' }, this.error), h('div', { class: 'muted small', role: 'status' }, p ? this.status : this.error ? '' : 'Loading…')];
    if (!p) {
      b.append(...messages);
      return;
    }
    const button = (label: string, task: () => Promise<unknown>, cls = '', disabled = false, aria = label) =>
      h('button', { class: `btn small ${cls}`, 'aria-label': aria, disabled: disabled || this.busy, onclick: () => void this.run(task) }, label);
    const inboxRows = p.invites.map((i) => h('li', { class: 'fr-row' },
      h('span', { class: 'fr-name' }, inviteText(i.name), h('span', { class: 'muted small' }, new Date(i.sent).toLocaleString())),
      button('Join', async () => { if (await acceptInvite(this.game, i)) this.close(); }, 'primary', false, `Join ${i.name}`),
      button('Delete', async () => (this.profile = await dismissInvite(i.id)), '', false, `Delete the invite from ${i.name}`),
    ));
    const canInvite = this.game.state === 'playing';
    const friendRows = p.friends.map((f) => h('li', { class: 'fr-row' },
      h('span', { class: 'fr-name' }, f.name, h('span', { class: 'muted small' }, `ID ${f.id}`)),
      button('Invite', () => this.invite(f), 'primary', !canInvite, `Invite ${f.name}`),
      button('Remove', async () => (this.profile = await removeFriend(f.id)), '', false, `Remove ${f.name}`),
    ));
    const who = h('input', { class: 'text-input', placeholder: 'Username or user ID', spellcheck: 'false', maxlength: 20, required: true });
    b.append(
      h('p', { class: 'confirm-text' }, h('b', null, p.name), ` · your user ID is ${p.id} `, h('button', { class: 'btn small', onclick: () => void navigator.clipboard?.writeText(p.id) }, 'Copy')),
      h('div', { class: 'section-title' }, 'Inbox'),
      inboxRows.length ? h('ul', { class: 'fr-list' }, ...inboxRows) : h('p', { class: 'muted small' }, 'No invites.'),
      h('div', { class: 'section-title' }, 'Friends'),
      h('form', { class: 'fr-add', onsubmit: (e: Event) => { e.preventDefault(); void this.run(async () => (this.profile = await addFriend(who.value))); } },
        h('label', { class: 'field' }, h('span', null, 'Add a player'), who),
        h('button', { class: 'btn', type: 'submit', disabled: this.busy }, 'Add'),
      ),
      friendRows.length ? h('ul', { class: 'fr-list' }, ...friendRows) : h('p', { class: 'muted small' }, 'Nobody added yet.'),
      ...(canInvite || !friendRows.length ? [] : [h('p', { class: 'muted small' }, 'Open a city to invite friends to it.')]),
      ...messages,
    );
  }
}
