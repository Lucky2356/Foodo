import { Link, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import type { Member, MemberReport, Recipe } from '../engine';
import type { HabitView } from '../data/types';
import { useApp, useLoad } from '../state/app';
import { useCurrentMenu } from '../state/menu';
import { Icon } from '../ui/icons';
import type { IconName } from '../ui/icons';
import { Banner, Chip, Loading, RecipeCover, photoUrl } from '../ui/kit';
import { APP_NAME, STATIC_BUILD } from '../lib/config';
import { addDaysIso, dayMonth, deviceTimeZone, humanDate, localDate } from '../lib/dates';
import { kcal, macroEnergyShare, minutes, num, plural, rub } from '../lib/format';
import { habitStreak } from '../lib/habits';
import { SLOT_NAMES, summarize } from '../lib/recipes';
import { cookingPlan } from '../lib/cooking';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'calendar', title: 'Меню на 1–35 дней', text: 'Завтрак, обед, перекус и ужин под вашу семью. Любое блюдо меняется одним нажатием.' },
  { icon: 'users', title: 'Порции для каждого', text: 'Одно блюдо — разные порции. КБЖУ считается по своей порции, а не по средней.' },
  { icon: 'shield', title: 'Запреты соблюдаются', text: 'Аллергены и исключённые продукты проверяются по составу, а не по названию блюда.' },
  { icon: 'cart', title: 'Список покупок сам', text: 'Собирается из меню по отделам магазина и вычитает то, что уже есть дома.' },
  { icon: 'store', title: 'Ваш город и магазин', text: 'Город определяется на устройстве, сети подбираются по региону, бюджет проверяется честно.' },
  { icon: 'leaf', title: 'Витамины и ПП', text: 'Режим ПП и учёт витаминов влияют на подбор, а неполные данные помечены.' },
];

const FLOW_STEPS: { num: string; title: string; text: string }[] = [
  { num: '01', title: 'Анкета за 2 минуты', text: 'Возраст, цель, аллергии, предпочтения и техника на вашей кухне.' },
  { num: '02', title: 'Меню и точный КБЖУ', text: 'Свои порции для каждого члена семьи, баланс нутриентов и замены в один тап.' },
  { num: '03', title: 'Список покупок', text: 'По отделам магазина с учётом того, что уже есть дома и реального бюджета.' },
];

const MOCKUP_MEALS: { slot: string; name: string }[] = [
  { slot: 'Завтрак', name: 'Овсянка с ягодами и орехами' },
  { slot: 'Обед', name: 'Борщ с говядиной и зеленью' },
  { slot: 'Ужин', name: 'Индейка с гречкой и овощами' },
];

function ConcentricNutritionRing({
  kcalValue,
  targetKcal,
  proteinPct,
  fatPct,
  carbsPct,
}: {
  kcalValue: number;
  targetKcal: number | null;
  proteinPct: number;
  fatPct: number;
  carbsPct: number;
}) {
  const rings = [
    { r: 56, color: 'var(--macro-p)', fill: Math.min(92, Math.max(18, proteinPct * 2.2)) },
    { r: 47, color: 'var(--macro-f)', fill: Math.min(92, Math.max(18, fatPct * 2.2)) },
    { r: 38, color: 'var(--macro-c)', fill: Math.min(92, Math.max(18, carbsPct * 1.65)) },
  ];
  return (
    <div className="hud-ring-wrap">
      <svg className="hud-ring-svg" viewBox="0 0 132 132" aria-hidden="true">
        {rings.map((ring) => {
          const circ = 2 * Math.PI * ring.r;
          const arc = (ring.fill / 100) * circ;
          return (
            <g key={ring.r}>
              <circle cx="66" cy="66" r={ring.r} fill="none" stroke="rgb(255 255 255 / 12%)" strokeWidth="6" />
              <circle
                cx="66"
                cy="66"
                r={ring.r}
                fill="none"
                stroke={ring.color}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={`${arc} ${circ}`}
              />
            </g>
          );
        })}
      </svg>
      <div className="hud-ring-center">
        <div className="hero-kcal num">{num(Math.round(kcalValue))}</div>
        <div className="muted tiny" style={{ lineHeight: 1.05 }}>ккал</div>
        {targetKcal !== null && (
          <div className="muted tiny num" style={{ fontSize: '0.6875rem', marginTop: 2 }}>
            цель {num(targetKcal)}
          </div>
        )}
      </div>
    </div>
  );
}

