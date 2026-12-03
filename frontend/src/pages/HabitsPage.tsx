import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Member } from '../engine';
import { useApp, useLoad } from '../state/app';
import { Icon } from '../ui/icons';
import { Banner, Empty, Loading, PageHead, Segmented } from '../ui/kit';
import { addDaysIso, dayMonth, localDate, timeZoneName, weekdayShort } from '../lib/dates';
import { num } from '../lib/format';

function WaterCard({ member, canWrite }: { member: Member; canWrite: boolean }) {
  const { gateway, reportError, toast } = useApp();
  const water = useLoad(() => gateway.water(member.id, 7), [gateway, member.id]);
  const goal = member.water_goal_ml ?? 2000;
  const safeGoal = goal > 0 ? goal : 2000;
  const today = water.data?.today ?? localDate(member.timezone ?? 'Europe/Moscow');
  const total = water.data?.totals[today] ?? 0;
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
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i - 6));
  const max = Math.max(1, safeGoal, ...days.map((d) => water.data?.totals[d] ?? 0));
  return (
    <section className="card stack">
      <div className="row" style={{ ['--gap' as string]: '18px' }}>
        <div className="ring" style={{ ['--p' as string]: String(Math.min(100, Math.round((total / safeGoal) * 100))) }}>
          <span>{num(total / 1000, 2)} л</span>
        </div>
        <div className="grow">
          <h2 className="h3">Вода сегодня</h2>
          <p className="muted small">
            Цель {num(safeGoal / 1000, 1)} л · день по времени: {timeZoneName(member.timezone ?? 'Europe/Moscow')}
          </p>
        </div>
      </div>
      {water.error && (
        <Banner tone="error" icon="warn">
          {water.error}
        </Banner>
      )}
      {canWrite && (
        <div className="row wrap">
          {[150, 250, 330, 500].map((ml) => (
            <button key={ml} className={`btn ${ml === 250 ? 'primary' : ''}`} onClick={() => void add(ml)}>
              <Icon name="drop" size={18} /> +{ml} мл
            </button>
          ))}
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
    </section>
  );
}

const HABIT_IDEAS = ['Овощи к обеду', 'Прогулка 30 минут', 'Без сладкого после ужина'];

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
  const today = localDate(member.timezone ?? 'Europe/Moscow');
  const days = Array.from({ length: 14 }, (_, i) => addDaysIso(today, i - 13));
  const mine = (habits.data ?? []).filter((h) => h.member_id === member.id);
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
        <h2 className="h3">Привычки</h2>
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
          return (
            <div key={h.id} className="stack" style={{ ['--gap' as string]: '6px' }}>
              <div className="row">
                <input
                  type="checkbox"
                  className="check"
                  checked={done}
                  disabled={!canWrite}
                  aria-label={`Сегодня: ${h.name}`}
                  onChange={async () => {
                    if (!canWrite) return;
                    // The tick shows at once; the saved state replaces it, a failure rolls it back.
                    const marks = done ? h.marks.filter((d) => d !== today) : [...h.marks, today];
                    habits.setData((habits.data ?? []).map((x) => (x.id === h.id ? { ...x, marks } : x)));
                    try {
                      await gateway.markHabit(h.id, today, !done);
                    } catch (e) {
                      reportError(e);
                    }
                    habits.reload();
                  }}
                />
                <strong className="grow">{h.name}</strong>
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
              <div className="row" style={{ ['--gap' as string]: '4px' }} role="img" aria-label={`За две недели отмечено ${days.filter((d) => h.marks.includes(d)).length} из 14 дней`}>
                {days.map((d) => (
                  <span key={d} title={dayMonth(d)} style={{ width: 14, height: 14, borderRadius: 4, background: h.marks.includes(d) ? 'var(--primary)' : 'var(--surface-3)' }} />
                ))}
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
        <p className="muted tiny">Напоминания не включены по умолчанию и не обязательны для работы.</p>
      </section>
    </div>
  );
}
