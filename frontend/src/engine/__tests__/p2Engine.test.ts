import { describe, expect, it } from 'vitest';
import { generateMenu, rankCandidates } from '../generator';
import { applyMenuOp } from '../menuOps';
import { computeShopping, emptyShoppingState } from '../shopping';
import { availableDisplayUnits } from '../units';
import { catalog, member, miniCatalog, product, recipe, request, settings } from './helpers';

describe('P2/P3 engine and units fixes', () => {
  it('rankCandidates handles empty people cleanly when vitamins are enabled', () => {
    const cat = catalog();
    const members = [member()];
    const req = request({
      days: 1,
      members,
      slots: ['lunch'],
      settings: settings({ vitamins: { enabled: true, target_set: 'mr-2.3.1.0253-21-adults', demo: false } }),
    });
    const menu = generateMenu(req, cat).menu;
    const item = menu.meals[0]!.items[0]!;
    const ranked = rankCandidates(req, cat, menu, menu.meals[0]!.date, 'lunch', [], item.id);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.every((c) => Number.isFinite(c.score))).toBe(true);
  });

  it('replace and remove Undo preserve custom portions and original batch_id', () => {
    const cat = catalog();
    const members = [member({ kcal_target: 1800, portion_mode: 'target', portion_factor: 1 })];
    const req = request({ days: 1, members, slots: ['lunch'] });
    const menu = generateMenu(req, cat).menu;
    const lunch = menu.meals[0]!;
    const item = lunch.items[0]!;
    const batchBefore = menu.batches.find((b) => b.id === item.batch_id)!;

    const tweaked = applyMenuOp(menu, { op: 'set_portion', item_id: item.id, member_id: 'm1', portion: 1.75 }, { catalog: cat, members });
    const replaced = applyMenuOp(tweaked, { op: 'replace', item_id: item.id, recipe_id: null }, { catalog: cat, members });
    const restoredReplace = applyMenuOp(
      replaced,
      { op: 'replace', item_id: item.id, recipe_id: batchBefore.recipe_id, method_id: batchBefore.method_id, portions: { m1: 1.75 }, batch_id: batchBefore.id },
      { catalog: cat, members },
    );
    expect(restoredReplace.meals[0]!.items[0]!.portions.m1).toBe(1.75);
    expect(restoredReplace.meals[0]!.items[0]!.batch_id).toBe(batchBefore.id);

    const removed = applyMenuOp(menu, { op: 'remove', item_id: item.id }, { catalog: cat, members });
    const restoredRemove = applyMenuOp(
      removed,
      {
        op: 'add',
        date: lunch.date,
        slot: 'lunch',
        recipe_id: batchBefore.recipe_id,
        member_ids: ['m1'],
        method_id: batchBefore.method_id,
        portions: { ...item.portions },
        batch_id: batchBefore.id,
      },
      { catalog: cat, members },
    );
    expect(restoredRemove.meals[0]!.items[0]!.batch_id).toBe(batchBefore.id);
  });

  it('package count ignores 1e-6 cleanQty rounding noise and pcs products expose spoon units', () => {
    const cat = miniCatalog(
      [
        recipe({ id: 'r1', servings: 1, ingredients: [{ product: 'flour', qty: 166.666667, unit: 'g' }] }),
        recipe({ id: 'r2', servings: 1, ingredients: [{ product: 'flour', qty: 166.666667, unit: 'g' }] }),
        recipe({ id: 'r3', servings: 1, ingredients: [{ product: 'flour', qty: 166.666667, unit: 'g' }] }),
      ],
      [
        product({ id: 'flour', package: { size: 500, unit: 'g' } }),
        product({ id: 'egg_pcs', base_unit: 'pcs', piece_g: 50, spoon_g: { tbsp: 15 } }),
      ],
    );
    const members = [member()];
    const menu = generateMenu(
      request({
        members,
        days: 3,
        slots: ['lunch'],
        pins: ['r1', 'r2', 'r3'].map((id, d) => ({ date: `2026-10-${String(19 + d).padStart(2, '0')}`, slot: 'lunch', recipe_id: id, method_id: 'stove', portions: { m1: 1 } })),
      }),
      cat,
    ).menu;
    const list = computeShopping(menu, cat, [], null, emptyShoppingState());
    expect(list.lines[0]!.to_buy).toBe(500.000001);
    expect(list.lines[0]!.package?.count).toBe(1);
    expect(availableDisplayUnits(cat.products.egg_pcs!)).toContain('tbsp');
  });
});
