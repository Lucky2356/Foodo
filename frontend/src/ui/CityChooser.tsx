import { useEffect, useMemo, useState } from 'react';
import { chainsForCity, detectCity, loadChains, loadCities, searchCities } from '../data/geo';
import type { Chain, City } from '../data/geo';
import { NATIVE_BUILD } from '../lib/config';
import { useApp } from '../state/app';
import { Icon } from './icons';
import { Chip } from './kit';

const POPULAR_CITY_NAMES = ['Москва', 'Санкт-Петербург', 'Казань', 'Екатеринбург', 'Новосибирск'] as const;

/**
 * City and store choice, used by the questionnaire and the settings. The location is resolved on the
 * device against the bundled city list; only the chosen city and chain ids are stored.
 */
export function CityChooser({
  cityId,
  chainId,
  onCity,
  onChain,
  onClear,
}: {
  cityId: string | null;
  chainId: string | null;
  onCity: (city: City) => void | Promise<void>;
  onChain: (chain: Chain | null) => void | Promise<void>;
  onClear?: () => void | Promise<void>;
}) {
  const { reportError } = useApp();
  const [cities, setCities] = useState<City[]>([]);
  const [chains, setChains] = useState<Chain[]>([]);
  const [query, setQuery] = useState('');
  const [detecting, setDetecting] = useState(false);
  useEffect(() => {
    void loadCities().then(setCities);
    void loadChains().then(setChains);
  }, []);
  const city = useMemo(() => cities.find((c) => c.id === cityId) ?? null, [cities, cityId]);
  const popularCities = useMemo(
    () =>
      POPULAR_CITY_NAMES
        .map((name) => cities.find((c) => c.name === name))
        .filter((c): c is City => Boolean(c)),
    [cities],
  );
  const cityMatches = useMemo(() => (query ? searchCities(cities, query, 12) : []), [cities, query]);
  const available = city ? chainsForCity(chains, city) : [];
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await detectCity();
      await onCity(found.city);
    } catch (e) {
      reportError(e);
    } finally {
      setDetecting(false);
    }
  };
  return (
    <div className="stack" style={{ ['--gap' as string]: '12px' }}>
      {(!NATIVE_BUILD || city) && (
        <div className="row wrap">
          {!NATIVE_BUILD && (
            <button type="button" className="btn primary" onClick={() => void detect()} disabled={detecting}>
              {detecting ? <span className="spinner" /> : <Icon name="location" size={18} />} Определить мой город
            </button>
          )}
          {city && (
            <>
              <span className="badge green">
                <Icon name="location" size={14} /> {city.name}, {city.region}
              </span>
              {onClear && (
                <button type="button" className="btn ghost small" onClick={() => void onClear()} aria-label="Сбросить город">
                  <Icon name="close" size={15} /> Сбросить город
                </button>
              )}
            </>
          )}
        </div>
      )}
      <label className="search">
        <span className="visually-hidden">Найти город</span>
        <Icon name="search" size={18} />
        <input className="input" placeholder={NATIVE_BUILD ? 'Найдите город' : 'Или найдите город вручную'} value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск города">
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      {!query && !city && popularCities.length > 0 && (
        <div className="chips" role="group" aria-label="Популярные города">
          {popularCities.map((c) => (
            <button key={c.id} type="button" className="chip" onClick={() => void onCity(c)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      {query &&
        (cityMatches.length > 0 ? (
          <div className="chips">
            {cityMatches.map((c) => (
              <button
                key={c.id}
                type="button"
                className="chip"
                onClick={() => {
                  setQuery('');
                  void onCity(c);
                }}
              >
                {c.name} <span className="faint small">{c.region}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="muted small">Города с таким названием не нашлось.</p>
        ))}
      <p className="muted tiny">
        {NATIVE_BUILD
          ? 'Выберите город из встроенного списка, чтобы видеть местные цены; выбор хранится только на этом устройстве.'
          : 'Местоположение используется только на этом устройстве, чтобы найти ближайший город из встроенного списка; координаты никуда не отправляются.'}
      </p>
      {city && (
        <div className="stack" style={{ ['--gap' as string]: '8px' }}>
          <span className="label">Где обычно покупаете</span>
          <div className="chips">
            <Chip on={!chainId} onClick={() => void onChain(null)}>
              Любой магазин
            </Chip>
            {available.map((c) => (
              <Chip key={c.id} on={chainId === c.id} onClick={() => void onChain(c)}>
                {c.name}
              </Chip>
            ))}
          </div>
          <p className="muted tiny">Без выбора магазина считаем по средним ценам Росстата для вашего города или региона. Список сетей составлен по открытым данным и может быть неточным.</p>
        </div>
      )}
    </div>
  );
}
