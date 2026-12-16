import { useEffect, useRef, useState } from 'react';
import { useApp } from '../state/app';
import { downloadJson, exportGuestData, importGuestData, migrateExport } from '../data/backup';
import type { GuestExport } from '../data/backup';
import { ApiError } from '../data/api';
import { NATIVE_BUILD } from '../lib/config';
import { deviceTimeZone, localDate } from '../lib/dates';
import { plural } from '../lib/format';
import { usePwaInstall } from '../lib/pwa';
import { Icon } from './icons';
import { Banner, Sheet } from './kit';

const LAST_BACKUP_KEY = 'foodo:last-backup-at';

function readLastBackup(): string | null {
  try {
    return localStorage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

function writeLastBackup(iso: string): void {
  try {
    localStorage.setItem(LAST_BACKUP_KEY, iso);
  } catch {
    // ignore storage quota/privacy mode failures
  }
}

interface DeviceDataStats {
  members: number;
  menus: number;
  pantry: number;
  recipes: number;
  favorites: number;
  prices: number;
  water: number;
  habits: number;
}

/** Optional install card shown on web builds when the browser signals PWA install readiness. */
export function PwaInstallCard() {
  const { canInstall, install, dismiss } = usePwaInstall();
  const { toast } = useApp();
  if (!canInstall) return null;
  return (
    <section className="card row between wrap install-card" style={{ ['--gap' as string]: '12px' }}>
      <div className="row" style={{ ['--gap' as string]: '12px', minWidth: 0 }}>
        <span className="settings-icon" aria-hidden="true">
          <Icon name="download" size={20} />
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <strong>Установить Foodo как приложение</strong>
          <div className="muted small">Откроется в отдельном окне и быстрее запустится с экрана устройства.</div>
        </div>
      </div>
      <div className="row" style={{ ['--gap' as string]: '8px' }}>
        <button
          type="button"
          className="btn primary small"
          onClick={async () => {
            const accepted = await install();
            if (accepted) toast('Foodo установлен на устройство', { tone: 'success' });
          }}
        >
          Установить
        </button>
        <button type="button" className="btn ghost small" onClick={dismiss} aria-label="Скрыть предложение установки">
          Скрыть
        </button>
      </div>
    </section>
  );
}

/** Backup and restore of the guest's local data: shown in the profile and on the «Данные» page. */
export function GuestDataCard() {
  const { catalog, dataVersion, reportError, toast, refreshHousehold, bump, setCurrentMenuId } = useApp();
  const [restoring, setRestoring] = useState<GuestExport | null>(null);
  const [stats, setStats] = useState<DeviceDataStats | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => readLastBackup());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    exportGuestData()
      .then((d) => {
        if (cancelled) return;
        setStats({
          members: d.members.length,
          menus: d.menus.length,
          pantry: d.pantry.length,
          recipes: d.custom_recipes.length,
          favorites: d.favorites.length,
          prices: d.prices.length,
          water: d.water.length,
          habits: d.habits.length,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  const restore = async (mode: 'replace' | 'merge') => {
    if (!restoring) return;
    try {
      const r = await importGuestData(restoring, mode, catalog);
      setRestoring(null);
      if (mode === 'replace') setCurrentMenuId(null);
      await refreshHousehold();
      bump();
      toast(`Восстановлено: ${r.members} ${plural(r.members, 'участник', 'участника', 'участников')}, ${r.menus} меню`, { tone: 'success' });
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <section className="card stack">
      <h2>Мои данные на этом устройстве</h2>
      <Banner icon="info">
        {NATIVE_BUILD
          ? 'Данные хранятся только на этом телефоне и не синхронизируются. Удаление приложения удалит их — сохраняйте резервную копию.'
          : 'Без аккаунта данные хранятся только в этом браузере и не синхронизируются. Очистка данных браузера удалит их — сохраняйте резервную копию.'}
      </Banner>
      {stats && (
        <div className="backup-stats" aria-label="Сохранено локально">
          <span className="badge">Участников: {stats.members}</span>
          <span className="badge">Меню: {stats.menus}</span>
          <span className="badge">Остатки: {stats.pantry}</span>
          {stats.recipes > 0 && <span className="badge">Свои рецепты: {stats.recipes}</span>}
          {stats.favorites > 0 && <span className="badge">Избранное: {stats.favorites}</span>}
          {stats.prices > 0 && <span className="badge">Цены: {stats.prices}</span>}
          {stats.water > 0 && <span className="badge">Вода: {stats.water}</span>}
          {stats.habits > 0 && <span className="badge">Привычки: {stats.habits}</span>}
          <span className={`badge ${lastBackupAt ? 'green' : stats.menus > 0 || stats.pantry > 0 ? 'orange' : ''}`}>
            {lastBackupAt ? `Копия: ${new Date(lastBackupAt).toLocaleDateString('ru-RU')}` : 'Копия ещё не сохранялась'}
          </span>
        </div>
      )}
      <div className="row wrap">
        <button
          className="btn"
          onClick={async () => {
            try {
              await downloadJson(`foodo-backup-${localDate(deviceTimeZone())}.json`, await exportGuestData());
              const now = new Date().toISOString();
              writeLastBackup(now);
              setLastBackupAt(now);
              toast('Резервная копия сохранена', { tone: 'success' });
            } catch (e) {
              reportError(e);
            }
          }}
        >
          <Icon name="download" size={18} /> Резервная копия (JSON)
        </button>
        <button className="btn ghost" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={18} /> Восстановить из файла
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              let parsed: unknown;
              try {
                parsed = JSON.parse(await file.text());
              } catch {
                throw new ApiError('invalid_import', 'Файл не читается как резервная копия Foodo (JSON).', 400);
              }
              setRestoring(migrateExport(parsed));
            } catch (err) {
              reportError(err);
            }
          }}
        />
      </div>
      {restoring && (
        <Sheet
          open
          onClose={() => setRestoring(null)}
          title="Восстановить из файла"
          footer={
            <>
              <button className="btn primary" onClick={() => void restore('replace')}>
                Заменить
              </button>
              <button className="btn" onClick={() => void restore('merge')}>
                Добавить к текущим
              </button>
              <button className="btn ghost" onClick={() => setRestoring(null)}>
                Отмена
              </button>
            </>
          }
        >
          <div className="stack">
            <p>
              В файле от {new Date(restoring.exported_at).toLocaleDateString('ru-RU')}: {restoring.members.length} {plural(restoring.members.length, 'участник', 'участника', 'участников')}, {restoring.menus.length} меню, {restoring.pantry.length} {plural(restoring.pantry.length, 'продукт', 'продукта', 'продуктов')} в остатках.
            </p>
            <p className="small">
              <strong>Заменить</strong> — данные в этом {NATIVE_BUILD ? 'приложении' : 'браузере'} будут заменены содержимым файла, включая город, магазин и бюджет.
            </p>
            <p className="small">
              <strong>Добавить к текущим</strong> — ничего не перезаписывается: добавятся только записи, которых здесь ещё нет; настройки семьи останутся текущими.
            </p>
          </div>
        </Sheet>
      )}
    </section>
  );
}
