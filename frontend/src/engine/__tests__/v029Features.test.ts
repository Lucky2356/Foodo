import { describe, expect, it } from 'vitest';
import { generateMenu } from '../generator';
import type { Menu } from '../types';
import { catalog, member, miniCatalog, product, recipe, request, settings } from './helpers';

const recipeOf = (menu: Menu, slot: string) => {
  const item = menu.meals.find((m) => m.slot === slot)!.items[0]!;
  return menu.batches.find((b) => b.id === item.batch_id)!.recipe_id;
};

describe('v0.2.9 engine features: macro targets, slot participants, manual vitamin targets', () => {
  it('steers recipe selection toward member macro_targets only in target portion_mode', () => {
    const pProt = product({
      id: 'p_prot',
      nutrients: { kcal: 200, protein: 40, fat: 2, carbs: 5, fiber: 0, vit_a: 0, vit_c: 0, vit_d: 0, vit_e: 0, vit_b6: 0, vit_b12: 0, folate: 0 },
    });
    const pCarb = product({
      id: 'p_carb',
      nutrients: { kcal: 200, protein: 7, fat: 2, carbs: 38, fiber: 0, vit_a: 0, vit_c: 0, vit_d: 0, vit_e: 0, vit_b6: 0, vit_b12: 0, folate: 0 },
    });
    const cat = miniCatalog(
      [
        recipe({ id: 'high_protein', meal_types: ['lunch'], servings: 1, yield_g: 300, ingredients: [{ product: 'p_prot', qty: 300, unit: 'g' }] }),
        recipe({ id: 'high_carb', meal_types: ['lunch'], servings: 1, yield_g: 300, ingredients: [{ product: 'p_carb', qty: 300, unit: 'g' }] }),
      ],
      [pProt, pCarb],
    );

    const protReq = request({
      days: 1,
      slots: ['lunch'],
      members: [member({ portion_mode: 'target', kcal_target: 600, macro_targets: { protein: 120, fat: 6, carbs: 15 } })],
      settings: settings({ tolerances: { energy_pct: 10, macro_pct: 5 } }),
    });
    expect(recipeOf(generateMenu(protReq, cat).menu, 'lunch')).toBe('high_protein');

    const carbReq = request({
      days: 1,
      slots: ['lunch'],
      members: [member({ portion_mode: 'target', kcal_target: 600, macro_targets: { protein: 21, fat: 6, carbs: 114 } })],
      settings: settings({ tolerances: { energy_pct: 10, macro_pct: 5 } }),
    });
    expect(recipeOf(generateMenu(carbReq, cat).menu, 'lunch')).toBe('high_carb');

    const simpleBase = generateMenu(
      request({ days: 1, slots: ['lunch'], members: [member({ portion_mode: 'simple', macro_targets: null })] }),
      cat,
    ).menu;
    const simpleWithMacros = generateMenu(
      request({
        days: 1,
        slots: ['lunch'],
        members: [member({ portion_mode: 'simple', macro_targets: { protein: 150, fat: 10, carbs: 10 } })],
      }),
      cat,
    ).menu;
    expect(recipeOf(simpleWithMacros, 'lunch')).toBe(recipeOf(simpleBase, 'lunch'));
  });

  it('assigns per-slot participants according to request.slot_members', () => {
    const pMain = product({
      id: 'p_main',
      nutrients: { kcal: 150, protein: 12, fat: 5, carbs: 14, fiber: 2, vit_a: 0, vit_c: 0, vit_d: 0, vit_e: 0, vit_b6: 0, vit_b12: 0, folate: 0 },
    });
    const cat = miniCatalog(
      [
        recipe({ id: 'b1', category: 'breakfast', meal_types: ['breakfast'], servings: 2, yield_g: 400, ingredients: [{ product: 'p_main', qty: 400, unit: 'g' }] }),
        recipe({ id: 'd1', category: 'main', meal_types: ['dinner'], servings: 2, yield_g: 600, ingredients: [{ product: 'p_main', qty: 600, unit: 'g' }] }),
      ],
      [pMain],
    );
    const members = [member({ id: 'm1', name: 'Аня' }), member({ id: 'm2', name: 'Борис', sex: 'male' })];
    const req = request({
      days: 1,
      slots: ['breakfast', 'dinner'],
      members,
      slot_members: { breakfast: ['m1'], dinner: ['m1', 'm2'] },
    });
    const menu = generateMenu(req, cat).menu;
    const breakfast = menu.meals.find((m) => m.slot === 'breakfast')!.items[0]!;
    const dinner = menu.meals.find((m) => m.slot === 'dinner')!.items[0]!;
    expect(Object.keys(breakfast.portions)).toEqual(['m1']);
    expect(Object.keys(dinner.portions).sort()).toEqual(['m1', 'm2']);
  });

  it('uses member.vitamin_targets_manual when vitamins optimization is enabled', () => {
    const base = catalog();
    const vitCForm = base.reference.nutrients.find((n) => n.id === 'vit_c')!.form;
    const vitEForm = base.reference.nutrients.find((n) => n.id === 'vit_e')!.form;
    // Both recipes cover adult MR defaults (C ~100 mg, E ~15 mg), so only manual overrides break the tie cleanly above jitter.
    const pC = product({
      id: 'p_vit_c',
      nutrients: { kcal: 180, protein: 9, fat: 4, carbs: 27, fiber: 2, vit_a: 0, vit_c: 100, vit_d: 0, vit_e: 5, vit_b6: 0, vit_b12: 0, folate: 0 },
    });
    const pE = product({
      id: 'p_vit_e',
      nutrients: { kcal: 180, protein: 9, fat: 4, carbs: 27, fiber: 2, vit_a: 0, vit_c: 35, vit_d: 0, vit_e: 20, vit_b6: 0, vit_b12: 0, folate: 0 },
    });
    const cat = miniCatalog(
      [
        recipe({ id: 'r_vit_c', meal_types: ['lunch'], servings: 1, yield_g: 300, ingredients: [{ product: 'p_vit_c', qty: 300, unit: 'g' }] }),
        recipe({ id: 'r_vit_e', meal_types: ['lunch'], servings: 1, yield_g: 300, ingredients: [{ product: 'p_vit_e', qty: 300, unit: 'g' }] }),
      ],
      [pC, pE],
    );

    const reqC = request({
      days: 1,
      slots: ['lunch'],
      members: [member({ vitamin_targets_manual: [{ nutrient: 'vit_c', value: 300, form: vitCForm }] })],
      settings: settings({ vitamins: { enabled: true, target_set: 'mr-2.3.1.0253-21-adults', demo: false } }),
    });
    expect(recipeOf(generateMenu(reqC, cat).menu, 'lunch')).toBe('r_vit_c');

    const reqE = request({
      days: 1,
      slots: ['lunch'],
      members: [member({ vitamin_targets_manual: [{ nutrient: 'vit_e', value: 60, form: vitEForm }] })],
      settings: settings({ vitamins: { enabled: true, target_set: 'mr-2.3.1.0253-21-adults', demo: false } }),
    });
    expect(recipeOf(generateMenu(reqE, cat).menu, 'lunch')).toBe('r_vit_e');
  });
});
