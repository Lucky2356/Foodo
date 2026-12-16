import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { snapshotCatalog } from '../engine';
import { useApp, useLoad } from '../state/app';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import { Banner, Empty, ErrorBox, Loading, PageHead, RecipeCover } from '../ui/kit';
import { cookingPlan, formatCookDayIngredientsText, formatCookDayPlanText, summarizeCookDayIngredients } from '../lib/cooking';
import type { CookDay, CookTask } from '../lib/cooking';
import { dayMonth, deviceTimeZone, humanDate, localDate } from '../lib/dates';
import { minutes, num, plural, quantity } from '../lib/format';
import { SLOT_NAMES } from '../lib/recipes';

function portionsLabel(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return `${num(rounded, 1)} ${Number.isInteger(rounded) ? plural(rounded, 'порция', 'порции', 'порций') : 'порции'}`;
}

/** «Готовка»: what to cook on which day, for how many portions, and what goes to the fridge. */
export default function CookingPage() {
  const { household, canWrite, catalog, gateway, reportError, toast, bump } = useApp();
  const { record, loading, error, reload } = useCurrentMenu();
  const pantry = useLoad(() => gateway.listPantry(), [gateway]);
  const [expandAll, setExpandAll] = useState(false);
  const [onlyRemaining, setOnlyRemaining] = useState(false);
  const [hideMiseAtHome, setHideMiseAtHome] = useState(false);
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const plan = useMemo(() => (record ? cookingPlan(record.menu, record.cooked_batches) : []), [record]);

  const done = useMemo(() => plan.filter((d) => d.date < today && d.tasks.every((t) => t.cooked)), [plan, today]);
  const open = useMemo(() => plan.filter((d) => !done.includes(d)), [plan, done]);
  const anyOpenCooked = useMemo(() => open.some((d) => d.tasks.some((t) => t.cooked)), [open]);
  const visibleOpen = useMemo(
    () => (onlyRemaining ? open.map((d) => ({ ...d, tasks: d.tasks.filter((t) => !t.cooked) })).filter((d) => d.tasks.length > 0) : open),
    [open, onlyRemaining],
  );
  const snap = useMemo(() => (record ? snapshotCatalog(record.menu, catalog) : catalog), [record, catalog]);
  const nextUncookedDay = useMemo(() => open.find((d) => d.tasks.some((t) => !t.cooked)) ?? null, [open]);
  const miseEnPlace = useMemo(
    () => (nextUncookedDay ? summarizeCookDayIngredients(nextUncookedDay, snap, pantry.data ?? [], today) : []),
    [nextUncookedDay, snap, pantry.data, today],
  );
  const visibleMise = useMemo(
    () => (hideMiseAtHome ? miseEnPlace.filter((i) => !i.atHome) : miseEnPlace),
    [miseEnPlace, hideMiseAtHome],
  );

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} />;
  if (!record) {
    return (
      <Empty
        page
        icon="chef"
        title="Пока нечего готовить"
        action={
          canWrite ? (
            <Link className="btn primary" to="/start">
              Составить меню
            </Link>
          ) : undefined
        }
      >
        Составьте меню — здесь появится план: что приготовить в какой день и на сколько порций.
      </Empty>
    );
  }

  const cook = async (task: CookTask) => {
    if (!canWrite) return;
    try {
      const r = await gateway.cook(record.id, task.batchId);
      toast(r.created ? `${task.recipe?.name ?? 'Блюдо'}: приготовлено, продукты списаны из остатков дома` : 'Это блюдо уже отмечено', { tone: 'success' });
      bump();
      reload();
      pantry.reload();
    } catch (e) {
      reportError(e);
    }
  };

  return (
    <div className="stack medium" style={{ ['--gap' as string]: '18px' }}>
      <PageHead
        eyebrow={`Меню с ${dayMonth(record.menu.start_date)}`}
        title="Готовка"
        subtitle="Что приготовить и когда. Отметьте «Приготовлено» — продукты спишутся из того, что есть дома."
        actions={
          <>
            {anyOpenCooked && (
              <button type="button" className="chip small" aria-pressed={onlyRemaining} onClick={() => setOnlyRemaining((v) => !v)}>
                Только неготовые
              </button>
            )}
            {nextUncookedDay && (
              <button
                type="button"
                className="btn ghost small"
                onClick={async () => {
                  const text = formatCookDayPlanText(nextUncookedDay, today);
                  if (!text) return;
                  try {
                    await navigator.clipboard.writeText(text);
                    toast('План готовки скопирован', { tone: 'success' });
                  } catch {
                    toast('Не удалось скопировать план', { tone: 'error' });
                  }
                }}
              >
                <Icon name="copy" size={16} /> План на день
              </button>
            )}
            {visibleOpen.length > 2 && (
              <button type="button" className="btn ghost small" aria-expanded={expandAll} onClick={() => setExpandAll((v) => !v)}>
                {expandAll ? 'Свернуть дальние дни' : 'Развернуть все дни'}
              </button>
            )}
            <Link className="btn ghost small" to="/shopping">
              <Icon name="cart" size={16} /> Покупки
            </Link>
          </>
        }
      />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: отмечать приготовление и списывать остатки могут редактор и владелец семьи.
        </Banner>
      )}
      {nextUncookedDay && miseEnPlace.length > 0 && (
        <details className="card mise-en-place">
          <summary className="row between" style={{ cursor: 'pointer', listStyle: 'none' }}>
            <span className="row" style={{ ['--gap' as string]: '8px' }}>
              <Icon name="box" size={18} />
              <strong>Что достать для готовки ({humanDate(nextUncookedDay.date, today).toLowerCase()})</strong>
            </span>
            <span className="row" style={{ ['--gap' as string]: '6px' }}>
              <span className="badge">{miseEnPlace.length} поз.</span>
              <Icon name="down" size={16} />
            </span>
          </summary>
          <div className="row between wrap" style={{ marginTop: 10, ['--gap' as string]: '8px' }}>
            {miseEnPlace.some((i) => i.atHome) ? (
              <button type="button" className="chip small" aria-pressed={hideMiseAtHome} onClick={() => setHideMiseAtHome((v) => !v)}>
                Нет дома ({miseEnPlace.filter((i) => !i.atHome).length})
              </button>
            ) : (
              <span className="muted tiny">Позиции на все блюда дня</span>
            )}
            <button
              type="button"
              className="btn ghost small"
              disabled={visibleMise.length === 0}
              onClick={async () => {
                const text = formatCookDayIngredientsText(humanDate(nextUncookedDay.date, today).toLowerCase(), visibleMise);
                if (!text) return;
                try {
                  await navigator.clipboard.writeText(text);
                  toast('Список продуктов скопирован', { tone: 'success' });
                } catch {
                  toast('Не удалось скопировать список', { tone: 'error' });
                }
              }}
            >
              <Icon name="copy" size={15} /> Скопировать продукты
            </button>
          </div>
          {visibleMise.length === 0 ? (
            <p className="muted small" style={{ marginTop: 10, marginBottom: 0 }}>
              Все нужные продукты на этот день уже есть дома.
            </p>
          ) : (
            <ul className="mise-list" style={{ marginTop: 10 }}>
              {visibleMise.map((item) => (
                <li key={`${item.productId}:${item.unit}`} className="mise-row row between wrap">
                  <div className="stack" style={{ ['--gap' as string]: '2px', minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>
                      {item.name}
                      {item.atHome && <span className="badge green" style={{ marginLeft: 6 }}>есть дома</span>}
                    </span>
                    <span className="muted tiny">{item.recipes.join(', ')}</span>
                  </div>
                  <span className="num small" style={{ fontWeight: 650 }}>
                    {quantity(item.qty, item.unit)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {visibleOpen.length === 0 && (
        <Empty icon="check" title="Всё приготовлено">
          По этому меню готовить больше нечего.
        </Empty>
      )}
      {/* Today and the next cooking day are open; later days fold into one line each unless expanded. */}
      {visibleOpen.map((day, i) => (
        <CookDaySection key={day.date} day={day} today={today} canWrite={canWrite} onCook={cook} folded={!expandAll && i >= 2} />
      ))}
      {done.length > 0 && (
        <details className="disclosure">
          <summary>
            Уже приготовлено: {done.length} {plural(done.length, 'день', 'дня', 'дней')}
          </summary>
          <div className="stack" style={{ marginTop: 12 }}>
            {done.map((day) => (
              <CookDaySection key={day.date} day={day} today={today} canWrite={canWrite} onCook={onCookFallback} />
            ))}
          </div>
        </details>
      )}
      <p className="muted tiny">«Съесть до» — день, до которого блюдо запланировано в меню, а не срок годности: сроки хранения рецептов не проверены, ориентируйтесь на свои правила хранения.</p>
    </div>
  );
  function onCookFallback(t: CookTask) {
    return cook(t);
  }
}

function CookDaySection({ day, today, canWrite, onCook, folded = false }: { day: CookDay; today: string; canWrite: boolean; onCook: (t: CookTask) => Promise<void>; folded?: boolean }) {
  const total = day.tasks.length;
  const cookedCount = day.tasks.filter((t) => t.cooked).length;
  const left = total - cookedCount;
  const leftPortions = day.tasks.filter((t) => !t.cooked).reduce((s, t) => s + t.portions, 0);
  const counts = (
    <span className="muted small">
      {left === 0 ? 'всё приготовлено' : `${left} ${plural(left, 'блюдо', 'блюда', 'блюд')}`}
      {left > 0 && leftPortions > 0 ? ` · ${portionsLabel(leftPortions)}` : ''}
      {left > 0 && day.activeMin !== null ? ` · активно ≈ ${minutes(day.activeMin)}` : ''}
    </span>
  );
  const tasks = day.tasks.map((t) => <CookTaskCard key={t.batchId} task={t} day={day} canWrite={canWrite} onCook={onCook} />);
  if (folded) {
    return (
      <details className="disclosure cook-day">
        <summary>
          <span className="cook-day-title">{humanDate(day.date, today)}</span> {counts}
        </summary>
        <div className="cook-tasks" style={{ marginTop: 12 }}>
          {tasks}
        </div>
      </details>
    );
  }
  return (
    <section className="stack" style={{ ['--gap' as string]: '10px' }} aria-labelledby={`cook-${day.date}`}>
      <div className="section-title" style={{ marginBottom: 0 }}>
        <h2 id={`cook-${day.date}`} className="h3">
          {humanDate(day.date, today)}
        </h2>
        {counts}
      </div>
      {total > 1 && (
        <div className="stack" style={{ ['--gap' as string]: '4px' }}>
          <div className="row between tiny muted">
            <span>Готово {cookedCount} из {total}</span>
          </div>
          <progress className="macro-bar" max={total} value={cookedCount} data-tone={left === 0 ? 'ok' : undefined} aria-label={`Прогресс готовки: ${cookedCount} из ${total}`} />
        </div>
      )}
      <div className="cook-tasks">{tasks}</div>
    </section>
  );
}

function CookTaskCard({ task: t, day, canWrite, onCook }: { task: CookTask; day: CookDay; canWrite: boolean; onCook: (t: CookTask) => Promise<void> }) {
  const sameDay = t.meals.filter((m) => m.date === day.date).map((m) => (SLOT_NAMES[m.slot] ?? m.slot).toLowerCase());
  const later = t.meals.filter((m) => m.date !== day.date).map((m) => `${(SLOT_NAMES[m.slot] ?? m.slot).toLowerCase()} ${dayMonth(m.date)}`);
  const batchPortions = Math.max(0.25, Math.min(30, Math.round(t.portions * 100) / 100));
  const qs = new URLSearchParams({ portions: String(batchPortions) });
  if (t.methodId) qs.set('method', t.methodId);
  const recipeUrl = `/recipes/${t.recipeId}?${qs.toString()}`;
  const cookUrl = `${recipeUrl}&cook=1`;
  return (
    <article className={`card cook-task${t.cooked ? ' done' : ''}`}>
      <div className="cook-thumb" aria-hidden="true">
        {t.recipe && <RecipeCover recipe={t.recipe} />}
      </div>
      <div className="stack grow" style={{ ['--gap' as string]: '6px' }}>
        <h3 className="cook-name">{t.recipe?.name ?? 'Рецепт недоступен'}</h3>
        <p className="muted small">
          {t.totalMin !== null ? `${minutes(t.totalMin)}${t.activeMin !== null ? ` · активно ${minutes(t.activeMin)}` : ''} · ` : ''}
          {portionsLabel(t.portions)}
          {t.methodName ? ` · ${t.methodName.toLowerCase()}` : ''}
        </p>
        <p className="small">
          <span className="muted">Едим: </span>
          {[sameDay.length ? `на ${sameDay.join(' и ')}` : null, ...later].filter(Boolean).join(', ')}
        </p>
        {t.leftoverPortions > 0 && (
          <p className="small">
            <span className="badge blue">
              <Icon name="box" size={13} /> В холодильник {portionsLabel(t.leftoverPortions)} · съесть до {dayMonth(t.lastMealDate)}
            </span>
          </p>
        )}
        <div className="row wrap" style={{ marginTop: 4 }}>
          {t.recipe && (
            <>
              <Link className="btn small ghost" to={recipeUrl}>
                <Icon name="book" size={16} /> Как готовить
              </Link>
              <Link className="btn small" to={cookUrl}>
                <Icon name="play" size={16} /> Готовить
              </Link>
            </>
          )}
          {t.cooked ? (
            <span className="badge green">
              <Icon name="check" size={13} /> Приготовлено
            </span>
          ) : canWrite ? (
            <button className="btn small primary" onClick={() => void onCook(t)}>
              <Icon name="check" size={16} /> Приготовлено
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
