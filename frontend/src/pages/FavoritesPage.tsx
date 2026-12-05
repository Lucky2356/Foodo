import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../state/app';
import { useFullCatalog } from '../state/catalog';
import { Icon } from '../ui/icons';
import { Chip, Empty, PageHead } from '../ui/kit';
import { CATEGORY_NAMES, matchesSearch, searchTokens } from '../lib/recipes';
import { RecipeCard } from './RecipesPage';

export default function FavoritesPage() {
  const { favorites, canWrite } = useApp();
  // Own recipes can be favourites too, so look them up in the catalogue that includes them.
  const { catalog, custom } = useFullCatalog();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const tokens = useMemo(() => searchTokens(query), [query]);

  const favList = useMemo(
    () => [...favorites].map((id) => catalog.recipes[id]).filter((r): r is NonNullable<typeof r> => Boolean(r)),
    [favorites, catalog],
  );

  const categories = useMemo(
    () => [...new Set([...favList, ...custom].map((r) => r.category))],
    [favList, custom],
  );

  const filterRecipe = (r: NonNullable<(typeof favList)[number]>) => {
    if (category && r.category !== category) return false;
    if (tokens.length > 0 && !matchesSearch(`${r.name} ${r.description}`, tokens)) return false;
    return true;
  };

  const visibleFavs = favList.filter(filterRecipe);
  const visibleCustom = custom.filter(filterRecipe);
  const hasAny = favList.length > 0 || custom.length > 0;

  return (
    <div className="stack" style={{ ['--gap' as string]: '18px' }}>
      <PageHead
        eyebrow="Коллекция"
        title="Избранное"
        actions={
          canWrite ? (
            <Link className="btn ghost" to="/recipes/new">
              <Icon name="plus" size={18} /> Свой рецепт
            </Link>
          ) : undefined
        }
      />
      {hasAny && (
        <div className="stack" style={{ ['--gap' as string]: '10px' }}>
          <search>
            <input
              type="search"
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск в избранном и своих рецептах"
              aria-label="Поиск в избранном и своих рецептах"
              autoComplete="off"
            />
          </search>
          {categories.length > 1 && (
            <div className="chips" role="group" aria-label="Категории">
              <Chip on={category === null} onClick={() => setCategory(null)}>
                Все
              </Chip>
              {categories.map((cat) => (
                <Chip key={cat} on={category === cat} onClick={() => setCategory(category === cat ? null : cat)}>
                  {CATEGORY_NAMES[cat] ?? cat}
                </Chip>
              ))}
            </div>
          )}
        </div>
      )}
      {favList.length === 0 ? (
        <Empty icon="heart" title="Здесь будут любимые блюда" action={<Link className="btn primary" to="/recipes">К рецептам</Link>}>
          {canWrite ? 'Нажмите на сердечко у рецепта, чтобы сохранить его.' : 'Рецептов в избранном пока нет.'}
        </Empty>
      ) : visibleFavs.length === 0 && visibleCustom.length === 0 ? (
        <Empty
          icon="search"
          title="Совпадений нет"
          action={
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setQuery('');
                setCategory(null);
              }}
            >
              Сбросить поиск
            </button>
          }
        />
      ) : (
        visibleFavs.length > 0 && (
          <div className="grid recipe-list">
            {visibleFavs.map((r) => (
              <RecipeCard key={r.id} recipe={r} />
            ))}
          </div>
        )
      )}
      {visibleCustom.length > 0 && (
        <section className="stack">
          <h2>Мои рецепты</h2>
          <p className="muted small">Видны только вам и участвуют в подборе меню.</p>
          <div className="grid recipe-list">
            {visibleCustom.map((r) => (
              <RecipeCard key={r.id} recipe={r} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
