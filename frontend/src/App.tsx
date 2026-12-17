import { Component, lazy, Suspense, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { HashRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './state/app';
import { Icon } from './ui/icons';
import type { IconName } from './ui/icons';
import { Banner, Empty, Loading, Toasts } from './ui/kit';
import { usePwaInstall, usePwaUpdate } from './lib/pwa';
import { APP_NAME, NATIVE_BUILD } from './lib/config';
import { LOOK_CHANGE_EVENT, applyPalette, applyTheme, storedPalette, storedTheme } from './lib/theme';
import type { PaletteChoice, ThemeChoice } from './lib/theme';

const HomePage = lazy(() => import('./pages/HomePage'));
const StartPage = lazy(() => import('./pages/StartPage'));
const MenuPage = lazy(() => import('./pages/MenuPage'));
const MenuHistoryPage = lazy(() => import('./pages/MenuHistoryPage'));
const RecipesPage = lazy(() => import('./pages/RecipesPage'));
const RecipePage = lazy(() => import('./pages/RecipePage'));
const RecipeEditorPage = lazy(() => import('./pages/RecipeEditorPage'));
const ShoppingPage = lazy(() => import('./pages/ShoppingPage'));
const PantryPage = lazy(() => import('./pages/PantryPage'));
const CookingPage = lazy(() => import('./pages/CookingPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const ArticlesPage = lazy(() => import('./pages/ArticlesPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const FavoritesPage = lazy(() => import('./pages/FavoritesPage'));
const HabitsPage = lazy(() => import('./pages/HabitsPage'));
// Android app only: updates come as signed APKs from GitHub Releases (the web build has no such code).
const UpdateBanner = NATIVE_BUILD ? lazy(() => import('./native/UpdateBanner')) : null;

const NAV: { to: string; label: string; icon: IconName; end?: boolean; mobile: boolean; group: 'plan' | 'space' }[] = [
  { to: '/', label: 'Главная', icon: 'home', end: true, mobile: true, group: 'plan' },
  { to: '/menu', label: 'Меню', icon: 'calendar', mobile: true, group: 'plan' },
  { to: '/recipes', label: 'Рецепты', icon: 'book', mobile: true, group: 'plan' },
  { to: '/shopping', label: 'Покупки', icon: 'cart', mobile: true, group: 'plan' },
  { to: '/cooking', label: 'Готовка', icon: 'chef', mobile: false, group: 'plan' },
  { to: '/profile', label: 'Профиль', icon: 'user', mobile: true, group: 'space' },
  { to: '/pantry', label: 'Дома', icon: 'box', mobile: false, group: 'space' },
  { to: '/habits', label: 'Вода и привычки', icon: 'drop', mobile: false, group: 'space' },
  { to: '/favorites', label: 'Избранное', icon: 'heart', mobile: false, group: 'space' },
  { to: '/articles', label: 'Статьи', icon: 'leaf', mobile: false, group: 'space' },
];

const QUICK_PALETTES: { id: PaletteChoice; label: string; color: string }[] = [
  { id: 'sage', label: 'Шалфей', color: '#147640' },
  { id: 'berry', label: 'Инжир', color: '#7e2b58' },
  { id: 'terracotta', label: 'Тоскана', color: '#b84418' },
];

function Brand({ showSub = false }: { showSub?: boolean }) {
  return (
    <NavLink to="/" className="brand" aria-label={`${APP_NAME} — на главную`}>
      <span className="brand-mark" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M4 12h16c0 4.5-3.6 8-8 8s-8-3.5-8-8z" fill="currentColor" stroke="none" />
          <path d="M9 8c0-2 2-2 2-4M14 8c0-2 2-2 2-4" />
        </svg>
      </span>
      <span style={{ display: 'grid', lineHeight: 1.05 }}>
        <span>{APP_NAME}</span>
        {showSub && <span className="brand-sub">Кухня и меню</span>}
      </span>
    </NavLink>
  );
}

/** Tab titles by route; a recipe or an article keeps the section name (their own title needs data). */
const TITLES: [RegExp, string][] = [
  [/^\/$/, 'Главная'],
  [/^\/start/, 'Анкета'],
  [/^\/menu\/history/, 'История меню'],
  [/^\/menu/, 'Меню'],
  [/^\/recipes\/new/, 'Новый рецепт'],
  [/^\/recipes/, 'Рецепты'],
  [/^\/shopping/, 'Покупки'],
  [/^\/pantry/, 'Дома'],
  [/^\/profile/, 'Профиль'],
  [/^\/settings/, 'Настройки'],
  [/^\/cooking/, 'Готовка'],
  [/^\/habits/, 'Вода и привычки'],
  [/^\/favorites/, 'Избранное'],
  [/^\/(account|reset-password)/, 'Аккаунт'],
  [/^\/articles/, 'Статьи'],
  [/^\/about/, 'О сервисе'],
];

function DocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const title = TITLES.find(([re]) => re.test(pathname))?.[1] ?? 'Страница не найдена';
    document.title = `${title} — ${APP_NAME}`;
  }, [pathname]);
  return null;
}

/** The code of a lazily loaded screen could not be fetched (offline, or an old version was replaced). */
function isLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError|Failed to fetch/i.test(message);
}

