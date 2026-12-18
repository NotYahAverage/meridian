import { describe, expect, it } from 'vitest';
import { Keybinds } from '../src/game/Keybinds';

describe('keybinds', () => {
  it('building keys work with Shift held, and a rebound combination needs its modifier', () => {
    const k = new Keybinds();
    expect(k.matches('brushBigger', 'BracketRight', { shift: true })).toBe(true);
    expect(k.matches('toolRoads', 'Digit2', { shift: true })).toBe(false);
    k.set('flip', ['Shift+KeyG']);
    expect(k.matches('flip', 'KeyG')).toBe(false);
    expect(k.matches('flip', 'KeyG', { shift: true })).toBe(true);
  });
});
