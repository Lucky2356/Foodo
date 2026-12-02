import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportGuestData, importGuestData } from '../backup';
import { GuestGateway } from '../guestGateway';
import { openGuestDb, resetGuestDbForTests } from '../localDb';
import { seedCatalog } from '../seed';
import { buildPdf } from '../../export/files';
import type { ExportModel } from '../../export/model';

const catalog = seedCatalog();

beforeEach(async () => {
  await resetGuestDbForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('P2/P3 frontend data & PDF checks', () => {
  it('backup validation rejects corrupted meal.date and meal.slot before restore', async () => {
    const g = new GuestGateway(() => catalog, false);
    await g.addMember({ name: 'Аня' });
    await g.updateHousehold({ settings: { ...(await g.getHousehold()).settings, slots: ['lunch'] } });
    await g.generateMenu({ start_date: '2026-10-19', days: 1, seed: 1 });
    const backup = JSON.parse(JSON.stringify(await exportGuestData()));

    const badDate = JSON.parse(JSON.stringify(backup));
    badDate.menus[0].menu.meals[0].date = 'not-a-date';
    await expect(importGuestData(badDate, 'replace', catalog)).rejects.toThrow(/приём пищи повреждён/);

    const badSlot = JSON.parse(JSON.stringify(backup));
    badSlot.menus[0].menu.meals[0].slot = '';
    await expect(importGuestData(badSlot, 'replace', catalog)).rejects.toThrow(/приём пищи повреждён/);
  });

  it('merge import checks menuViolations against existing members matched by name', async () => {
    const g = new GuestGateway(() => catalog, false);
    const oldMember = await g.addMember({ name: 'Аня' });
    await g.updateHousehold({ settings: { ...(await g.getHousehold()).settings, slots: ['lunch'] } });
    const menu = await g.generateMenu({ start_date: '2026-10-19', days: 2, seed: 2 });
    const firstBatch = menu.menu.batches[0]!;
    const usedRecipe = catalog.recipes[firstBatch.recipe_id]!;
    const usedProduct = usedRecipe.ingredients[0]!.product;
    const backup = JSON.parse(JSON.stringify(await exportGuestData()).replaceAll(oldMember.id, 'other-anya'));
    backup.menus[0].id = 'imported-menu-1';

    // Existing Anna in this browser forbids one of the imported menu's products.
    await resetGuestDbForTests();
    const current = new GuestGateway(() => catalog, false);
    const strictAnna = await current.addMember({
      name: 'Аня',
      restrictions: { products: [usedProduct], categories: [], allergens: [] },
    });
    expect(strictAnna.id).not.toBe(oldMember.id);

    await expect(importGuestData(backup, 'merge', catalog)).rejects.toThrow(/нарушает запреты/);
    expect((await exportGuestData()).menus).toEqual([]);
  });

  it('deleteMember also cleans water and habits rows for that member only', async () => {
    const g = new GuestGateway(() => catalog, false);
    const a = await g.addMember({ name: 'Аня' });
    const b = await g.addMember({ name: 'Борис' });
    await g.addWater(a.id, 250);
    await g.addWater(b.id, 300);
    await g.addHabit(a.id, 'Овощи');
    await g.addHabit(b.id, 'Вода');

    await g.deleteMember(a.id);

    const db = await openGuestDb();
    const waterRows = await db.getAll('water');
    const habitRows = await db.getAll('habits');
    expect(waterRows.map((w) => w.member_id)).toEqual([b.id]);
    expect(habitRows.map((h) => h.member_id)).toEqual([b.id]);
  });

  it('applyOp preserves concurrent shopping_state edits while awaiting priceProfile', async () => {
    const g = new GuestGateway(() => catalog, true);
    await g.addMember({ name: 'Аня' });
    await g.updateHousehold({ city_id: '1600000100000', store_chain_id: 'magnit', settings: { ...(await g.getHousehold()).settings, slots: ['lunch'] } });
    const rec = await g.generateMenu({ start_date: '2026-10-19', days: 1, seed: 1 });
    const shop = await g.getShopping(rec.id);
    const lineId = shop.lines[0]!.id;

    let releasePrices!: () => void;
    const gate = new Promise<void>((r) => {
      releasePrices = r;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await gate;
        return new Response(JSON.stringify({ entries: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );

    const itemId = rec.menu.meals[0]!.items[0]!.id;
    const opPromise = g.applyOp(rec.id, { op: 'pin', item_id: itemId, pinned: true }, rec.revision);
    await new Promise((r) => setTimeout(r, 20));
    const patchPromise = g.patchShopping(rec.id, { marks: { [lineId]: { purchased: true } } }, shop.shopping_revision);
    await new Promise((r) => setTimeout(r, 20));
    releasePrices();
    await Promise.all([opPromise, patchPromise]);

    const afterShop = await g.getShopping(rec.id);
    expect(afterShop.lines.find((l) => l.id === lineId)?.purchased).toBe(true);
    expect((await g.getMenu(rec.id)).menu.meals[0]!.items[0]!.pinned).toBe(true);
  });

  it('buildPdf paginates long shopping tables before drawing totals', async () => {
    const here = fileURLToPath(new URL('.', import.meta.url));
    const fontsDir = resolve(here, '../../../public/fonts');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const name = String(url).split('/').pop()!;
        const bytes = readFileSync(resolve(fontsDir, name));
        return new Response(bytes, { status: 200 });
      }),
    );

    const rows = Array.from({ length: 45 }, (_, i) => ({
      department: 'Овощи и фрукты',
      name: `Продукт длинный ${i + 1}`,
      needed: 500,
      fromPantry: 0,
      toBuy: 500,
      unit: 'г',
      toBuyText: '500 г',
      packages: 1,
      packageSize: '500 г',
      pricePerPackageRub: 120,
      priceFor: '500 г',
      costRub: 120,
      priceSource: 'вручную',
      mark: '',
    }));
    const model: ExportModel = {
      title: 'Тест PDF',
      generatedOn: '2026-10-19',
      menu: [{ date: '2026-10-19', weekday: 'понедельник', slot: 'Обед', dish: 'Суп', who: 'Аня', portions: 1 }],
      shopping: rows,
      cooking: [{ date: '2026-10-19', dish: 'Суп', method: 'Варка', portions: 1, totalMin: 30, feeds: 'Обед' }],
      totals: { purchaseRub: 5400, purchaseText: '5 400,00 ₽', complete: true, budget: 'в пределах бюджета' },
    };

    const blob = await buildPdf(model);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(10000);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
  });
});
