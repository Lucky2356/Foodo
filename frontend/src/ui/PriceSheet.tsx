import { useEffect, useMemo, useState } from 'react';
import { toBase } from '../engine';
import type { Product } from '../engine';
import type { NewPrice, OwnPrice } from '../data/types';
import { loadChains } from '../data/geo';
import { num, unitPriceLabel } from '../lib/format';
import { useApp, useLoad } from '../state/app';
import { Field, NumberInput, Segmented, Sheet } from './kit';
import { ProductPicker } from './ProductPicker';

const PRICE_UNITS: Record<NewPrice['package_unit'], string> = { g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.' };

/** Modal sheet for recording or updating a household price for a single product. */
export function PriceSheet({
  productId,
  initialPrice = null,
  chainName,
  onClose,
  onSaved,
}: {
  productId: string | null;
  initialPrice?: OwnPrice | null;
  chainName?: string | null;
  onClose: () => void;
  onSaved: (shared: boolean) => void;
}) {
  const { gateway, catalog, reportError, household } = useApp();
  const needChainLookup = chainName === undefined && Boolean(household?.store_chain_id);
  const chainsLoad = useLoad(() => (needChainLookup ? loadChains() : Promise.resolve([])), [needChainLookup]);
  const resolvedChainName = useMemo(() => {
    if (chainName !== undefined) return chainName;
    if (!household?.store_chain_id) return null;
    return chainsLoad.data?.find((c) => c.id === household.store_chain_id)?.name ?? null;
  }, [chainName, chainsLoad.data, household?.store_chain_id]);

  const startProductId = initialPrice?.product_id ?? productId;
  const [product, setProduct] = useState<Product | null>(startProductId ? (catalog.products[startProductId] ?? null) : null);
  const [price, setPrice] = useState<number | null>(initialPrice ? Math.round(initialPrice.price_kop) / 100 : null);
  const [size, setSize] = useState<number | null>(initialPrice ? initialPrice.package_size : null);
  const [unit, setUnit] = useState<NewPrice['package_unit']>(initialPrice ? initialPrice.package_unit : 'g');
  const [kind, setKind] = useState<'manual' | 'receipt'>(initialPrice?.kind === 'receipt' ? 'receipt' : 'manual');
  const [loose, setLoose] = useState(Boolean(initialPrice?.loose));
  // A price is either for the chosen chain or for any shop; nothing is tied to a chain silently.
  const [scope, setScope] = useState<'chain' | 'any'>(
    initialPrice ? (initialPrice.chain_id ? 'chain' : 'any') : (household?.store_chain_id ? 'chain' : 'any'),
  );
  useEffect(() => {
    if (product) {
      if (initialPrice && product.id === initialPrice.product_id) return;
      setUnit(product.package?.unit ?? (product.base_unit === 'ml' ? 'ml' : product.base_unit === 'pcs' ? 'pcs' : 'g'));
      setSize(product.package ? product.package.size : null);
    }
  }, [product, initialPrice]);
  const priceBad = price !== null && !(Number.isFinite(price) && price >= 0.01 && price <= 100000);
  const sizeBad = size !== null && !(Number.isFinite(size) && size > 0 && size <= 100000);
  // Only units the product converts to: a price «за шт.» for flour would never reach the list.
  const units = (Object.keys(PRICE_UNITS) as NewPrice['package_unit'][]).filter((u) => !product || toBase(product, 1, u) !== null);
  const unitBad = product !== null && !units.includes(unit);
  const sizePresets = unit === 'pcs' ? [1, 6, 10] : unit === 'kg' || unit === 'l' ? [0.5, 1, 2] : [250, 500, 900, 1000];
  const valid = product && price !== null && size !== null && !priceBad && !sizeBad && !unitBad;
  const unitPreview = !priceBad && !sizeBad ? unitPriceLabel(price, size, unit) : null;
  const save = async () => {
    if (!product || price === null || size === null) return;
    try {
      const chain_id = scope === 'chain' ? (household?.store_chain_id ?? null) : null;
      const r = await gateway.addPrices([{ product_id: product.id, price_kop: Math.round(price * 100), package_size: size, package_unit: unit, kind, chain_id, loose }]);
      if (initialPrice) {
        await gateway.deletePrice(initialPrice.id);
      }
      onSaved(r.shared > 0);
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <Sheet open onClose={onClose} title={initialPrice ? 'Изменить цену' : 'Цена продукта'} footer={<button type="button" className="btn primary" disabled={!valid} onClick={() => void save()}>Сохранить</button>}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        <ProductPicker value={product?.id ?? null} onChange={setProduct} />
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="Цена, ₽" error={priceBad ? 'От 0,01 ₽.' : undefined}>
            <NumberInput decimal data-autofocus={product ? true : undefined} style={{ width: 130 }} value={price} onChange={setPrice} invalid={priceBad} />
          </Field>
          <Field label={loose ? 'Цена за' : 'Размер упаковки'} error={sizeBad ? 'Больше нуля.' : undefined}>
            <NumberInput decimal style={{ width: 110 }} value={size} onChange={setSize} invalid={sizeBad} />
          </Field>
          <Field label="Ед." error={unitBad ? 'Не подходит продукту.' : undefined}>
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value as NewPrice['package_unit'])}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {PRICE_UNITS[u]}
                </option>
              ))}
              {unitBad && <option value={unit}>{PRICE_UNITS[unit]}</option>}
            </select>
          </Field>
        </div>
        <div className="chips" role="group" aria-label="Быстрый выбор упаковки">
          {sizePresets.map((preset) => (
            <button
              type="button"
              key={preset}
              className="chip small"
              aria-pressed={size === preset}
              onClick={() => setSize(preset)}
            >
              {num(preset, 1)} {PRICE_UNITS[unit]}
            </button>
          ))}
        </div>
        {unitPreview && (
          <p className="muted small" aria-live="polite" style={{ margin: 0 }}>
            {unitPreview}
          </p>
        )}
        <Segmented
          label="Как продаётся"
          value={loose ? 'loose' : 'package'}
          onChange={(v) => {
            setLoose(v === 'loose');
            // A loose price is usually written «за 1 кг»: start there instead of the package size.
            if (v === 'loose' && product) {
              const u = product.base_unit === 'ml' ? 'l' : product.base_unit === 'pcs' ? 'pcs' : 'kg';
              setUnit(u);
              setSize(1);
            }
          }}
          options={[
            { value: 'package', label: 'Упаковкой' },
            { value: 'loose', label: 'На развес' },
          ]}
        />
        {loose && <p className="muted tiny">На развес покупается ровно нужное количество, без округления до упаковок.</p>}
        <Segmented label="Откуда цена" value={kind} onChange={setKind} options={[{ value: 'manual', label: 'Ввожу вручную' }, { value: 'receipt', label: 'Из чека' }]} />
        {household?.store_chain_id ? (
          <div className="stack" style={{ ['--gap' as string]: '6px' }}>
            <span className="label">Для какого магазина</span>
            <Segmented
              label="Для какого магазина"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'chain', label: `Только «${resolvedChainName ?? 'выбранная сеть'}»` },
                { value: 'any', label: 'Любой магазин' },
              ]}
            />
            <p className="muted tiny">Цена только для сети не применяется, если в настройках выбран другой магазин.</p>
          </div>
        ) : (
          <p className="muted tiny">Магазин не выбран — цена будет действовать для любого магазина.</p>
        )}
      </form>
    </Sheet>
  );
}
