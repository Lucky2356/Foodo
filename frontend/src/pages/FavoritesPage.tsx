import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Recipe } from '../engine';
import { useApp } from '../state/app';
import { useFullCatalog } from '../state/catalog';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import { Chip, Empty, PageHead } from '../ui/kit';
import { CATEGORY_NAMES, matchesSearch, searchTokens } from '../lib/recipes';
import { AddToMenuSheet, RecipeCard } from './RecipesPage';

export default function FavoritesPage() {
  const { favorites, canWrite, household, gateway, reportError, toast } = useApp();
  // Own recipes can be favourites too, so look them up in the catalogue that includes them.
  const { catalog, custom } = useFullCatalog();
  const { record, setRecord } = useCurrentMenu();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [addingRecipe, setAddingRecipe] = useState<Recipe | null>(null);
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
  const isFiltered = Boolean(query.trim()) || category !== null;
  const subtitle = hasAny
    ? `Избранных: ${favList.length}${custom.length > 0 ? ` · своих: ${custom.length}` : ''}`
    : undefined;

  return (
    <div className="stack" style={{ ['--gap' as string]: '18px' }}>
      <PageHead
        eyebrow="Коллекция"
        title="Избранное"
        subtitle={subtitle}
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
            <label className="search">
              <span className="visually-hidden">Поиск в избранном и своих рецептах</span>
              <Icon name="search" size={18} />
              <input
                type="search"
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск в избранном и своих рецептах"
                aria-label="Поиск в избранном и своих рецептах"
                autoComplete="off"
              />
              {query && (
                <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск">
                  <Icon name="close" size={16} />
                </button>
              )}
            </label>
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
      {!hasAny ? (
        <Empty icon="heart" title="Здесь будут любимые блюда" action={<Link className="btn primary" to="/recipes">К рецептам</Link>}>
          {canWrite ? 'Нажмите на сердечко у рецепта, чтобы сохранить его.' : 'Рецептов в избранном пока нет.'}
        </Empty>
      ) : visibleFavs.length === 0 && visibleCustom.length === 0 ? (
        <Empty
          icon="search"
          title="Совпадений нет"
          action={
            isFiltered ? (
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
            ) : undefined
          }
        />
      ) : visibleFavs.length > 0 ? (
        <div className="grid recipe-list">
          {visibleFavs.map((r) => (
            <RecipeCard
              key={r.id}
              recipe={r}
              onAddToMenu={canWrite && record ? (rec) => setAddingRecipe(rec) : undefined}
            />
          ))}
        </div>
      ) : (
        favList.length === 0 && !isFiltered && (
          <div className="card row wrap between">
            <span className="muted small">
              {canWrite ? 'В избранном пока пусто — сохраняйте любимые блюда сердечком.' : 'Рецептов в избранном пока нет.'}
            </span>
            <Link className="btn ghost small" to="/recipes">
              К рецептам
            </Link>
          </div>
        )
      )}
      {visibleCustom.length > 0 && (
        <section className="stack">
          <h2>Мои рецепты</h2>
          <p className="muted small">Видны только вам и участвуют в подборе меню.</p>
          <div className="grid recipe-list">
            {visibleCustom.map((r) => (
              <RecipeCard
                key={r.id}
                recipe={r}
                onAddToMenu={canWrite && record ? (rec) => setAddingRecipe(rec) : undefined}
              />
            ))}
          </div>
        </section>
      )}
      {canWrite && record && addingRecipe && (
        <AddToMenuSheet
          recipe={addingRecipe}
          record={record}
          onClose={() => setAddingRecipe(null)}
          onAdd={async (date, slot) => {
            const slotMembers = (household?.settings.slot_members?.[slot] ?? record.menu.member_ids).filter((id) => record.menu.member_ids.includes(id));
            const memberIds = slotMembers.length > 0 ? slotMembers : record.menu.member_ids;
            try {
              const saved = await gateway.applyOp(record.id, { op: 'add', date, slot, recipe_id: addingRecipe.id, member_ids: memberIds }, record.revision);
              setRecord(saved);
              toast(`«${addingRecipe.name}» добавлено в меню`, { tone: 'success' });
              setAddingRecipe(null);
            } catch (e) {
              reportError(e);
            }
          }}
        />
      )}
    </div>
  );
}
