import { SERVICE_BY_ID } from './sim/services/ServiceTypes';
import { IDEAS } from './sim/design/Ideas';
import { citizenOf } from './sim/population/Citizens';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './ui/styles.css';
import './ui/command.css';
import { Game } from './game/Game';
import * as CityCommands from './sim/CityCommands';
import { fastForward, tickCity } from './sim/CitySim';
import { serializeCity, serializeCityAsync } from './sim/save/Serializer';
import { platform } from './platform/Platform';
import { newBuilding } from './sim/buildings/Buildings';
import { lotFrame } from './sim/buildings/Spawner';
import { ARCHETYPES, capacityFor } from './sim/buildings/Archetypes';
import { view } from './render/shared';
import * as Terraform from './sim/world/Terraform';

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function fatal(msg: string): void {
  const el = document.getElementById('ui')!;
  el.innerHTML = `<div class="fatal"><h1>Meridian can't start</h1><p>${msg}</p></div>`;
}

async function main(): Promise<void> {
  if (!webglAvailable()) {
    fatal('Your browser or graphics driver does not support WebGL 2. Please update your browser or graphics drivers.');
    return;
  }
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const ui = document.getElementById('ui') as HTMLElement;
  const game = new Game(canvas, ui);
  // Automation/debug hook (used by the Playwright end-to-end tests).
  const params = new URLSearchParams(location.search);
  if (import.meta.env.DEV || params.has('e2e')) {
    (window as unknown as Record<string, unknown>).__meridian = { game, CityCommands, tickCity, fastForward, serializeCity, serializeCityAsync, storage: platform.storage, view, Terraform, sim: { newBuilding, lotFrame, ARCHETYPES, capacityFor, SERVICE_BY_ID, IDEAS, citizenOf } };
  }
  await game.boot();
}

main().catch((e) => {
  console.error(e);
  fatal(String(e?.message ?? e));
});
