import { expect, test } from '@playwright/test';
import { boot, game, shot, trackErrors } from './helpers';

/** Screens opened from buttons behave like windows and stay on screen. */
test('windows drag, minimise, fill the screen and close', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(90_000);
  const errors = trackErrors(page);
  await boot(page);
  await game(page, `await g.startNewCity({ name: 'Draughts', seed: 7, preset: 'lakes', unlimited: false }); g.settings.tutorial = false; g.setSpeed(0);`);
  const win = page.locator('.research-modal');
  const rail = (id: string) => page.locator(`.rail-btn[data-cat="${id}"]`);
  await rail('research').click();
  const before = (await win.boundingBox())!;
  await page.mouse.move(before.x + 60, before.y + 24);
  await page.mouse.down();
  await page.mouse.move(before.x + 160, before.y + 74, { steps: 5 });
  await page.mouse.up();
  const after = (await win.boundingBox())!;
  expect(after.x).toBeGreaterThan(before.x);

  await win.getByRole('button', { name: 'Minimize' }).click();
  expect((await win.boundingBox())!.height).toBeLessThan(60);
  await rail('design').click();
  await page.locator('.design-modal').getByRole('button', { name: 'Minimize' }).click();
  await shot(page, 'win-minimised');
  // The rail button brings a minimised window back where it was.
  await rail('research').click();
  expect((await win.boundingBox())!.height).toBeGreaterThan(300);
  await win.getByRole('button', { name: 'Fullscreen' }).click();
  expect((await win.boundingBox())!.width).toBeGreaterThan(page.viewportSize()!.width - 100);
  await win.getByRole('button', { name: 'Fullscreen' }).click();
  await win.getByRole('button', { name: 'Close' }).click();
  await expect(win).toBeHidden();

  for (const size of [{ width: 1600, height: 900 }, { width: 1100, height: 700 }]) {
    await page.setViewportSize(size);
    const views: [string, () => Promise<void>, string][] = [
      ['research', () => rail('research').click(), '.research-modal'],
      ['design', () => rail('design').click(), '.design-modal'],
      ['mayor', () => rail('mayor').click(), '.mayor-modal'],
      ['news', () => page.locator('.tb-icon[aria-label="News"]').click(), '.paper-modal'],
      ['layers', () => page.locator('.tb-icon[data-cat="analysis"]').click(), '.layers-host .panel'],
    ];
    for (const [name, open, sel] of views) {
      await open();
      const el = page.locator(sel);
      await expect(el).toBeVisible();
      await page.waitForTimeout(700);
      const box = (await el.boundingBox())!;
      expect.soft(box.x, name).toBeGreaterThanOrEqual(0);
      expect.soft(box.y, name).toBeGreaterThanOrEqual(0);
      expect.soft(box.x + box.width, name).toBeLessThanOrEqual(size.width + 1);
      expect.soft(box.y + box.height, name).toBeLessThanOrEqual(size.height + 1);
      await shot(page, `win-${name}-${size.width}`);
      await el.getByRole('button', { name: 'Close' }).click();
    }
  }
  expect(errors).toEqual([]);
});