/**
 * A screen that failed shows an explanation and a retry instead of an empty page; reset when the
 * route changes. A screen whose code was not reachable (e.g. offline before the app was cached) and
 * a screen that broke while drawing are told apart, so a bug does not read as a network problem.
 */
class ScreenBoundary extends Component<{ children: ReactNode }, { failed: 'load' | 'error' | null }> {
  override state: { failed: 'load' | 'error' | null } = { failed: null };

  static getDerivedStateFromError(error: unknown): { failed: 'load' | 'error' } {
    return { failed: isLoadError(error) ? 'load' : 'error' };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const reload = (
      <button className="btn primary" onClick={() => window.location.reload()}>
        Обновить страницу
      </button>
    );
    if (this.state.failed === 'error') {
      return (
        <Empty page icon="info" title="На этом экране ошибка" action={reload}>
          Экран не смог открыться из-за ошибки в приложении. Ваши данные не затронуты. Обновите страницу или откройте другой раздел.
        </Empty>
      );
    }
    return (
      <Empty page icon="offline" title="Экран не загрузился" action={reload}>
        {navigator.onLine ? 'Не удалось загрузить часть приложения. Обновите страницу.' : 'Нет сети, а этот экран ещё не сохранён на устройстве. Подключитесь к интернету и обновите страницу.'}
      </Empty>
    );
  }
}

function NotFound() {
  return (
    <Empty page icon="info" title="Такой страницы нет" action={<Link className="btn primary" to="/">На главную</Link>}>
      Возможно, ссылка устарела или в ней опечатка.
    </Empty>
  );
}

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return null;
}

