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

function SegmentedNutritionRing({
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
  const r = 56;
  const circ = 2 * Math.PI * r;
  const gap = 14;
  const raw = [
    { key: 'p', color: 'var(--macro-p)', weight: Math.max(8, proteinPct) },
    { key: 'f', color: 'var(--macro-f)', weight: Math.max(8, fatPct) },
    { key: 'c', color: 'var(--macro-c)', weight: Math.max(8, carbsPct) },
  ];
  const totalWeight = raw.reduce((sum, s) => sum + s.weight, 0);
  const usable = Math.max(0, circ - gap * raw.length);
  const segments = raw.reduce<{ key: string; color: string; len: number; offset: number }[]>((acc, seg) => {
    const len = (seg.weight / totalWeight) * usable;
    const prevEnd = acc.length > 0 ? acc[acc.length - 1]!.offset + acc[acc.length - 1]!.len + gap : 0;
    acc.push({ key: seg.key, color: seg.color, len, offset: prevEnd });
    return acc;
  }, []);

  return (
    <div className="hud-ring-wrap">
      <svg className="hud-ring-svg" viewBox="0 0 144 144" aria-hidden="true">
        <circle cx="72" cy="72" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="10" />
        {segments.map((seg) => (
          <circle
            key={seg.key}
            cx="72"
            cy="72"
            r={r}
            fill="none"
            stroke={seg.color}
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${seg.len} ${circ}`}
            strokeDashoffset={-seg.offset}
          />
        ))}
      </svg>
      <div className="hud-ring-center">
        <div className="hero-kcal num">{num(Math.round(kcalValue))}</div>
        <div className="hud-kcal-unit">ккал</div>
        {targetKcal !== null && (
          <div className="hud-kcal-goal num">/ {num(targetKcal)} ккал</div>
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
                <span className="landing-stat-pill num">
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
              <SegmentedNutritionRing kcalValue={2140} targetKcal={2400} proteinPct={30} fatPct={30} carbsPct={40} />
              <div className="hud-macro-list">
                {[
                  { label: 'Белки', val: '142 г', pctLabel: '30%', color: 'var(--macro-p)', pct: 82 },
                  { label: 'Жиры', val: '68 г', pctLabel: '30%', color: 'var(--macro-f)', pct: 74 },
                  { label: 'Углеводы', val: '210 г', pctLabel: '40%', color: 'var(--macro-c)', pct: 88 },
                ].map((m) => (
                  <div key={m.label} className="hud-macro-item">
                    <div className="hud-macro-label">
                      <span className="muted">{m.label}</span>
                      <span className="hud-macro-nums">
                        <strong>{m.val}</strong>
                        <span className="muted tiny">{m.pctLabel}</span>
                      </span>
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
          <span className="num">{num(total / 1000, 2)} л</span>
        </div>
        <div className="stack" style={{ ['--gap' as string]: '8px', minWidth: 0 }}>
          <span className="muted small num">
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
            <span className={`badge num ${doneToday === mine.length ? 'green' : ''}`}>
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
                  {streak > 0 && <span className="badge green num">{streak} дн.</span>}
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
  const visibleMeals = meals.map((meal) => {
    const forActive = meal.items.filter((i) => i.portions[activeMember.id] !== undefined);
    const visible = forActive.length > 0 ? forActive : meal.items;
    const firstItem = visible[0];
    const r = firstItem ? recipeOf(firstItem.batch_id) : undefined;
    const cooked = firstItem ? cookedSet.has(firstItem.batch_id) : false;
    return { meal, firstItem, recipe: r, cooked, extraItems: visible.slice(1) };
  });
  const spotlightEntry =
    visibleMeals.find((x) => x.recipe && !x.cooked) ??
    visibleMeals.find((x) => Boolean(x.recipe?.image?.url)) ??
    visibleMeals.find((x) => Boolean(x.recipe));
  const spotlightRecipe = spotlightEntry?.recipe;
  const spotlightSummary = spotlightRecipe ? summarize(catalog, spotlightRecipe) : null;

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

      <section className="hero cockpit-grid">
        <div className="cockpit-main">
          <div className="hero-spotlight">
            {spotlightRecipe && (
              <div className="hero-spotlight-media">
                {spotlightRecipe.image?.url ? (
                  <img className="hero-backdrop" src={photoUrl(spotlightRecipe.image.url)} alt="" />
                ) : (
                  <RecipeCover recipe={spotlightRecipe} />
                )}
              </div>
            )}
            <div className="hero-backdrop-scrim" aria-hidden="true" />
            <div className="hero-spotlight-body">
              <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                <div className="hero-spotlight-eyebrow">
                  {menu
                    ? spotlightEntry
                      ? `${inRange ? 'Сегодня' : ended ? 'Прошлое меню' : 'Первый день'} · ${SLOT_NAMES[spotlightEntry.meal.slot]}`
                      : 'Сегодня в меню'
                    : 'Меню ещё нет'}
                </div>
                <h2>
                  {menu
                    ? spotlightRecipe
                      ? spotlightRecipe.name
                      : dishCount(meals.reduce((s, m) => s + m.items.length, 0))
                    : canWrite
                      ? 'Составим меню за пару секунд'
                      : 'Меню ещё не составлено'}
                </h2>
                {spotlightSummary && (
                  <div className="hero-spotlight-meta">
                    <span className="hero-meta-pill">
                      <Icon name="clock" size={13} /> {minutes(spotlightSummary.totalMin)}
                    </span>
                    <span className="hero-meta-pill">
                      <Icon name="flame" size={13} /> {kcal(spotlightSummary.perServing.kcal.value)}
                    </span>
                    <span className="hero-meta-pill">
                      Б {num(spotlightSummary.perServing.protein.value)} · Ж {num(spotlightSummary.perServing.fat.value)} · У {num(spotlightSummary.perServing.carbs.value)} г
                    </span>
                  </div>
                )}
              </div>
              {spotlightRecipe ? (
                <Link to={`/recipes/${spotlightRecipe.id}?cook=1`} className="btn primary">
                  <Icon name="play" size={16} /> Готовить
                </Link>
              ) : canWrite && !menu ? (
                <Link to="/start" className="btn primary big">
                  Составить меню
                </Link>
              ) : null}
            </div>
          </div>

          {!loading && menu && visibleMeals.length > 0 && (
            <div className="card today-timeline-card stack" style={{ ['--gap' as string]: '12px' }}>
              <div className="row between" style={{ ['--gap' as string]: '8px' }}>
                <h3 style={{ fontSize: '0.96875rem' }}>Рацион на день · {dishCount(meals.reduce((s, m) => s + m.items.length, 0))}</h3>
                <Link to="/menu" className="small">
                  Весь план
                </Link>
              </div>
              <div className="today-timeline">
                {visibleMeals.map(({ meal, recipe: r, cooked, extraItems }) => {
                  const summary = r ? summarize(catalog, r) : null;
                  return (
                    <div key={meal.slot} className="hero-meal-row">
                      <div className="hero-meal-thumb">
                        <span className="hero-meal-slot">{SLOT_NAMES[meal.slot]}</span>
                        {r ? <RecipeCover recipe={r} /> : null}
                      </div>
                      <Link to={r ? `/recipes/${r.id}` : '/menu'} className="hero-meal-title">
                        {r ? r.name : 'нет подходящего блюда'}
                      </Link>
                      {extraItems.length > 0 && (
                        <div className="tiny muted">
                          + {extraItems.map((it) => recipeOf(it.batch_id)?.name).filter(Boolean).join(', ')}
                        </div>
                      )}
                      <div className="hero-meal-foot">
                        {cooked ? (
                          <span className="badge green tiny" style={{ padding: '2px 7px' }}>
                            <Icon name="check" size={12} /> готово
                          </span>
                        ) : summary ? (
                          <span className="tiny muted num">{kcal(summary.perServing.kcal.value)}</span>
                        ) : (
                          <span />
                        )}
                        {r && (
                          <Link
                            to={`/recipes/${r.id}?cook=1`}
                            className="hero-cook-link"
                            aria-label={`Готовить: ${r.name}`}
                            title="Режим готовки"
                          >
                            <Icon name="play" size={13} />
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="cockpit-side">
          {day && (
            <div className="card hero-hud nutrition-hud">
              <div className="row between" style={{ ['--gap' as string]: '8px' }}>
                <span className="eyebrow" style={{ color: 'var(--primary)', fontWeight: 750, fontSize: '0.75rem', letterSpacing: '0.09em', textTransform: 'uppercase' }}>
                  Нутриенты
                </span>
                <span className="badge">{activeMember.name}</span>
              </div>
              <div className="hud-ring-row">
                <SegmentedNutritionRing
                  kcalValue={day.totals.kcal.value}
                  targetKcal={day.energy_target ?? null}
                  proteinPct={dayShare?.proteinPct ?? 30}
                  fatPct={dayShare?.fatPct ?? 30}
                  carbsPct={dayShare?.carbsPct ?? 40}
                />
                <div className="hud-macro-list">
                  {[
                    {
                      label: 'Белки',
                      val: `${num(day.totals.protein.value)} г`,
                      pctText: dayShare ? `${dayShare.proteinPct}%` : null,
                      color: 'var(--macro-p)',
                      pct: Math.min(100, (dayShare?.proteinPct ?? 30) * 2.2),
                    },
                    {
                      label: 'Жиры',
                      val: `${num(day.totals.fat.value)} г`,
                      pctText: dayShare ? `${dayShare.fatPct}%` : null,
                      color: 'var(--macro-f)',
                      pct: Math.min(100, (dayShare?.fatPct ?? 30) * 2.2),
                    },
                    {
                      label: 'Углеводы',
                      val: `${num(day.totals.carbs.value)} г`,
                      pctText: dayShare ? `${dayShare.carbsPct}%` : null,
                      color: 'var(--macro-c)',
                      pct: Math.min(100, (dayShare?.carbsPct ?? 40) * 1.65),
                    },
                  ].map((m) => (
                    <div key={m.label} className="hud-macro-item">
                      <div className="hud-macro-label">
                        <span className="muted">{m.label}</span>
                        <span className="hud-macro-nums">
                          <strong>{m.val}</strong>
                          {m.pctText && <span className="muted tiny">{m.pctText}</span>}
                        </span>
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
                  <div className="row between muted tiny num">
                    <span>Суточная цель</span>
                    <span>
                      {num(day.energy_target)} ккал · {Math.round((day.totals.kcal.value / day.energy_target) * 100)}%
                    </span>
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
      </section>

      <div className="bento">
        <WaterQuick member={activeMember} canWrite={canWrite} />
        <Link to="/shopping" className="card card-link bento-shortcut span-2">
          <div className="feature" style={{ padding: 0 }}>
            <div className="ficon">
              <Icon name="cart" />
            </div>
            <h3>Покупки</h3>
            <p className="muted small num">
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
            <p className="muted small num">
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
            <p className="muted small num">{cookToday > 0 ? `Сегодня приготовить: ${cookToday} ${plural(cookToday, 'блюдо', 'блюда', 'блюд')}` : 'Что и когда готовить по меню'}</p>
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
