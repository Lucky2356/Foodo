import { useId, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { MenuSummary } from '../data/types';
import { useApp, useLoad } from '../state/app';
import { Icon } from '../ui/icons';
import { Banner, Chip, Empty, ErrorBox, Loading, PageHead, Sheet } from '../ui/kit';
import { addDaysIso, dateRange, dayMonth, deviceTimeZone, localDate } from '../lib/dates';
import { plural } from '../lib/format';
import { isMenuActive } from '../lib/menuAnalytics';
import { normalizeSearch } from '../lib/shopping';

function titleOf(m: MenuSummary): string {
  return m.title || `${dayMonth(m.start_date)} — ${dayMonth(addDaysIso(m.start_date, m.days - 1))}`;
}

export default function MenuHistoryPage() {
  const { household, gateway, canWrite, currentMenuId, setCurrentMenuId, reportError, toast } = useApp();
  const navigate = useNavigate();
  const { data, loading, error, reload, setData } = useLoad(() => gateway.listMenus(), [gateway]);
  const [query, setQuery] = useState('');
  const [onlyFav, setOnlyFav] = useState(false);
  const [onlyActive, setOnlyActive] = useState(false);
  const [sortBy, setSortBy] = useState<'recent' | 'days'>('recent');
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const renameId = useId();
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const menus = useMemo(() => data ?? [], [data]);
  const q = normalizeSearch(query);
  const favCount = useMemo(() => menus.filter((m) => m.is_favorite).length, [menus]);
  const activeCount = useMemo(() => menus.filter((m) => isMenuActive(m.start_date, m.days, today)).length, [menus, today]);
  const hasActiveFilter = activeCount > 0 && activeCount < menus.length;
  const effectiveOnlyActive = onlyActive && hasActiveFilter;

  const visibleMenus = useMemo(() => {
    const filtered = menus.filter((m) => {
      if (onlyFav && !m.is_favorite) return false;
      if (effectiveOnlyActive && !isMenuActive(m.start_date, m.days, today)) return false;
      if (!q) return true;
      return normalizeSearch(titleOf(m)).includes(q);
    });
    if (sortBy === 'days') {
      return [...filtered].sort((a, b) => b.days - a.days || b.updated_at.localeCompare(a.updated_at));
    }
    return filtered;
  }, [menus, onlyFav, effectiveOnlyActive, today, q, sortBy]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;

  const favorites = visibleMenus.filter((m) => m.is_favorite);
  const rest = visibleMenus.filter((m) => !m.is_favorite);

  const remove = async (id: string) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      await gateway.deleteMenu(id);
      setData(menus.filter((x) => x.id !== id));
      if (id === currentMenuId) setCurrentMenuId(null);
      setDeleting(null);
      toast('Меню удалено', { tone: 'success' });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async () => {
    if (!canWrite || !renaming) return;
    const clean = renaming.title.trim();
    setBusy(true);
    try {
      await gateway.updateMenuMeta(renaming.id, { title: clean });
      setData(menus.map((x) => (x.id === renaming.id ? { ...x, title: clean } : x)));
      setRenaming(null);
      toast('Название обновлено', { tone: 'success' });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };

  const row = (m: MenuSummary) => {
    const label = titleOf(m);
    const endDate = addDaysIso(m.start_date, m.days - 1);
    const range = dateRange(m.start_date, endDate);
    const isCurrent = m.id === currentMenuId;
    const isOngoing = m.start_date <= today && endDate >= today;
    const isPast = endDate < today;
    return (
      <div key={m.id} className="card row">
        <button
          className="grow"
          style={{ textAlign: 'left', border: 0, background: 'none', cursor: 'pointer', padding: 0 }}
          onClick={() => {
            setCurrentMenuId(m.id);
            navigate('/menu');
          }}
        >
          <span className="row wrap" style={{ ['--gap' as string]: '6px', alignItems: 'center' }}>
            <strong>{label}</strong>
            {isCurrent && <span className="badge green">Открыто</span>}
            {isOngoing && <span className="badge blue">Идёт сейчас</span>}
            {isPast && <span className="badge">Прошло</span>}
          </span>
          <span className="muted small" style={{ display: 'block' }}>
            {range} · {m.days} {plural(m.days, 'день', 'дня', 'дней')} · изменено {new Date(m.updated_at).toLocaleDateString('ru-RU')}
          </span>
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Открыть покупки: ${label}`}
          title="Список покупок"
          onClick={() => {
            setCurrentMenuId(m.id);
            navigate('/shopping');
          }}
        >
          <Icon name="cart" />
        </button>
        {canWrite && (
          <>
            <button
              className="icon-btn"
              aria-label={`Переименовать меню: ${label}`}
              onClick={() => setRenaming({ id: m.id, title: label })}
            >
              <Icon name="edit" />
            </button>
            <button
              className={`icon-btn ${m.is_favorite ? 'active' : ''}`}
              aria-pressed={m.is_favorite}
              aria-label={m.is_favorite ? 'Убрать из избранных меню' : 'Сохранить в избранные меню'}
              onClick={async () => {
                try {
                  await gateway.updateMenuMeta(m.id, { is_favorite: !m.is_favorite });
                  setData(menus.map((x) => (x.id === m.id ? { ...x, is_favorite: !x.is_favorite } : x)));
                } catch (e) {
                  reportError(e);
                }
              }}
            >
              <Icon name="star" fill={m.is_favorite ? 'currentColor' : 'none'} />
            </button>
            <button
              className="icon-btn"
              aria-label={`Удалить меню: ${label}`}
              onClick={() => setDeleting({ id: m.id, title: label })}
            >
              <Icon name="trash" />
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="stack">
      <PageHead
        eyebrow="Меню"
        title="История и избранные меню"
        subtitle={menus.length > 0 ? `Сохранённых меню: ${menus.length}${favCount > 0 ? ` · избранных: ${favCount}` : ''}` : undefined}
        actions={
          canWrite ? (
            <Link className="btn primary small" to="/menu?new=1">
              <Icon name="sparkle" size={16} /> Новое меню
            </Link>
          ) : undefined
        }
      />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: выбирать избранные меню и удалять историю могут редактор и владелец семьи.
        </Banner>
      )}
      {menus.length > 0 && (
        <search className="row wrap" style={{ ['--gap' as string]: '10px' }}>
          <div className="search grow">
            <Icon name="search" size={18} />
            <input
              type="search"
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по истории меню"
              aria-label="Поиск по истории меню"
              autoComplete="off"
            />
            {query && (
              <button type="button" className="icon-btn small search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
          <Chip on={onlyFav} onClick={() => setOnlyFav((v) => !v)}>
            Избранные ({favCount})
          </Chip>
          {hasActiveFilter && (
            <Chip on={effectiveOnlyActive} onClick={() => setOnlyActive((v) => !v)}>
              Активные ({activeCount})
            </Chip>
          )}
          {menus.length > 1 && (
            <Chip on={sortBy === 'days'} onClick={() => setSortBy((s) => (s === 'recent' ? 'days' : 'recent'))}>
              Сначала длинные
            </Chip>
          )}
        </search>
      )}
      {menus.length === 0 ? (
        <Empty icon="calendar" title="Пока нет сохранённых меню" action={<Link className="btn primary" to="/menu">{canWrite ? 'Составить меню' : 'К меню'}</Link>} />
      ) : visibleMenus.length === 0 ? (
        <Empty
          icon="search"
          title="Ничего не найдено"
          action={
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setQuery('');
                setOnlyFav(false);
                setOnlyActive(false);
              }}
            >
              Сбросить фильтр
            </button>
          }
        />
      ) : (
        <>
          {favorites.length > 0 && (
            <section className="stack">
              <h2>Избранные</h2>
              {favorites.map(row)}
            </section>
          )}
          {rest.length > 0 && (
            <section className="stack">
              <h2>{favorites.length > 0 ? 'Остальные' : 'Все меню'}</h2>
              {rest.map(row)}
            </section>
          )}
        </>
      )}
      {canWrite && renaming && (
        <Sheet
          open
          onClose={() => setRenaming(null)}
          title="Переименовать меню"
          footer={
            <>
              <button type="button" className="btn ghost" onClick={() => setRenaming(null)}>
                Отмена
              </button>
              <button type="submit" form="rename-menu-form" className="btn primary" disabled={busy}>
                Сохранить
              </button>
            </>
          }
        >
          <form
            id="rename-menu-form"
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void saveRename();
            }}
          >
            <div className="field">
              <label htmlFor={renameId}>Название меню</label>
              <input
                id={renameId}
                className="input"
                maxLength={80}
                autoComplete="off"
                value={renaming.title}
                placeholder="Например: Неделя после отпуска"
                onChange={(e) => setRenaming({ ...renaming, title: e.target.value })}
              />
              <small className="muted">Оставьте пустым, чтобы вернуться к названию по датам.</small>
            </div>
          </form>
        </Sheet>
      )}
      {canWrite && deleting && (
        <Sheet
          open
          onClose={() => setDeleting(null)}
          title="Удалить меню?"
          footer={
            <>
              <button className="btn danger" disabled={busy} onClick={() => void remove(deleting.id)}>
                Удалить
              </button>
              <button className="btn ghost" onClick={() => setDeleting(null)}>
                Отмена
              </button>
            </>
          }
        >
          <p>
            Меню «{deleting.title}» и его список покупок будут удалены без возможности восстановления. Продукты в остатках дома останутся.
          </p>
        </Sheet>
      )}
    </div>
  );
}