function Shell() {
  const { ready, bootError, online, user, server, toast } = useApp();
  const { needRefresh, update } = usePwaUpdate();
  const { canInstall, install, dismiss } = usePwaInstall();
  const { pathname } = useLocation();
  const [showTop, setShowTop] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(storedTheme);
  const [palette, setPalette] = useState<PaletteChoice>(storedPalette);
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 420);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const syncLook = () => {
      setTheme(storedTheme());
      setPalette(storedPalette());
    };
    window.addEventListener(LOOK_CHANGE_EVENT, syncLook);
    const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const onMq = () => setSystemDark(Boolean(mq?.matches));
    mq?.addEventListener('change', onMq);
    return () => {
      window.removeEventListener(LOOK_CHANGE_EVENT, syncLook);
      mq?.removeEventListener('change', onMq);
    };
  }, []);

  // The questionnaire is a focused flow: no tab bar under its own Back / Next bar.
  const focus = pathname === '/start';
  const planNav = NAV.filter((n) => n.group === 'plan');
  const spaceNav = NAV.filter((n) => n.group === 'space');
  const isDark = theme === 'dark' || (theme === 'system' && systemDark);
  return (
    <div className={`shell${focus ? ' focus-mode' : ''}`}>
      <div className="scroll-progress" aria-hidden="true" />
      {/* With HashRouter «#main» is a route, so the link moves focus itself instead of navigating. */}
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Перейти к содержимому
      </a>
      <aside className="sidebar" aria-label="Основная навигация">
        <Brand showSub />
        <div className="nav-section-label">Планирование</div>
        {planNav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="nav-link">
            <span className="nav-icon">
              <Icon name={n.icon} />
            </span>
            {n.label}
          </NavLink>
        ))}
        <div className="nav-section-label">Кухня и семья</div>
        {spaceNav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="nav-link">
            <span className="nav-icon">
              <Icon name={n.icon} />
            </span>
            {n.label}
          </NavLink>
        ))}
        <div className="sidebar-footer stack" style={{ ['--gap' as string]: '6px' }}>
          <div className="sidebar-studio" aria-label="Быстрое оформление">
            <button
              type="button"
              className="icon-btn small"
              aria-label={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
              title={isDark ? 'Светлая тема' : 'Тёмная тема'}
              onClick={() => applyTheme(isDark ? 'light' : 'dark')}
            >
              <Icon name={isDark ? 'sun' : 'moon'} size={17} />
            </button>
            <div className="sidebar-palette-dots" role="group" aria-label="Быстрый выбор палитры">
              {QUICK_PALETTES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="palette-mini-dot"
                  style={{ background: p.color }}
                  aria-label={`Палитра: ${p.label}`}
                  aria-pressed={palette === p.id}
                  title={p.label}
                  onClick={() => applyPalette(p.id)}
                />
              ))}
            </div>
          </div>
          <NavLink to="/account" className="nav-link">
            <span className="nav-icon">
              <Icon name={user ? 'shield' : 'user'} />
            </span>
            {user ? 'Аккаунт' : server ? 'Войти' : 'Мои данные'}
          </NavLink>
          <NavLink to="/about" className="nav-link">
            <span className="nav-icon">
              <Icon name="info" />
            </span>
            О сервисе
          </NavLink>
        </div>
      </aside>
      <div style={{ minWidth: 0 }}>
        <header className="topbar">
          <Brand />
          <span className="spacer" />
          <NavLink to="/cooking" className="icon-btn" aria-label="Готовка">
            <Icon name="chef" />
          </NavLink>
          <NavLink to="/pantry" className="icon-btn" aria-label="Остатки дома">
            <Icon name="box" />
          </NavLink>
          <NavLink to="/habits" className="icon-btn" aria-label="Вода и привычки">
            <Icon name="drop" />
          </NavLink>
          {/* The gear opens the settings hub (family, settings, data), as everywhere else on phones. */}
          <NavLink to="/profile" className="icon-btn" aria-label="Настройки">
            <Icon name="settings" />
          </NavLink>
        </header>
        <main className="main" id="main" tabIndex={-1}>
          {!online && (
            <div style={{ marginBottom: 14 }}>
              <Banner tone="warn" icon="offline">
                Нет сети.{' '}
                {user
                  ? 'Данные аккаунта можно только смотреть: изменения не сохранятся, пока сеть не вернётся.'
                  : 'Меню, каталог и покупки работают на этом устройстве; цены магазинов, новые фото и вход в аккаунт — после подключения.'}
              </Banner>
            </div>
          )}
          {needRefresh && (
            <div style={{ marginBottom: 14 }}>
              <div className="banner ok">
                <Icon name="sparkle" />
                <div className="grow">Доступна новая версия {APP_NAME}. Ваши данные сохранятся.</div>
                <button className="btn small primary" onClick={update}>
                  Обновить
                </button>
              </div>
            </div>
          )}
          {UpdateBanner && (
            <Suspense fallback={null}>
              <UpdateBanner />
            </Suspense>
          )}
          {ready && canInstall && (pathname === '/profile' || pathname === '/account') && (
            <div style={{ marginBottom: 14 }}>
              <div className="banner install-card">
                <Icon name="download" />
                <div className="grow">
                  <strong>Установить {APP_NAME}</strong>
                  <div className="small muted">Отдельное окно и быстрый запуск с экрана устройства.</div>
                </div>
                <div className="row" style={{ ['--gap' as string]: '6px' }}>
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={async () => {
                      const accepted = await install();
                      if (accepted) toast(`${APP_NAME} установлен на устройство`, { tone: 'success' });
                    }}
                  >
                    Установить
                  </button>
                  <button type="button" className="btn small ghost" onClick={dismiss} aria-label="Скрыть предложение установки">
                    Скрыть
                  </button>
                </div>
              </div>
            </div>
          )}
          {bootError && <Banner tone="error">{bootError}</Banner>}
          {!ready ? (
            <Loading />
          ) : (
            <ScreenBoundary key={pathname}>
            <Suspense fallback={<Loading />}>
              <div className="page" key={pathname}>
                <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/start" element={<StartPage />} />
                  <Route path="/menu" element={<MenuPage />} />
                  <Route path="/menu/history" element={<MenuHistoryPage />} />
                  <Route path="/menu/:menuId" element={<MenuPage />} />
                  <Route path="/recipes" element={<RecipesPage />} />
                  <Route path="/recipes/new" element={<RecipeEditorPage />} />
                  <Route path="/recipes/:recipeId/edit" element={<RecipeEditorPage />} />
                  <Route path="/recipes/:recipeId" element={<RecipePage />} />
                  <Route path="/shopping" element={<ShoppingPage />} />
                  <Route path="/pantry" element={<PantryPage />} />
                  <Route path="/cooking" element={<CookingPage />} />
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/settings/:section" element={<SettingsPage />} />
                  <Route path="/habits" element={<HabitsPage />} />
                  <Route path="/favorites" element={<FavoritesPage />} />
                  <Route path="/account/*" element={<AccountPage />} />
                  <Route path="/reset-password" element={<AccountPage />} />
                  <Route path="/articles" element={<ArticlesPage />} />
                  <Route path="/articles/:articleId" element={<ArticlesPage />} />
                  <Route path="/about" element={<AboutPage />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </div>
            </Suspense>
            </ScreenBoundary>
          )}
        </main>
      </div>
      {!focus && (
        <nav className="bottom-nav" aria-label="Основная навигация">
          {NAV.filter((n) => n.mobile).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className="nav-link">
              <span className="nav-icon">
                <Icon name={n.icon} />
              </span>
              {n.label}
            </NavLink>
          ))}
        </nav>
      )}
      {showTop && !focus && (
        <button
          type="button"
          className="scroll-top-btn"
          aria-label="Наверх"
          title="Наверх"
          onClick={() => window.scrollTo({ top: 0, behavior: document.documentElement.dataset.motion === 'reduce' ? 'auto' : 'smooth' })}
        >
          <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}>
            <Icon name="down" size={20} />
          </span>
        </button>
      )}
      <Toasts />
    </div>
  );
}

export function App() {
  return (
    <AppProvider>
      <HashRouter>
        <ScrollTop />
        <DocumentTitle />
        <Shell />
      </HashRouter>
    </AppProvider>
  );
}
