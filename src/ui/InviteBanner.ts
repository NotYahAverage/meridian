import type { Game } from '../game/Game';
import { type Invite, getProfile, sessionServer } from '../net/account';
import { acceptInvite, inviteText } from './FriendsDialog';
import { h, setText, toggle } from './dom';
import { icon } from './icons';

const SEEN_KEY = 'meridian.invitesSeen';
const CHECK_SECONDS = 30;
const key = (i: Invite) => `${i.id}:${i.sent}`;

function readSeen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/**
 * The notice at the top of the screen for a new invite, including one sent while the game
 * was closed. Turning the setting off hides it; the invite stays in the inbox.
 */
export class InviteBanner {
  readonly el: HTMLElement;
  private text = h('span', { class: 'invite-text' });
  private invites: Invite[] = [];
  private shown: Invite | null = null;
  private seconds = 0;

  constructor(private game: Game) {
    this.el = h('div', { class: 'invite-banner hidden', role: 'status' },
      icon('people', 18),
      this.text,
      h('button', { class: 'btn small primary', onclick: () => void this.join() }, 'Join'),
      h('button', { class: 'icon-btn small', 'aria-label': 'Hide this notification', onclick: () => this.seen() }, icon('close', 14)),
    );
    // Once a second, so the setting and photo mode take effect at once.
    setInterval(() => this.tick(), 1000);
  }

  private tick(): void {
    // A tab nobody is looking at does not ask: free tunnels count requests.
    if (this.seconds-- <= 0 && !document.hidden) {
      this.seconds = CHECK_SECONDS;
      void this.check();
    }
    this.update();
  }

  private async check(): Promise<void> {
    if (!sessionServer()) {
      this.invites = [];
      return;
    }
    try {
      this.invites = (await getProfile()).invites;
      this.update();
    } catch {
      // Server unreachable or session ended: try again next time.
    }
  }

  private update(): void {
    const seen = readSeen();
    const off = this.game.settings.inviteNotifications === false || this.game.photoMode || !sessionServer();
    this.shown = off ? null : ([...this.invites].reverse().find((i) => !seen.includes(key(i))) ?? null);
    if (this.shown) setText(this.text, inviteText(this.shown.name));
    toggle(this.el, 'hidden', !this.shown);
  }

  /** Stops showing this invite; it stays in the inbox. */
  private seen(invite = this.shown): void {
    if (!invite) return;
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify([...readSeen(), key(invite)].slice(-50)));
    } catch {
      this.invites = this.invites.filter((i) => i !== invite);
    }
    this.update();
  }

  private async join(): Promise<void> {
    const invite = this.shown;
    if (!invite) return;
    try {
      if (await acceptInvite(this.game, invite)) this.seen(invite);
    } catch (e) {
      this.game.coopNotice((e as Error).message);
      // Outside a city there are no toasts, so say it in the banner's place.
      if (this.game.state !== 'playing') void this.game.ui.choose('Could not join', (e as Error).message, [['ok', 'OK', 'primary']]);
      this.seen(invite);
    }
  }
}
