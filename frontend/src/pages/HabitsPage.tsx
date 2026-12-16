import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Member } from '../engine';
import type { HabitView } from '../data/types';
import { useApp, useLoad } from '../state/app';
import { Icon } from '../ui/icons';
import { Banner, Empty, Loading, NumberInput, PageHead, Segmented } from '../ui/kit';
import { addDaysIso, dayMonth, localDate, timeZoneName, weekdayShort } from '../lib/dates';
import { num, plural } from '../lib/format';
import { formatWaterTime, habitStreak, MAX_WATER_ML, parseWaterMl } from '../lib/habits';

const WATER_GOAL_PRESETS = [1500, 2000, 2500, 3000] as const;

function WaterCard({ member, canWrite }: { member: Member; canWrite: boolean }) {
  const { gateway, reportError, toast, refreshHousehold } = useApp();
  const water = useLoad(() => gateway.water(member.id, 7), [gateway, member.id]);
  const [customMl, setCustomMl] = useState<number | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [savingGoal, setSavingGoal] = useState(false);
  const tz = member.timezone ?? 'Europe/Moscow';
  const goal = member.water_goal_ml ?? 2000;
  const safeGoal = goal > 0 ? goal : 2000;
  const today = water.data?.today ?? localDate(tz);
  const total = water.data?.totals[today] ?? 0;
  const todayEntries = (water.data?.entries ?? []).filter((e) => e.local_date === today);

  const updateWaterGoal = async (ml: number) => {
    if (!canWrite || savingGoal) return;
    setSavingGoal(true);
    try {
      await gateway.updateMember(member.id, { water_goal_ml: ml });
      await refreshHousehold();
      setEditingGoal(false);
      toast(`Цель по воде: ${num(ml / 1000, 1)} л`, { tone: 'success' });
    } catch (e) {
      reportError(e);
    } finally {
      setSavingGoal(false);
    }
  };

  const add = async (ml: number) => {
    if (!canWrite) return;
    try {
      await gateway.addWater(member.id, ml);
      water.reload();
      toast(`+${ml} мл`, {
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

  const validCustomMl = parseWaterMl(customMl);
  const showCustomHint = customMl !== null && !Number.isNaN(customMl) && validCustomMl === null;
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6));
  const max = Math.max(1, safeGoal, ...days.map((d) => water.data?.totals[d] ?? 0));
  const remaining = Math.max(0, safeGoal - total);
  const weekTotal = days.reduce((s, d) => s + (water.data?.totals[d] ?? 0), 0);
  const daysAtGoal = days.filter((d) => (water.data?.totals[d] ?? 0) >= safeGoal).length;

  return (
    <section className="card stack">
      <div className="row" style={{ ['--gap' as string]: '18px' }}>
        <div className="ring" style={{ ['--p' as string]: String(Math.min(100, Math.round((total / safeGoal) * 100))) }}>
          <span>{num(total / 1000, 2)} л</span>
        </div>
        <div className="grow">
          <div className="row between wrap" style={{ ['--gap' as string]: '6px' }}>
            <h2 className="h3">Вода сегодня</h2>
            {canWrite && (
              <button type="button" className="btn ghost small" aria-expanded={editingGoal} onClick={() => setEditingGoal((v) => !v)}>
                Изменить цель
              </button>
            )}
          </div>
          <p className="muted small">
            Цель {num(safeGoal / 1000, 1)} л · {remaining === 0 ? 'норма выполнена ✓' : `осталось ${num(remaining)} мл`} · за 7 дн.: {num(weekTotal / 1000, 1)} л ({daysAtGoal}/7 дн.) · время: {timeZoneName(tz)}
          </p>
        </div>
      </div>
      {editingGoal && canWrite && (
        <div className="chips" role="group" aria-label="Цель по воде в день">
          {WATER_GOAL_PRESETS.map((ml) => (
            <button
              type="button"
              key={ml}
              className="chip small"
              disabled={savingGoal}
              aria-pressed={safeGoal === ml}
              onClick={() => void updateWaterGoal(ml)}
            >
              {num(ml / 1000, 1)} л
            </button>
          ))}
        </div>
      )}
      {water.error && (
        <Banner tone="error" icon="warn">
          {water.error}
        </Banner>
      )}
      {canWrite && (
        <div className="stack" style={{ ['--gap' as string]: '10px' }}>
          <div className="row wrap">
            {[150, 250, 330, 500].map((ml) => (
              <button key={ml} className={`btn ${ml === 250 ? 'primary' : ''}`} onClick={() => void add(ml)}>
                <Icon name="drop" size={18} /> +{ml} мл
              </button>
            ))}
          </div>
          <form
            className="row wrap"
            onSubmit={async (e) => {
              e.preventDefault();
              if (validCustomMl === null) return;
              const ml = validCustomMl;
              setCustomMl(null);
              await add(ml);
            }}
          >
            <NumberInput
              value={customMl}
              onChange={setCustomMl}
              min={1}
              max={MAX_WATER_ML}
              placeholder="Свой объём, мл"
              aria-label="Свой объём воды в миллилитрах"
              style={{ flex: '1 1 160px' }}
            />
            <button className="btn" type="submit" disabled={validCustomMl === null}>
              Добавить
            </button>
          </form>
          {showCustomHint && <p className="tiny muted">Укажите целое число от 1 до {num(MAX_WATER_ML)} мл.</p>}
        </div>
      )}
      <div
        className="row"
        style={{ alignItems: 'flex-end', height: 90, ['--gap' as string]: '8px' }}
        role="img"
        aria-label={`Вода за неделю: ${days.map((d) => `${weekdayShort(d)} ${num(water.data?.totals[d] ?? 0)} мл`).join(', ')}`}
      >
        {days.map((d) => {
          const v = water.data?.totals[d] ?? 0;
          return (
            <div key={d} className="grow" style={{ display: 'grid', justifyItems: 'center', gap: 4 }}>
              <div title={`${num(v)} мл`} style={{ width: '100%', maxWidth: 34, height: Math.max(4, (v / max) * 64), borderRadius: 8, background: v >= safeGoal ? 'var(--primary)' : 'var(--surface-3)' }} />
              <span className="tiny muted">{weekdayShort(d)}</span>
            </div>
          );
        })}
      </div>
      {todayEntries.length > 0 && (
        <details className="water-log">
          <summary className="small muted">Записи за сегодня ({todayEntries.length})</summary>
          <ul className="water-entries">
            {todayEntries.map((entry) => {
              const time = formatWaterTime(entry.created_at, tz);
              return (
                <li key={entry.id} className="row water-entry">
                  <span className="grow small">
                    <strong>+{num(entry.amount_ml)} мл</strong>
                    {time && <span className="muted"> · {time}</span>}
                  </span>
                  {canWrite && (
                    <button
                      type="button"
                      className="icon-btn small"
                      aria-label={`Удалить ${num(entry.amount_ml)} мл${time ? ` (${time})` : ''}`}
                      onClick={async () => {
                        try {
                          await gateway.deleteWater(entry.id);
                          water.reload();
                          toast(`Удалено: ${num(entry.amount_ml)} мл`, {
                            undo: async () => {
                              await gateway.addWater(member.id, entry.amount_ml);
                              water.reload();
                            },
                          });
                        } catch (e) {
                          reportError(e);
                        }
                      }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

const HABIT_IDEAS = ['Овощи к обеду', 'Прогулка 30 минут', 'Без сладкого после ужина', 'Завтрак без спешки', 'Зелень каждый день'];

export default function HabitsPage() {
  const { household, canWrite, gateway, reportError, toast } = useApp();
  const members = household?.members ?? [];
  const [who, setWho] = useState<string | null>(null);
  const habits = useLoad(() => gateway.habits(), [gateway]);
  const [name, setName] = useState('');
  if (!household) return <Loading />;
  if (members.length === 0)
    return (
      <>
        <PageHead eyebrow="Каждый день" title="Вода и привычки" />
        <Empty icon="users" title="Сначала семья" action={canWrite ? <Link className="btn primary" to="/start">Начать</Link> : undefined}>
          Вода и привычки ведутся для каждого участника отдельно — укажите, кто в семье.
        </Empty>
      </>
    );
  const member = members.find((m) => m.id === who) ?? (members[0] as Member);
  const addHabit = async (habitName: string) => {
    const clean = habitName.trim();
    if (!clean || !canWrite) return;
    try {
      await gateway.addHabit(member.id, clean);
      setName('');
      habits.reload();
    } catch (err) {
      reportError(err);
    }
  };
  const toggleHabitDay = async (h: HabitView, day: string, nextDone: boolean) => {
    if (!canWrite) return;
    // Optimistically update marks; the saved state replaces it and failure rolls back on reload.
    const marks = nextDone ? (h.marks.includes(day) ? h.marks : [...h.marks, day].sort()) : h.marks.filter((d) => d !== day);
    habits.setData((habits.data ?? []).map((x) => (x.id === h.id ? { ...x, marks } : x)));
    try {
      await gateway.markHabit(h.id, day, nextDone);
    } catch (e) {
      reportError(e);
    }
    habits.reload();
  };
  const today = localDate(member.timezone ?? 'Europe/Moscow');
  const days = Array.from({ length: 14 }, (_, i) => addDaysIso(today, i - 13));
  const mine = (habits.data ?? []).filter((h) => h.member_id === member.id);
  const doneTodayCount = mine.filter((h) => h.marks.includes(today)).length;
  const totalRecentMarks = mine.reduce((sum, h) => sum + days.filter((d) => h.marks.includes(d)).length, 0);
  const remainingIdeas = HABIT_IDEAS.filter((idea) => !mine.some((h) => h.name.trim().toLowerCase() === idea.toLowerCase()));
  return (
    <div className="stack medium" style={{ ['--gap' as string]: '16px' }}>
      <PageHead eyebrow="Каждый день" title="Вода и привычки" />
      {!canWrite && (
        <Banner icon="info">
          Доступ «только просмотр»: добавлять воду и отмечать привычки могут редактор и владелец семьи.
        </Banner>
      )}
      {members.length > 1 && <Segmented label="Участник" value={member.id} onChange={setWho} options={members.map((m) => ({ value: m.id, label: m.name }))} />}
      <WaterCard key={member.id} member={member} canWrite={canWrite} />
      <section className="card stack">
        <div className="row between wrap">
          <h2 className="h3">Привычки</h2>
          {mine.length > 0 && (
            <div className="row wrap" style={{ ['--gap' as string]: '6px' }}>
              <span className={`badge ${doneTodayCount === mine.length ? 'green' : ''}`}>Сегодня: {doneTodayCount}/{mine.length}</span>
              <span className="badge">Отметок за 14 дн.: {totalRecentMarks}</span>
            </div>
          )}
        </div>
        {mine.length > 0 && doneTodayCount === mine.length && (
          <Banner tone="ok" icon="check">
            Все привычки на сегодня выполнены — отличная серия!
          </Banner>
        )}
        {habits.error && (
          <Banner tone="error" icon="warn">
            {habits.error}
          </Banner>
        )}
        {!habits.loading && !habits.error && mine.length === 0 && (
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <p className="muted small">{canWrite ? 'Пока привычек нет. Добавьте свою или начните с готовой:' : 'Привычек пока нет.'}</p>
            {canWrite && (
              <div className="chips">
                {HABIT_IDEAS.map((idea) => (
                  <button key={idea} className="chip" onClick={() => void addHabit(idea)}>
                    <Icon name="plus" size={14} /> {idea}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {mine.map((h) => {
          const done = h.marks.includes(today);
          const streak = habitStreak(h.marks, today);
          const recentCount = days.filter((d) => h.marks.includes(d)).length;
          return (
            <div key={h.id} className="stack" style={{ ['--gap' as string]: '8px' }}>
              <div className="row wrap">
                <input
                  type="checkbox"
                  className="check"
                  checked={done}
                  disabled={!canWrite}
                  aria-label={`Сегодня: ${h.name}`}
                  onChange={() => void toggleHabitDay(h, today, !done)}
                />
                <strong className="grow">{h.name}</strong>
                {streak > 0 && (
                  <span className="badge green">
                    Подряд: {streak} {plural(streak, 'день', 'дня', 'дней')}
                  </span>
                )}
                <span className="badge">{recentCount}/14</span>
                {canWrite && (
                  <button
                    className="icon-btn small"
                    aria-label={`Удалить привычку ${h.name}`}
                    onClick={async () => {
                      try {
                        await gateway.deleteHabit(h.id);
                      } catch (e) {
                        reportError(e);
                        return;
                      }
                      habits.reload();
                      toast(`Привычка «${h.name}» удалена`, {
                        undo: async () => {
                          // Brought back with its recent marks (the last 30 days that the list shows).
                          const again = await gateway.addHabit(h.member_id, h.name);
                          for (const d of h.marks) await gateway.markHabit(again.id, d, true);
                          habits.reload();
                        },
                      });
                    }}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </div>
              <div className="habit-days" role="group" aria-label={`${h.name} за 14 дней: отмечено ${recentCount} из 14`}>
                {days.map((d) => {
                  const marked = h.marks.includes(d);
                  const dayNum = Number(d.slice(8, 10));
                  const isToday = d === today;
                  return (
                    <button
                      key={d}
                      type="button"
                      className={`habit-day${marked ? ' is-done' : ''}${isToday ? ' is-today' : ''}`}
                      disabled={!canWrite}
                      aria-pressed={marked}
                      aria-label={`${h.name}: ${dayMonth(d)}${isToday ? ' (сегодня)' : ''}`}
                      title={`${dayMonth(d)}${isToday ? ' · сегодня' : ''}`}
                      onClick={() => void toggleHabitDay(h, d, !marked)}
                    >
                      {dayNum}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {canWrite && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void addHabit(name);
            }}
          >
            <input className="input grow" placeholder="Новая привычка" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Новая привычка" />
            <button className="btn primary" type="submit" disabled={!name.trim()} aria-label="Добавить привычку">
              <Icon name="plus" size={18} />
            </button>
          </form>
        )}
        {canWrite && mine.length > 0 && remainingIdeas.length > 0 && (
          <details className="habit-ideas">
            <summary className="small muted" style={{ cursor: 'pointer', width: 'fit-content' }}>
              Идеи привычек
            </summary>
            <div className="chips" style={{ marginTop: 8 }}>
              {remainingIdeas.map((idea) => (
                <button type="button" key={idea} className="chip small" onClick={() => void addHabit(idea)}>
                  <Icon name="plus" size={14} /> {idea}
                </button>
              ))}
            </div>
          </details>
        )}
        <p className="muted tiny">Напоминания не включены по умолчанию и не обязательны для работы.</p>
      </section>
    </div>
  );
}
