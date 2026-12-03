import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportGuestData } from '../backup';
import { backupProblems } from '../backupValidation';
import { GuestGateway } from '../guestGateway';
import { resetGuestDbForTests } from '../localDb';
import { parsePriceImport } from '../priceImport';
import { seedCatalog } from '../seed';
import type { OwnPrice } from '../types';

const catalog = seedCatalog();

beforeEach(async () => {
  await resetGuestDbForTests();
});

describe('price CSV/JSON import and v0.2.9 guest validation', () => {
  it('parses semicolon CSV with BOM, Russian headers, DD.MM.YYYY dates, and availability', () => {
    const potatoName = catalog.products.potato!.name;
    const csv = [
      '\uFEFFпродукт;цена;размер;единица;дата;источник;наличие',
      `potato;79,50;1;кг;01.12.2026;Чек;да`,
      `${potatoName};79,50;1;кг;01.12.2026;Дубль;да`,
      `carrot;45.20;500;г;;Магазин;нет`,
    ].join('\n');

    const res = parsePriceImport(csv, catalog, {
      today: '2026-12-03',
      defaultSource: 'Свой импорт',
      defaultDate: '2026-12-03',
      defaultChainId: 'magnit',
    });

    expect(res.errors).toEqual([]);
    expect(res.skippedDuplicates).toBe(1);
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0]).toMatchObject({
      product_id: 'potato',
      price_kop: 7950,
      package_size: 1,
      package_unit: 'kg',
      date: '2026-12-01',
      source: 'Чек',
      available: true,
      chain_id: 'magnit',
    });
    expect(res.entries[1]).toMatchObject({
      product_id: 'carrot',
      price_kop: 4520,
      package_size: 500,
      package_unit: 'g',
      date: '2026-12-03',
      source: 'Магазин',
      available: false,
      chain_id: 'magnit',
    });
  });

  it('deduplicates exact repeats against existing prices while reporting row errors', () => {
    const existing: OwnPrice[] = [
      {
        id: 'p1',
        product_id: 'potato',
        price_kop: 6000,
        package_size: 1,
        package_unit: 'kg',
        currency: 'RUB',
        loose: false,
        date: '2026-12-01',
        source: 'Чек',
        chain_id: null,
        available: true,
      },
    ];
    const json = JSON.stringify({
      entries: [
        { product_id: 'potato', price: 60, package_size: 1, package_unit: 'kg', date: '2026-12-01' },
        { product_id: 'missing_item', price: 50, package_size: 1, package_unit: 'kg' },
        { product_id: 'potato', price_kop: 0, package_size: 1, package_unit: 'kg' },
        { product_id: 'potato', price: 50, package_size: 1, package_unit: 'ml' },
        { product_id: 'onion', price_kop: 3900, package_size: 1, package_unit: 'kg', date: '2099-01-01' },
        { product_id: 'onion', price_kop: 3900, package_size: 1, package_unit: 'kg', available: false },
      ],
    });

    const res = parsePriceImport(json, catalog, {
      today: '2026-12-03',
      defaultSource: 'JSON',
      defaultDate: '2026-12-02',
      defaultChainId: null,
      existing,
    });

    expect(res.skippedDuplicates).toBe(1);
    expect(res.errors).toHaveLength(4);
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]).toMatchObject({
      product_id: 'onion',
      price_kop: 3900,
      date: '2026-12-02',
      available: false,
    });
  });

  it('stores imported prices atomically and validates macro and manual vitamin targets', async () => {
    const g = new GuestGateway(() => catalog, false);
    const vitCForm = catalog.reference.nutrients.find((n) => n.id === 'vit_c')!.form;
    const m = await g.addMember({
      name: 'Аня',
      portion_mode: 'target',
      portion_factor: 1,
      kcal_target: 1900,
      macro_targets: { protein: 120, fat: 65, carbs: 200 },
      vitamin_targets_manual: [{ nutrient: 'vit_c', value: 110, form: vitCForm }],
    });
    expect(m.macro_targets).toEqual({ protein: 120, fat: 65, carbs: 200 });
    expect(m.vitamin_targets_manual).toHaveLength(1);

    await expect(
      g.addMember({
        name: 'Боря',
        portion_mode: 'target',
        portion_factor: 1,
        macro_targets: { protein: 2500, fat: 60, carbs: 180 },
      }),
    ).rejects.toThrow();

    await g.addPrices([
      { product_id: 'potato', price_kop: 5500, package_size: 1, package_unit: 'kg', date: '2026-12-02', source: 'CSV', available: false },
      { product_id: 'carrot', price_kop: 4300, package_size: 1, package_unit: 'kg', date: '2026-12-02', source: 'CSV', available: true },
    ]);
    const prices = (await g.listPrices()).own;
    expect(prices).toHaveLength(2);
    expect(prices.find((p) => p.product_id === 'potato')?.available).toBe(false);

    const backup = await exportGuestData();
    expect(backupProblems(backup, catalog)).toEqual([]);

    const broken = structuredClone(backup);
    broken.members[0]!.macro_targets = { protein: 0, fat: 65, carbs: 200 };
    expect(backupProblems(broken, catalog).length).toBeGreaterThan(0);
  });
});
