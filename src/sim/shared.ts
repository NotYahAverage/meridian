/**
 * The seam for shared cities. Every action a player can take on a city goes
 * through here, so co-op can send it to the other players. Solo play (no gate
 * on the city) calls straight through.
 */
import type { City } from './City';

/** Decides what happens to an action: run it, send it on, or both. */
export type Gate = (name: string, args: unknown[], run: () => unknown) => unknown;

export interface Command {
  /** Plain-data form of the arguments, for the wire. */
  pack(args: any[]): unknown[];
  /** Runs the packed action on a city. */
  apply(city: City, packed: any[]): unknown;
}

export const COMMANDS = new Map<string, Command>();

export function shared<A extends unknown[], R>(
  name: string,
  fn: (city: City, ...args: A) => R,
  codec: { pack?: (args: A) => unknown[]; unpack?: (city: City, packed: any[]) => A } = {},
): (city: City, ...args: A) => R {
  COMMANDS.set(name, {
    pack: (args) => (codec.pack ? codec.pack(args as A) : args),
    apply: (city, packed) => fn(city, ...(codec.unpack ? codec.unpack(city, packed) : (packed as A))),
  });
  return (city, ...args) => {
    if (!city.gate) return fn(city, ...args);
    return city.gate(name, args, () => fn(city, ...args)) as R;
  };
}
