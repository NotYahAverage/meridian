import { describe, expect, it } from 'vitest';
import { buildDemoCity } from '../src/game/demo';
import { Coop, type CoopHost, type CoopMsg, checksum } from '../src/net/coop';
import { buildRoad, paintZone, placeService, previewRoad, snap } from '../src/sim/CityCommands';
import type { City } from '../src/sim/City';
import { type SaveData, deserializeCity, serializeCity } from '../src/sim/save/Serializer';
import { terraform } from '../src/sim/world/Terraform';
import type { GameSpeed } from '../src/sim/types';

function fakeGame(city: City | null) {
  const game: CoopHost & { ended: string } = {
    city,
    speed: 1 as GameSpeed,
    saving: false,
    ended: '',
    setSpeed: (s) => void (game.speed = s),
    loadShared: async (save: SaveData) => void (game.city = deserializeCity(save)),
    coopNotice: () => undefined,
    coopEnded: (r) => void (game.ended = r),
  };
  return game;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('shared cities', () => {
  it('a guest and the host stay identical through actions from both and weeks of play', async () => {
    const hostGame = fakeGame(buildDemoCity(7));
    const guestGame = fakeGame(null);
    const wire = (m: CoopMsg) => JSON.parse(JSON.stringify(m)) as CoopMsg;
    let resyncs = 0;
    const host: Coop = new Coop(hostGame, true, (m) => guest.receive(wire(m)));
    const guest: Coop = new Coop(guestGame, false, (m) => {
      if (m.t === 'resync') resyncs++;
      host.receive(wire(m));
    });
    const run = async (hours: number) => {
      for (let i = 0; i < hours; i++) {
        host.pump();
        host.tick();
        guest.tick(); // the guest's own frame loop asks too, and must get nowhere
        guest.pump();
      }
      for (let i = 0; i < 4; i++) {
        host.pump();
        guest.pump();
        await settle();
      }
    };

    host.receive({ t: 'join', id: 'g', name: 'Guest' });
    host.pump();
    await settle();
    guest.pump();
    await settle();
    expect(guest.synced).toBe(true);
    expect(checksum(guestGame.city!)).toBe(checksum(hostGame.city!));

    const sp = hostGame.city!.terrain.spawn;
    const x = sp.endX, z = sp.endZ;
    const segments = hostGame.city!.roads.segments.size;
    // The guest builds a road and zones; nothing changes until the host has had it.
    const g = guestGame.city!;
    buildRoad(g, previewRoad(g, 'street', snap(g, x + 520, z + 150, 'street'), snap(g, x + 640, z + 150, 'street'), null));
    expect(g.roads.segments.size).toBe(segments);
    paintZone(g, x + 580, z + 180, 30, 1);
    g.economy.setTax('residential', 12);
    // A style of the guest's own, put on a building.
    const styleId = g.style.movements.length;
    const home = [...g.buildings.all.values()].find((b) => g.style.canDress(b))!;
    g.style.save({ ...g.style.movements[0], name: 'Guest style' }, undefined);
    g.style.dress(home.id, styleId);
    await run(5);
    expect(hostGame.city!.style.get(styleId)?.name).toBe('Guest style');
    expect(hostGame.city!.buildings.get(home.id)?.movement).toBe(styleId);
    expect(guestGame.city!.style.pinned.has(home.id)).toBe(true);
    expect(hostGame.city!.roads.segments.size).toBeGreaterThan(segments);
    expect(guestGame.city!.roads.segments.size).toBe(hostGame.city!.roads.segments.size);
    // The host builds too.
    placeService(hostGame.city!, 'police_station', x + 200, z + 20);
    terraform(hostGame.city!, { mode: 'raise', x: x + 900, z, radius: 40, strength: 3 });
    await run(24 * 30);
    expect(checksum(guestGame.city!)).toBe(checksum(hostGame.city!));
    const strip = (c: City) => JSON.stringify(serializeCity(c)).replace(/"savedAt":"[^"]*"/, '');
    expect(strip(guestGame.city!)).toBe(strip(hostGame.city!));
    expect(resyncs).toBe(0);

    // A copy that drifts is put right.
    guestGame.city!.economy.money += 5000;
    await run(48);
    await run(1);
    expect(resyncs).toBe(1);
    expect(checksum(guestGame.city!)).toBe(checksum(hostGame.city!));
  });
});