/** A few dishes with real photos from each main category, in a stable order. */
function showcase(recipes: Recipe[], perCategory: number): Recipe[] {
  const out: Recipe[] = [];
  for (const category of ['main', 'soup', 'salad', 'breakfast', 'dessert', 'baking']) {
    out.push(...recipes.filter((r) => r.category === category && r.image?.url && r.visibility !== 'private').slice(0, perCategory));
  }
  return out;
}

function Landing() {
  const { catalog } = useApp();
  const allRecipes = Object.values(catalog.recipes);
  const publicCount = allRecipes.filter((r) => r.visibility !== 'private').length;
  const dishes = showcase(allRecipes, 2).slice(0, 8);
  return (
    <div className="stack" style={{ ['--gap' as string]: '22px' }}>
      <section className="landing-hero fade-in">
        <div className="landing-hero-grid">
          <div style={{ minWidth: 0 }}>
            <span className="badge green" style={{ marginBottom: 16 }}>
              <Icon name="sparkle" size={14} /> Бесплатно, без регистрации
            </span>
            <h1>Что готовить, сколько и что купить</h1>
            <p className="lead">
              {APP_NAME} составит меню на неделю для всей семьи, посчитает порции и КБЖУ и соберёт список покупок с учётом того, что есть дома.
            </p>
            <div className="row wrap hero-actions" style={{ marginTop: 24 }}>
              <Link to="/start" className="btn primary big">
                Составить меню бесплатно
                <Icon name="chevron" size={18} />
              </Link>
              <Link to="/recipes" className="btn ghost big">
                Смотреть рецепты
              </Link>
            </div>
            <div className="landing-stats" aria-label="Особенности сервиса">
              {publicCount > 0 && (
                <span className="landing-stat-pill">
                  <Icon name="book" size={14} /> {num(publicCount)} {plural(publicCount, 'рецепт', 'рецепта', 'рецептов')}
                </span>
              )}
              <span className="landing-stat-pill">
                <Icon name="calendar" size={14} /> Меню на 1–35 дней
              </span>
              <span className="landing-stat-pill">
                <Icon name="shield" size={14} /> Offline-first · без рекламы
              </span>
            </div>
            <p className="muted small" style={{ marginTop: 16 }}>
              Короткая анкета: семья, цель, запреты и вкусы — и меню готово. Данные остаются на этом устройстве{STATIC_BUILD ? '' : ', аккаунт — по желанию'}.{' '}
              <Link to="/account">Восстановить из резервной копии</Link>.
            </p>
          </div>
          <div className="landing-mockup" aria-hidden="true">
            <div className="row between wrap" style={{ ['--gap' as string]: '6px' }}>
              <span className="eyebrow">Кокпит питания · Семья (3)</span>
              <span className="badge green">Live HUD</span>
            </div>
            <div className="hud-ring-row">
              <ConcentricNutritionRing kcalValue={2140} targetKcal={2400} proteinPct={30} fatPct={30} carbsPct={40} />
              <div className="hud-macro-list">
                {[
                  { label: 'Белки', val: '142 г', color: 'var(--macro-p)', pct: 82 },
                  { label: 'Жиры', val: '68 г', color: 'var(--macro-f)', pct: 74 },
                  { label: 'Углеводы', val: '210 г', color: 'var(--macro-c)', pct: 88 },
                ].map((m) => (
                  <div key={m.label} className="hud-macro-item">
                    <div className="hud-macro-label">
                      <span className="muted">{m.label}</span>
                      <strong className="num">{m.val}</strong>
                    </div>
                    <div className="hud-macro-track">
                      <span className="hud-macro-fill" style={{ width: `${m.pct}%`, background: m.color }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="stack" style={{ ['--gap' as string]: '6px' }}>
              {MOCKUP_MEALS.map((m) => (
                <div key={m.slot} className="row" style={{ ['--gap' as string]: '10px', alignItems: 'center' }}>
                  <span className="badge" style={{ minWidth: 74, justifyContent: 'center' }}>
                    {m.slot}
                  </span>
                  <span className="small" style={{ fontWeight: 600 }}>
                    {m.name}
                  </span>
                </div>
              ))}
            </div>
            <div className="hud-timer-row">
              <span className="hud-timer-pill">
                <Icon name="clock" size={13} /> 04:12 Подача
              </span>
              <span className="hud-timer-pill">
                <Icon name="clock" size={13} /> 12:00 Гарнир
              </span>
            </div>
            <div className="muted tiny" style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              Список покупок: 14 позиций по отделам · минус остатки дома
            </div>
          </div>
        </div>
      </section>

      <section className="landing-flow" aria-label="Как это работает">
        {FLOW_STEPS.map((st) => (
          <div key={st.num} className="landing-step">
            <span className="landing-step-num">{st.num}</span>
            <h3>{st.title}</h3>
            <p className="muted small">{st.text}</p>
          </div>
        ))}
      </section>

      {dishes.length > 0 && (
        <section className="stack" style={{ ['--gap' as string]: '12px' }} aria-label="Блюда из каталога">
          <div className="row between">
            <h2>Из каталога</h2>
            <Link to="/recipes" className="btn small ghost">
              Все рецепты <Icon name="chevron" size={16} />
            </Link>
          </div>
          <div className="dish-strip">
            {dishes.map((r) => (
              <Link key={r.id} to={`/recipes/${r.id}`} className="dish-tile">
                <RecipeCover recipe={r} />
                <span>{r.name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
      <section className="grid features-grid" aria-label="Возможности">
        {FEATURES.map((f) => (
          <div key={f.title} className="card feature fade-in">
            <div className="ficon">
              <Icon name={f.icon} />
            </div>
            <h3>{f.title}</h3>
            <p className="muted small">{f.text}</p>
          </div>
        ))}
      </section>
      <section className="card soft landing-manifesto">
        <h2 style={{ marginBottom: 10 }}>Честно о данных</h2>
        <p className="muted">
          Пищевая ценность большинства продуктов — из открытых государственных баз (USDA и шведской Livsmedelsverket), остальное — оценки, они помечены в карточках. Если данных нет, мы пишем «нет данных», а не ноль. {APP_NAME} не
          обещает похудения или экономии и не заменяет врача.
        </p>
      </section>
    </div>
  );
}

function memberToday(report: MemberReport[] | null, memberId: string, date: string) {
  return report?.find((r) => r.member_id === memberId)?.days.find((d) => d.date === date) ?? null;
}

function WaterQuick({ member, canWrite }: { member: Member; canWrite: boolean }) {
  const { gateway, reportError, toast } = useApp();
  const water = useLoad(() => gateway.water(member.id, 1), [gateway, member.id]);
  const total = water.data ? (water.data.totals[water.data.today] ?? 0) : 0;
  const goal = member.water_goal_ml ?? 2000;
  const pct = goal > 0 ? Math.min(100, Math.round((total / goal) * 100)) : 0;
  const remainingMl = Math.max(0, goal - total);
  const add = async (ml: number) => {
    if (!canWrite) return;
    try {
      await gateway.addWater(member.id, ml);
      water.reload();
      toast(`+${ml} мл воды`, {
        tone: 'success',
        undo: async () => {
          const fresh = await gateway.water(member.id, 1);
          const last = fresh.entries.find((e) => e.amount_ml === ml && e.local_date === fresh.today);
          if (last) await gateway.deleteWater(last.id);
          water.reload();
        },
      });
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <div className="card span-2 water-quick">
      <div className="row between">
        <h3>Вода</h3>
        <Link to="/habits" className="small">
          Подробнее
        </Link>
      </div>
      <div className="water-quick-body">
        <div className="ring big" style={{ ['--p' as string]: String(pct) }}>
          <span>{num(total / 1000, 2)} л</span>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px', minWidth: 0 }}>
          <span className="muted small">
            {member.name}: цель {num(goal / 1000, 1)} л{total > 0 ? ` (${pct}%)` : ''}{remainingMl > 0 ? ` · осталось ${num(remainingMl)} мл` : ' · норма выполнена ✓'}
          </span>
          {canWrite && (
            <div className="row wrap">
              <button type="button" className="btn small" onClick={() => void add(150)} aria-label="Добавить 150 мл воды">
                +150 мл
              </button>
              <button type="button" className="btn small primary" onClick={() => void add(250)} aria-label="Добавить 250 мл воды">
                +250 мл
              </button>
              <button type="button" className="btn small" onClick={() => void add(500)} aria-label="Добавить 500 мл воды">
                +500 мл
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HabitsQuick({ member, canWrite }: { member: Member; canWrite: boolean }) {
  const { gateway, reportError } = useApp();
  const habits = useLoad(() => gateway.habits(), [gateway]);
  const today = localDate(member.timezone ?? deviceTimeZone());
  const mine = (habits.data ?? []).filter((h) => h.member_id === member.id);
  const doneToday = mine.filter((h) => h.marks.includes(today)).length;

  const toggleHabit = async (h: HabitView) => {
    if (!canWrite) return;
    const done = h.marks.includes(today);
    const marks = done ? h.marks.filter((d) => d !== today) : [...h.marks, today].sort();
    habits.setData((habits.data ?? []).map((x) => (x.id === h.id ? { ...x, marks } : x)));
    try {
      await gateway.markHabit(h.id, today, !done);
    } catch (e) {
      reportError(e);
    }
    habits.reload();
  };

  return (
    <div className="card span-4 stack" style={{ ['--gap' as string]: '10px' }}>
      <div className="row between wrap" style={{ ['--gap' as string]: '8px' }}>
        <div className="row" style={{ ['--gap' as string]: '8px', alignItems: 'center' }}>
          <h3>Привычки сегодня</h3>
          {mine.length > 0 && (
            <span className={`badge ${doneToday === mine.length ? 'green' : ''}`}>
              {doneToday}/{mine.length}
            </span>
          )}
        </div>
        <Link to="/habits" className="small">
          {mine.length > 4 ? `Все (${mine.length})` : mine.length > 0 ? 'Все 14 дней' : 'Добавить'}
        </Link>
      </div>
      {mine.length === 0 ? (
        <p className="muted small">Пока нет привычек для участника «{member.name}». Добавьте свои или выберите из готовых идей.</p>
      ) : (
        <>
          <div className="grid home-habits-grid">
            {mine.slice(0, 4).map((h) => {
              const done = h.marks.includes(today);
              const streak = habitStreak(h.marks, today);
              return (
                <label key={h.id} className={`home-habit-item${done ? ' is-done' : ''}`}>
                  <input
                    type="checkbox"
                    className="check"
                    checked={done}
                    disabled={!canWrite}
                    onChange={() => void toggleHabit(h)}
                  />
                  <span className="grow small" style={{ fontWeight: 600 }}>
                    {h.name}
                  </span>
                  {streak > 0 && <span className="badge green">{streak} дн.</span>}
                </label>
              );
            })}
          </div>
          {doneToday === mine.length && (
            <p className="muted tiny" style={{ margin: 0 }}>
              Все привычки на сегодня выполнены ✓
            </p>
          )}
          {mine.length > 4 && (
            <p className="muted tiny" style={{ margin: 0 }}>
              Показаны 4 из {mine.length} — остальные на экране «Вода и привычки».
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Dashboard() {
  const { household, canWrite, catalog, gateway } = useApp();
  const navigate = useNavigate();
  const { record, loading } = useCurrentMenu();
  const today = localDate(household?.city?.timezone ?? deviceTimeZone());
  const [report, setReport] = useState<MemberReport[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const pantry = useLoad(() => gateway.listPantry(), [gateway]);
  const shopping = useLoad(() => (record ? gateway.getShopping(record.id) : Promise.resolve(null)), [gateway, record?.id, record?.shopping_revision, record?.revision]);
  useEffect(() => {
    if (record) gateway.getReport(record.id).then(setReport).catch(() => setReport(null));
  }, [record, gateway]);
  if (!household) return <Loading />;
  const members = household.members;
  const first = members[0] as Member;
  const activeMember = members.find((m) => m.id === selectedId) ?? first;
  const menu = record?.menu;
  const cookedSet = new Set(record?.cooked_batches ?? []);
  const inRange = menu ? menu.meals.some((m) => m.date === today) : false;
  const date = inRange ? today : (menu?.start_date ?? today);
  const meals = menu ? menu.meals.filter((m) => m.date === date) : [];
  const batches = new Map(menu?.batches.map((b) => [b.id, b]) ?? []);
  const recipeOf = (batchId: string) => {
    const b = batches.get(batchId);
    return b ? (menu?.snapshot.recipes[b.recipe_id] ?? catalog.recipes[b.recipe_id]) : undefined;
  };
  const heroRecipe = meals.map((m) => recipeOf(m.items[0]?.batch_id ?? '')).find((r) => Boolean(r?.image?.url));
  const day = memberToday(report, activeMember.id, date);
  const dayShare = day ? macroEnergyShare(day.totals.protein.value, day.totals.fat.value, day.totals.carbs.value) : null;
  const kcalPct = day?.energy_target ? Math.min(100, Math.round((day.totals.kcal.value / day.energy_target) * 100)) : null;
  const cookToday = record ? (cookingPlan(record.menu, record.cooked_batches).find((d) => d.date === today)?.tasks.filter((t) => !t.cooked).length ?? 0) : 0;

  const pantryItems = pantry.data ?? [];
  const expiredCount = pantryItems.filter((item) => item.expires && item.expires < today).length;
  const soonDeadline = addDaysIso(today, 3);
  const soonCount = pantryItems.filter((item) => item.expires && item.expires >= today && item.expires <= soonDeadline).length;

  const shopView = shopping.data;
  const shopRemaining = shopView
    ? shopView.lines.filter((l) => l.to_buy > 0 && !l.purchased && !l.at_home).length +
      shopView.manual_lines.filter((m) => !m.purchased && !m.at_home).length
    : null;
  const shopCost = shopView?.totals?.purchase_kop ?? null;

  // «Скоро в меню» shows the whole next day of the menu, one card per meal.
  const nextDate = menu?.meals.find((m) => m.date > date)?.date ?? null;
  const ended = menu ? addDaysIso(menu.start_date, menu.days - 1) < today : false;
  // A family of children only (or «Я» from the questionnaire) is not greeted by a child's name.
  const greetName = members.length === 1 && first.name !== 'Я' && !(first.age !== null && first.age !== undefined && first.age < 18) ? first.name : null;
  return (
    <div className="stack" style={{ ['--gap' as string]: '18px' }}>
      <header className="page-head fade-in">
        <div>
          <div className="eyebrow">{humanDate(date, today)}</div>
          <h1>Привет{greetName ? `, ${greetName}` : ''}!</h1>
        </div>
        <button type="button" className="btn primary" onClick={() => navigate('/menu')}>
          <Icon name="calendar" size={18} /> Открыть меню
        </button>
      </header>
      {members.length > 1 && (
        <div className="chips" role="group" aria-label="Участник семьи">
          {members.map((m) => (
            <Chip key={m.id} on={activeMember.id === m.id} onClick={() => setSelectedId(m.id)}>
              {m.name}
            </Chip>
          ))}
        </div>
      )}
      {ended && menu && (
        <Banner icon="calendar">
          <div className="grow">
            Меню с {dayMonth(menu.start_date)} уже закончилось.{canWrite ? ' Составьте новое — повторы прошлых блюд учтутся.' : ''}
          </div>
          {canWrite && (
            <Link className="btn small" to="/menu?new=1">
              Новое меню
            </Link>
          )}
        </Banner>
      )}
      <div className="bento">
        <div className="card hero hero-featured">
          {heroRecipe?.image?.url && (
            <>
              <img className="hero-backdrop" src={photoUrl(heroRecipe.image.url)} alt="" />
              <div className="hero-backdrop-scrim" aria-hidden="true" />
            </>
          )}
          <div className="hero-cockpit">
            <div className="hero-inner" style={{ minWidth: 0 }}>
              <div>
                <div className="muted small">{menu ? (inRange ? 'Сегодня в меню' : ended ? 'Первый день прошлого меню' : 'Первый день меню') : 'Меню ещё нет'}</div>
                <h2 style={{ marginTop: 6 }}>{menu ? dishCount(meals.reduce((s, m) => s + m.items.length, 0)) : canWrite ? 'Составим за пару секунд' : 'Меню ещё не составлено'}</h2>
              </div>
              {loading ? null : menu ? (
                <div className="stack" style={{ ['--gap' as string]: '10px' }}>
                  {meals.map((meal) => {
                    const forActive = meal.items.filter((i) => i.portions[activeMember.id] !== undefined);
                    const visible = forActive.length > 0 ? forActive : meal.items;
                    const firstItem = visible[0];
                    const r = firstItem ? recipeOf(firstItem.batch_id) : undefined;
                    const cooked = firstItem ? cookedSet.has(firstItem.batch_id) : false;
                    const extraItems = visible.slice(1);
                    return (
                      <div key={meal.slot} className="row hero-meal-row" style={{ alignItems: 'baseline' }}>
                        <span className="badge" style={{ background: 'color-mix(in oklab, var(--hero-ink) 16%, transparent)', color: 'var(--hero-ink)', minWidth: 78, justifyContent: 'center' }}>
                          {SLOT_NAMES[meal.slot]}
                        </span>
                        <div className="grow stack" style={{ ['--gap' as string]: '4px' }}>
                          <div className="row between" style={{ ['--gap' as string]: '8px' }}>
                            <span className="row wrap" style={{ ['--gap' as string]: '6px', minWidth: 0 }}>
                              <Link to={r ? `/recipes/${r.id}` : '/menu'} style={{ color: 'inherit', textDecoration: 'none', fontWeight: 600 }}>
                                {r ? r.name : 'нет подходящего блюда'}
                              </Link>
                              {cooked && (
                                <span className="badge green tiny" style={{ padding: '2px 7px' }}>
                                  <Icon name="check" size={12} /> готово
                                </span>
                              )}
                            </span>
                            {r && (
                              <Link
                                to={`/recipes/${r.id}?cook=1`}
                                className="hero-cook-link"
                                aria-label={`Готовить: ${r.name}`}
                                title="Режим готовки"
                              >
                                <Icon name="play" size={14} />
                              </Link>
                            )}
                          </div>
                          {extraItems.map((it) => {
                            const er = recipeOf(it.batch_id);
                            if (!er) return null;
                            return (
                              <Link key={it.id} to={`/recipes/${er.id}`} className="small" style={{ color: 'inherit', textDecoration: 'none', opacity: 0.9 }}>
                                + {er.name}
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : canWrite ? (
                <Link to="/start" className="btn big" style={{ ['--btn-bg' as string]: 'var(--hero-ink)', ['--btn-ink' as string]: 'var(--hero-btn-ink)', alignSelf: 'flex-start' }}>
                  Составить меню
                </Link>
              ) : null}
            </div>
            {day && (
              <div className="hero-hud nutrition-hud">
                <div className="row between" style={{ ['--gap' as string]: '8px' }}>
                  <span className="eyebrow">Нутриенты</span>
                  <span className="badge" style={{ background: 'rgb(255 255 255 / 10%)', borderColor: 'rgb(255 255 255 / 16%)', color: 'var(--hero-ink)' }}>
                    {activeMember.name}
                  </span>
                </div>
                <div className="hud-ring-row">
                  <ConcentricNutritionRing
                    kcalValue={day.totals.kcal.value}
                    targetKcal={day.energy_target ?? null}
                    proteinPct={dayShare?.proteinPct ?? 30}
                    fatPct={dayShare?.fatPct ?? 30}
                    carbsPct={dayShare?.carbsPct ?? 40}
                  />
                  <div className="hud-macro-list">
                    {[
                      { label: 'Белки', val: `${num(day.totals.protein.value)} г`, color: 'var(--macro-p)', pct: Math.min(100, (dayShare?.proteinPct ?? 30) * 2.2) },
                      { label: 'Жиры', val: `${num(day.totals.fat.value)} г`, color: 'var(--macro-f)', pct: Math.min(100, (dayShare?.fatPct ?? 30) * 2.2) },
                      { label: 'Углеводы', val: `${num(day.totals.carbs.value)} г`, color: 'var(--macro-c)', pct: Math.min(100, (dayShare?.carbsPct ?? 40) * 1.65) },
                    ].map((m) => (
                      <div key={m.label} className="hud-macro-item">
                        <div className="hud-macro-label">
                          <span className="muted">{m.label}</span>
                          <strong className="num">{m.val}</strong>
                        </div>
                        <div className="hud-macro-track">
                          <span className="hud-macro-fill" style={{ width: `${m.pct}%`, background: m.color }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {day.energy_target && (
                  <div className="stack" style={{ ['--gap' as string]: '6px' }}>
                    <div className="muted tiny num">
                      цель {num(day.energy_target)} ккал · {Math.round((day.totals.kcal.value / day.energy_target) * 100)}%
                    </div>
                    {kcalPct !== null && (
                      <div className="hero-progress" aria-hidden="true">
                        <span style={{ width: `${kcalPct}%` }} />
                      </div>
                    )}
                  </div>
                )}
                {dayShare && (
                  <div className="bju-stack" aria-hidden="true">
                    <span className="bju-p" style={{ flex: dayShare.proteinPct || 1 }} />
                    <span className="bju-f" style={{ flex: dayShare.fatPct || 1 }} />
                    <span className="bju-c" style={{ flex: dayShare.carbsPct || 1 }} />
                  </div>
                )}
                <div className="row between wrap" style={{ ['--gap' as string]: '6px' }}>
                  <div className="muted tiny num">
                    Б {num(day.totals.protein.value)} · Ж {num(day.totals.fat.value)} · У {num(day.totals.carbs.value)} г
                  </div>
                  {dayShare && (
                    <div className="muted tiny num">
                      Б/Ж/У {dayShare.proteinPct}/{dayShare.fatPct}/{dayShare.carbsPct}%
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        <WaterQuick member={activeMember} canWrite={canWrite} />
        <Link to="/shopping" className="card card-link bento-shortcut span-2">
          <div className="feature" style={{ padding: 0 }}>
            <div className="ficon">
              <Icon name="cart" />
            </div>
            <h3>Покупки</h3>
            <p className="muted small">
              {shopRemaining === null
                ? 'Список по отделам с учётом остатков дома'
                : shopRemaining === 0
                  ? 'Всё отмечено и куплено'
                  : `Осталось купить: ${shopRemaining}${shopCost !== null ? ` · ≈ ${rub(shopCost)}` : ''}${shopView?.budget.status === 'exceeded' ? ' · бюджет превышен' : ''}`}
            </p>
          </div>
        </Link>
        <Link to="/pantry" className="card card-link bento-shortcut span-2">
          <div className="feature" style={{ padding: 0 }}>
            <div className="ficon">
              <Icon name="box" />
            </div>
            <h3>Дома</h3>
            <p className="muted small">
              {pantryItems.length === 0
                ? 'Что уже есть и когда истекает срок'
                : expiredCount > 0
                  ? `Продуктов: ${pantryItems.length} · просрочено: ${expiredCount}`
                  : soonCount > 0
                    ? `Продуктов: ${pantryItems.length} · скоро истекает: ${soonCount}`
                    : `В запасах: ${pantryItems.length} ${plural(pantryItems.length, 'позиция', 'позиции', 'позиций')}`}
            </p>
          </div>
        </Link>
        <Link to="/cooking" className="card card-link bento-shortcut span-2">
          <div className="feature" style={{ padding: 0 }}>
            <div className="ficon">
              <Icon name="chef" />
            </div>
            <h3>Готовка</h3>
            <p className="muted small">{cookToday > 0 ? `Сегодня приготовить: ${cookToday} ${plural(cookToday, 'блюдо', 'блюда', 'блюд')}` : 'Что и когда готовить по меню'}</p>
          </div>
        </Link>
        <HabitsQuick member={activeMember} canWrite={canWrite} />
      </div>
      {menu && nextDate && (
        <section className="section">
          <div className="section-title">
            <h2>Скоро в меню</h2>
            <Link to="/menu">Вся неделя</Link>
          </div>
          <div className="grid fill-row" style={{ ['--n' as string]: String(menu.meals.filter((m) => m.date === nextDate).length) }}>
            {menu.meals
              .filter((m) => m.date === nextDate)
              .map((meal) => {
                const forActive = meal.items.filter((i) => i.portions[activeMember.id] !== undefined);
                const chosen = forActive[0] ?? meal.items[0];
                const r = chosen ? recipeOf(chosen.batch_id) : undefined;
                if (!r) return null;
                const s = summarize(catalog, r);
                return (
                  <Link key={`${meal.date}-${meal.slot}`} to={`/recipes/${r.id}`} className="card card-link recipe-card">
                    <div className="cover">
                      <RecipeCover recipe={r} />
                    </div>
                    <div className="body">
                      <span className="muted small">
                        {humanDate(meal.date, today)} · {SLOT_NAMES[meal.slot]}
                      </span>
                      <h3>{r.name}</h3>
                      <div className="meta" style={{ marginTop: 4 }}>
                        <span>
                          <Icon name="clock" size={14} />
                          {minutes(s.totalMin)}
                        </span>
                        <span>
                          <Icon name="flame" size={14} />
                          {kcal(s.perServing.kcal.value)}
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
          </div>
        </section>
      )}
    </div>
  );
}

export default function HomePage() {
  const { household } = useApp();
  if (!household) return <Loading />;
  if (household.members.length === 0) return <Landing />;
  return <Dashboard />;
}

function dishCount(n: number): string {
  return n === 0 ? 'Блюд нет' : `${n} ${plural(n, 'блюдо', 'блюда', 'блюд')}`;
}
