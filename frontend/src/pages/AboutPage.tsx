import type { ReactNode } from 'react';
import { seedArticles } from '../data/seed';
import { APP_NAME, APP_VERSION, AUTHOR_NAME, AUTHOR_URL, CONTACT_EMAIL, NATIVE_BUILD, OPERATOR, SOURCE_URL, STATIC_BUILD } from '../lib/config';
import { num } from '../lib/format';
import { useApp } from '../state/app';
import { Icon } from '../ui/icons';
import type { IconName } from '../ui/icons';
import { Banner } from '../ui/kit';

const FACTS: { icon: IconName; title: string; text: string }[] = [
  { icon: 'sparkle', title: 'Бесплатно', text: 'Все основные функции — без подписок, пробных периодов и рекламы.' },
  { icon: 'user', title: 'Без регистрации', text: 'Меню, рецепты и покупки работают сразу, аккаунт — по желанию.' },
  { icon: 'shield', title: 'Данные у вас', text: 'В гостевом режиме профили и меню не уходят на сервер.' },
];

function Point({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <div className="about-point">
      <span className="about-point-icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <div>
        <h3>{title}</h3>
        <p className="muted">{children}</p>
      </div>
    </div>
  );
}

export default function AboutPage() {
  const { catalog, catalogSource, toast, reportError } = useApp();
  const edition = NATIVE_BUILD ? 'Приложение для Android' : STATIC_BUILD ? 'Гостевая версия сайта' : 'Полная версия';
  const catalogLabel = catalogSource === 'bundled' ? 'встроенный' : 'с сервера';
  const publicRecipes = Object.values(catalog.recipes).filter((r) => r.visibility !== 'private').length;
  const productCount = Object.keys(catalog.products).length;
  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const copyVersion = async () => {
    try {
      await navigator.clipboard.writeText(`${APP_NAME} v${APP_VERSION} · ${edition} · каталог: ${catalogLabel}`);
      toast('Версия скопирована в буфер обмена', { tone: 'success' });
    } catch (e) {
      reportError(e);
    }
  };
  return (
    <div className="stack" style={{ ['--gap' as string]: '20px' }}>
      <header className="about-hero fade-in">
        <div className="stack" style={{ ['--gap' as string]: '12px', minWidth: 0 }}>
          <div className="row" style={{ ['--gap' as string]: '12px', alignItems: 'center' }}>
            <span className="brand-mark about-mark" aria-hidden="true">
              <Icon name="chef" size={28} />
            </span>
            <div className="eyebrow">О сервисе · Открытая кухня</div>
          </div>
          <h1>{APP_NAME}</h1>
          <p className="lead">Планировщик питания для семьи: меню на 1–35 дней, порции и КБЖУ, рецепты, остатки дома и список покупок.</p>
          <div className="row wrap" style={{ ['--gap' as string]: '6px' }}>
            <span className="badge">Версия {APP_VERSION}</span>
            <span className="badge">{edition}</span>
            <span className="badge">Каталог: {catalogLabel}</span>
            <button type="button" className="chip small" onClick={() => void copyVersion()}>
              <Icon name="copy" size={14} /> Скопировать версию
            </button>
          </div>
          <p className="muted tiny" style={{ margin: 0 }}>
            В базе сейчас: {num(publicRecipes)} рецептов · {num(productCount)} продуктов · {seedArticles.length} статей
          </p>
          <nav className="chips" aria-label="Быстрый переход к разделам">
            <button type="button" className="chip small" onClick={() => jumpTo('privacy')}>
              Обработка данных
            </button>
            <button type="button" className="chip small" onClick={() => jumpTo('license')}>
              Автор и лицензия
            </button>
            <button type="button" className="chip small" onClick={() => jumpTo('sources')}>
              Источники
            </button>
          </nav>
        </div>
        <div className="about-metrics" aria-label="Статистика каталога">
          <div className="about-metric">
            <b>{num(publicRecipes)}</b>
            <span>рецептов</span>
          </div>
          <div className="about-metric">
            <b>{num(productCount)}</b>
            <span>продуктов</span>
          </div>
          <div className="about-metric">
            <b>{seedArticles.length}</b>
            <span>статей</span>
          </div>
        </div>
      </header>

      <section className="about-facts" aria-label="Коротко">
        {FACTS.map((f, i) => (
          <div key={f.title} className="card about-fact">
            <div className="row between" style={{ alignItems: 'center' }}>
              <span className="about-point-icon" aria-hidden="true">
                <Icon name={f.icon} size={18} />
              </span>
              <span className="about-fact-num">0{i + 1}</span>
            </div>
            <h2 className="h3">{f.title}</h2>
            <p className="muted small">{f.text}</p>
          </div>
        ))}
      </section>

      <Banner icon="info">
        {APP_NAME} не является медицинским сервисом и не даёт медицинских рекомендаций. Расчёты — ориентир. Решения о диете при заболеваниях, беременности и для детей принимайте со специалистом.
      </Banner>

      <div className="about-grid">
        <section className="card stack about-section" id="privacy" style={{ ['--gap' as string]: '18px' }}>
          <h2>Обработка данных</h2>
          {OPERATOR && <p className="muted">Оператор: {OPERATOR}.</p>}
          <Point icon="user" title="Гостевой режим">
            Профили семьи, ограничения, меню, остатки и привычки хранятся только {NATIVE_BUILD ? 'на этом телефоне, в памяти приложения' : 'в вашем браузере'} (IndexedDB) и не передаются на сервер. С сервера загружаются только общедоступные каталог и цены — по идентификатору города и сети. Местоположение используется только на устройстве для выбора ближайшего города.
          </Point>
          {NATIVE_BUILD && (
            <Point icon="download" title="Приложение для Android">
              Данные не попадают в резервные копии Android и удаляются вместе с приложением. В сеть приложение обращается только за обновлениями: анонимный запрос к GitHub (IP-адрес и версия приложения) и загрузка файла новой версии.
            </Point>
          )}
          <Point icon="shield" title="Аккаунт">
            Для синхронизации на сервере хранятся адрес почты, пароль в виде хеша и данные вашей семьи. Доступ к ним есть только у вас и приглашённых вами участников. Все свои данные можно выгрузить, а аккаунт — удалить в разделе «Аккаунт».
          </Point>
          <Point icon="store" title="Цены">
            Если вы включите «Делиться ценами анонимно», в общую статистику попадают только цена, продукт, сеть, город и дата — без связи с вашим аккаунтом.
          </Point>
          <Point icon="info" title="Cookies">
            Только служебные: сессия входа и защита от подделки запросов. Рекламы и сторонней аналитики нет.
          </Point>
        </section>

        <div className="stack" style={{ ['--gap' as string]: '18px' }}>
          {CONTACT_EMAIL && (
            <section className="card stack about-section" id="contacts">
              <h2>Контакты</h2>
              <p>
                Вопросы, предложения и ошибки в рецептах: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              </p>
            </section>
          )}

          <section className="card stack about-section" id="license">
            <h2>Автор и лицензия</h2>
            <p className="about-credit">
              Основано на Foodo — автор{' '}
              <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">
                {AUTHOR_NAME} (github.com/Lucky2356)
              </a>
            </p>
            <p className="muted">
              {APP_NAME} — открытый проект. Код распространяется по лицензии{' '}
              <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener noreferrer">
                GNU AGPL-3.0
              </a>{' '}
              с обязательным указанием автора, рецепты, статьи и тексты — по лицензии{' '}
              <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.ru" target="_blank" rel="noopener noreferrer">
                CC BY-SA 4.0
              </a>
              .
            </p>
            <p>
              <a className="btn ghost small" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
                <Icon name="book" size={16} /> Исходный код
              </a>
            </p>
          </section>
        </div>
      </div>

      <section className="card stack about-section" id="sources">
        <h2>Источники и лицензии</h2>
        <ul className="about-list">
          <li>Рецепты, статьи и тексты — собственные материалы {APP_NAME}, CC BY-SA 4.0.</li>
          <li>
            Пищевая ценность продуктов — из USDA FoodData Central, SR Legacy (общественное достояние) и из
            Livsmedelsdatabasen Шведского агентства по продовольствию (Livsmedelsverket), лицензия{' '}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>; из шведской базы
            углеводы пересчитаны по разности и взяты только совпадающие формы витаминов. Для продуктов без аналога в этих базах — оценки
            разработчика, они помечены в карточках рецептов.
          </li>
          <li>Нормы витаминов для взрослых — МР 2.3.1.0253-21, сверены с текстом документа.</li>
          <li>Средние цены — Росстат; цены сетей — с их сайтов. Это ориентир, а не цена конкретного магазина.</li>
          <li>Справочник городов — hflabs/city, лицензия CC BY-SA 4.0 (HFLabs).</li>
          <li>Шрифт интерфейса Onest — SIL Open Font License 1.1; шрифт PDF DejaVu Sans — лицензия Bitstream Vera / public domain.</li>
          <li>Фотографии блюд — только с указанием автора и свободной лицензии (Wikimedia Commons и Openverse); без фото показывается иллюстрация.</li>
        </ul>
      </section>
    </div>
  );
}
