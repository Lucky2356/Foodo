import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { noHorizontalScroll, onboard, walkQuestionnaire } from './helpers';

test.describe('guest mode (static site, no server)', () => {
  test('family → menu → shopping survives a reload; 360 px; no horizontal scroll (checks 1, 17)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page, ['Без риса', 'Без макарон']);
    await noHorizontalScroll(page);
    const firstDish = await page.locator('.dish-title').first().innerText();
    await page.reload();
    await expect(page.locator('.dish-title').first()).toHaveText(firstDish);
    await page.getByRole('link', { name: 'Покупки' }).last().click();
    await expect(page.getByRole('heading', { name: 'Покупки' })).toBeVisible();
    await noHorizontalScroll(page);
    const firstCheck = page.locator('.shop-line input[type="checkbox"]:not(:disabled)').first();
    await firstCheck.click();
    await expect(firstCheck).toBeChecked();
    await expect(page.getByText(/изменился в другой вкладке/i)).toHaveCount(0);
    const items = await page.locator('.shop-name').allInnerTexts();
    expect(items.join(' ')).not.toMatch(/Рис белый|Макароны|Спагетти|Яичная лапша/);
    for (const path of ['#/recipes', '#/profile', '#/pantry', '#/habits', '#/settings/menu', '#/settings/kitchen', '#/settings/food', '#/settings/shopping', '#/settings/look', '#/cooking', '#/account', '#/about']) {
      await page.goto(`./${path}`);
      await page.waitForTimeout(300);
      await noHorizontalScroll(page);
    }
  });

  test('recipe editor keeps 0,5 typed character by character in ingredient quantity', async ({ page }) => {
    await page.goto('./#/recipes/new');
    await expect(page.getByRole('heading', { level: 1, name: 'Новый рецепт' })).toBeVisible();
    const picker = page.getByRole('combobox', { name: 'Добавить ингредиент' });
    await picker.click();
    await picker.fill('Картофель');
    await page.getByRole('option', { name: /Картофель/ }).first().click();
    const qtyInput = page.locator('input[aria-label^="Количество:"]').first();
    await qtyInput.click();
    await qtyInput.pressSequentially('0,5');
    await expect(qtyInput).toHaveValue('0,5');
  });

  test('«О сервисе» shows the author and the source link the licence requires (NOTICE.md)', async ({ page }) => {
    await page.goto('./#/about');
    await expect(page.getByText('Основано на Foodo — автор')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Lucky (github.com/Lucky2356)' })).toHaveAttribute('href', 'https://github.com/Lucky2356');
    await expect(page.getByRole('link', { name: 'Исходный код' })).toHaveAttribute('href', 'https://github.com/Lucky2356/Foodo');
  });

  test('settings: the profile lists short screens with current values; the gear opens it (settings)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await onboard(page);
    await page.getByRole('link', { name: 'Настройки' }).click();
    await expect(page).toHaveURL(/#\/profile$/);
    const list = page.getByRole('navigation', { name: 'Настройки' });
    await expect(list.getByRole('link', { name: /Меню.*приёма пищи · неделя/ })).toBeVisible();
    await expect(list.getByRole('link', { name: /Покупки и цены.*город не выбран/ })).toBeVisible();
    await list.getByRole('link', { name: /^Готовка/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Готовка' })).toBeVisible();
    await page.getByRole('button', { name: 'Начинаю' }).click();
    await expect(page.getByText('Сохранено')).toBeVisible();
    await page.getByRole('link', { name: 'Профиль' }).first().click();
    await expect(list.getByRole('link', { name: /Готовка.*простые блюда/ })).toBeVisible();
    // Old links still land on the screen that holds the setting.
    await page.goto('./#/settings#budget');
    await expect(page.getByRole('heading', { level: 1, name: 'Покупки и цены' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test.describe('published price status', () => {
    // The service worker would answer the request itself, and the route below would never see it.
    test.use({ serviceWorkers: 'block' });
    test('«Покупки и цены» opens with the published price status of the real shape (Rosstat «cities» is a number)', async ({ page }) => {
      await page.route('**/data/prices/index.json', (route) =>
        route.fulfill({
          json: {
            format: 'foodo-prices-index',
            files: {},
            status: {
              sources: {
                rosstat: { name: 'Росстат', ok: true, regions: 85, cities: 270, period: '2026-09', updated_at: '2026-10-26T08:59:14+00:00' },
                metro: { name: 'Metro', ok: true, cities: [{ city: 'Москва', products: 50 }], updated_at: '2026-10-26T09:26:42+00:00' },
                lenta: { name: 'lenta', collected: false, reason: 'Сайт закрыт проверкой браузера.' },
              },
            },
          },
        }),
      );
      await page.setViewportSize({ width: 360, height: 780 });
      await onboard(page);
      await page.goto('./#/settings/shopping');
      await expect(page.getByRole('heading', { level: 1, name: 'Покупки и цены' })).toBeVisible();
      await page.getByText('Откуда цены').click();
      await expect(page.getByText(/85 регионов и 270 городов/)).toBeVisible();
      await expect(page.getByText('Сайт закрыт проверкой браузера.')).toBeVisible();
      await noHorizontalScroll(page);
    });
  });

  test('cooking: today first with portions and meals; «Приготовлено» marks the dish; «Готовить» opens CookMode with ingredients & timer', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);
    await page.goto('./#/cooking');
    await expect(page.getByRole('heading', { level: 1, name: 'Готовка' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Сегодня' })).toBeVisible();
    const first = page.locator('.cook-task').first();
    await expect(first).toContainText('Едим: на');
    await expect(first).toContainText(/порци/);
    await first.getByRole('button', { name: 'Приготовлено' }).click();
    await expect(first.getByText('Приготовлено')).toBeVisible();
    await expect(first.getByRole('button', { name: 'Приготовлено' })).toHaveCount(0);
    // Later days are folded into one line each.
    await expect(page.locator('details.cook-day').first()).toBeVisible();
    await noHorizontalScroll(page);
    // Deep link to CookMode with preselected batch portions & interactive ingredients + timer.
    await first.getByRole('link', { name: 'Готовить', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/^Шаг 1 из \d+/)).toBeInViewport();
    await dialog.getByRole('button', { name: /^Ингредиенты/ }).click();
    const ingCheck = dialog.locator('.cook-ingredients input[type="checkbox"]').first();
    await ingCheck.click();
    await expect(ingCheck).toBeChecked();
    await dialog.getByRole('button', { name: '1 мин' }).click();
    await expect(dialog.locator('.cook-timer-clock')).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('the Content Security Policy blocks nothing the app needs (security)', async ({ page }) => {
    const violations: string[] = [];
    page.on('console', (m) => {
      if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
    });
    await onboard(page);
    for (const path of ['#/recipes', '#/shopping', '#/settings', '#/profile', '#/']) {
      await page.goto(`./${path}`);
      await page.waitForTimeout(400);
    }
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(csp).toContain("script-src 'self'");
    expect(violations).toEqual([]);
  });

  test('one-tap replace with undo updates the menu (check 6)', async ({ page }) => {
    await onboard(page);
    const before = await page.locator('.dish-title').first().innerText();
    await page.getByRole('button', { name: 'Заменить' }).first().click();
    await expect(page.locator('.dish-title').first()).not.toHaveText(before);
    await page.getByRole('button', { name: 'Отменить' }).click();
    await expect(page.locator('.dish-title').first()).toHaveText(before);
  });

  test('keyboard only: start and finish onboarding (check 17)', async ({ page }) => {
    await page.goto('./');
    await page.keyboard.press('Tab');
    await expect(page.getByText('Перейти к содержимому')).toBeFocused();
    const cta = page.getByRole('link', { name: 'Составить меню бесплатно' }).first();
    await cta.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Для кого готовим?' })).toBeVisible();
    for (let step = 0; step < 8; step += 1) {
      const heading = await page.getByRole('heading', { level: 1 }).innerText();
      await page.getByRole('button', { name: 'Дальше' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(heading);
    }
    await expect(page.getByRole('heading', { name: 'Проверьте ответы' })).toBeVisible();
    await page.getByRole('button', { name: 'Составить меню' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/#\/menu/);
  });

  test('guest planning sends no profile data anywhere (check 18)', async ({ page }) => {
    const requests: { url: string; method: string; body: string | null }[] = [];
    page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() }));
    await onboard(page, ['Молоко и лактоза']);
    await page.goto('./#/account');
    await page.waitForTimeout(500);
    for (const r of requests) {
      expect(r.method).toBe('GET');
      expect(r.body).toBeNull();
      expect(decodeURIComponent(r.url)).not.toMatch(/Взрослый|milk|dairy/);
    }
  });

  test('PDF and XLSX exports contain the current list with Cyrillic (check 15)', async ({ page }) => {
    await onboard(page);
    await page.goto('./#/shopping');
    const firstItem = (await page.locator('.shop-name').first().innerText()).trim().split('\n')[0] as string;
    const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'XLSX' }).click()]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile((await xlsx.path()) as string);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Меню', 'Покупки', 'Готовка']);
    const names = wb.getWorksheet('Покупки')!.getColumn(2).values.map(String);
    expect(names).toContain(firstItem);
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()]);
    const bytes = readFileSync((await pdf.path()) as string);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.toString('latin1')).toContain('DejaVu');
    expect(bytes.length).toBeGreaterThan(20000);
  });

  test('works offline after the first visit (PWA cache, check 17)', async ({ page, context }) => {
    test.setTimeout(120_000);
    await onboard(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Нет сети')).toBeVisible();
    await page.goto('./#/shopping');
    await expect(page.getByRole('heading', { name: 'Покупки' })).toBeVisible();
    await page.goto('./#/recipes/borshch-s-govyadinoy');
    await expect(page.getByRole('heading', { name: 'Борщ с говядиной' })).toBeVisible();
    await page.goto('./#/menu');
    await page.getByRole('button', { name: 'День', exact: true }).click();
    await page.getByRole('button', { name: 'Заменить' }).first().click();
    await expect(page.getByText(/Заменили на/)).toBeVisible();
    await context.setOffline(false);
  });

  test('bottom sheets and cooking mode open on screen at phone width', async ({ page }) => {
    // A transformed page ancestor used to become the containing block of these fixed overlays and
    // pushed their buttons below the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./#/recipes');
    await page.getByRole('button', { name: /^Фильтры/ }).click();
    await expect(page.getByRole('button', { name: /^Показать \d+/ })).toBeInViewport();
    await page.keyboard.press('Escape');
    await page.locator('a[href*="#/recipes/"]:not([href$="/new"])').first().click();
    await page.getByRole('button', { name: 'Режим готовки' }).click();
    await expect(page.getByText(/^Шаг 1 из \d+/)).toBeInViewport();
  });

  test('beginner with only a stove gets no oven dishes (check 21)', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('link', { name: 'Составить меню бесплатно' }).first().click();
    await walkQuestionnaire(page, {
      'Кухня и время': async () => {
        await page.getByRole('button', { name: /^Начинающий/ }).click();
        // Only the stove stays selected.
        for (const name of ['Духовка', 'Микроволновка', 'Мультиварка', 'Блендер', 'Аэрогриль']) {
          const chip = page.getByRole('button', { name, exact: true });
          if ((await chip.getAttribute('aria-pressed')) === 'true') await chip.click();
        }
      },
    });
    await page.getByRole('button', { name: 'Составить меню' }).click();
    await page.waitForURL(/#\/menu/);
    const backup = await page.evaluate(async () => {
      const req = indexedDB.open('foodo-guest');
      const db: IDBDatabase = await new Promise((res) => (req.onsuccess = () => res(req.result)));
      const tx = db.transaction('menus');
      const all: { menu: { batches: { method_id: string; recipe_id: string }[] } }[] = await new Promise((res) => {
        const r = tx.objectStore('menus').getAll();
        r.onsuccess = () => res(r.result);
      });
      return all[0]!.menu.batches;
    });
    expect(backup.length).toBeGreaterThan(0);
    expect(backup.every((b) => b.method_id !== 'oven' && b.method_id !== 'airfryer' && b.method_id !== 'microwave')).toBe(true);
    expect(backup.some((b) => ['syrniki', 'kotlety-iz-indeyki', 'pirog-s-kapustoy', 'lenivye-golubtsy'].includes(b.recipe_id))).toBe(false);
  });

  test('recipes URL filters, active chips, quick add-to-menu & editor live nutrition + reorderable steps work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('./#/recipes/new');
    const picker = page.getByRole('combobox', { name: 'Добавить ингредиент' });
    await picker.click();
    await picker.fill('Картофель');
    await page.getByRole('option', { name: /Картофель/ }).first().click();
    await page.locator('input[aria-label^="Количество:"]').first().fill('400');
    await expect(page.getByText('На 1 порцию (предварительно)')).toBeVisible();
    await page.getByRole('textbox', { name: 'Шаг 1', exact: true }).fill('Почистить');
    await page.getByRole('button', { name: 'Добавить шаг' }).click();
    await page.getByRole('textbox', { name: 'Шаг 2', exact: true }).fill('Сварить');
    await page.getByRole('button', { name: 'Шаг 2 вверх' }).click();
    await expect(page.getByRole('textbox', { name: 'Шаг 1', exact: true })).toHaveValue('Сварить');
    await noHorizontalScroll(page);

    await onboard(page);
    await page.goto('./#/recipes');
    await page.getByRole('button', { name: /^Фильтры/ }).click();
    const filterDlg = page.getByRole('dialog');
    await filterDlg.getByRole('button', { name: 'до 30 мин' }).click();
    await filterDlg.getByRole('button', { name: /^Показать \d+/ }).click();
    await expect(page.getByRole('button', { name: 'Убрать фильтр: До 30 мин' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Убрать фильтр: До 30 мин' })).toBeVisible();
    await page.getByRole('button', { name: 'Убрать фильтр: До 30 мин' }).click();
    await expect(page.getByRole('button', { name: 'Убрать фильтр: До 30 мин' })).toHaveCount(0);

    await page.getByRole('button', { name: 'В меню', exact: true }).first().click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible();
    await dlg.getByRole('button', { name: 'Добавить в меню' }).click();
    await expect(page.getByText(/добавлено в меню/)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('mobile topbar links, custom water log & interactive 14-day habits work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    const topbar = page.locator('header.topbar');
    await topbar.getByRole('link', { name: 'Готовка', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Готовка' })).toBeVisible();
    await noHorizontalScroll(page);

    await topbar.getByRole('link', { name: 'Остатки дома', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Дома' })).toBeVisible();
    await noHorizontalScroll(page);

    await topbar.getByRole('link', { name: 'Вода и привычки', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Вода и привычки' })).toBeVisible();

    await page.getByRole('button', { name: '+250 мл' }).click();
    await page.getByLabel('Свой объём воды в миллилитрах').fill('400');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.locator('.ring')).toContainText('0,65 л');

    await page.getByText('Записи за сегодня (2)').click();
    await page.locator('.water-entry', { hasText: '400 мл' }).getByRole('button', { name: /^Удалить/ }).click();
    await expect(page.locator('.ring')).toContainText('0,25 л');

    await page.getByLabel('Новая привычка').fill('Стакан воды утром');
    await page.getByRole('button', { name: 'Добавить привычку' }).click();
    const dayButtons = page.locator('.habit-days .habit-day');
    await expect(dayButtons).toHaveCount(14);
    await dayButtons.nth(12).click();
    await dayButtons.nth(13).click();
    await expect(dayButtons.nth(12)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Подряд: 2 дня')).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('recipe checklist, add missing to shopping, similar dishes & menu rename work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    await page.goto('./#/menu/history');
    await expect(page.getByRole('heading', { level: 1, name: 'История и избранные меню' })).toBeVisible();
    await page.getByRole('button', { name: /^Переименовать меню:/ }).first().click();
    const renameDlg = page.getByRole('dialog');
    await renameDlg.getByLabel('Название меню').fill('Тестовая неделя');
    await renameDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('Тестовая неделя')).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/recipes/borshch-s-govyadinoy');
    await page.locator('.ing-check-row input[type="checkbox"]').first().click();
    await expect(page.getByText(/^Собрано 1\//)).toBeVisible();
    await page.locator('.step-btn').first().click();
    await expect(page.getByText(/^Шагов: 1\//)).toBeVisible();
    await page.getByRole('button', { name: /^Недостающее в покупки/ }).click();
    await expect(page.getByText(/Добавлено в покупки:/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Похожие блюда' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('home dashboard widgets, look previews/text-scale & wizard step jump work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    await page.goto('./#/settings/look');
    await page.getByRole('button', { name: /^Тёмная/ }).click();
    await page.getByRole('switch', { name: /Крупный текст/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
    await noHorizontalScroll(page);

    await page.goto('./#/');
    await expect(page.getByText(/Осталось купить:/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Привычки сегодня' })).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/start');
    await page.getByRole('navigation', { name: 'Шаги анкеты' }).getByRole('button', { name: 'Кухня', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Кухня и время' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('period nutrition summary, candidate search, shopping presets, pantry locations & backup stats work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // Menu period nutrition + candidate search/sort
    await page.getByRole('button', { name: /КБЖУ за период/ }).click();
    await expect(page.locator('.period-bar-row').first()).toBeVisible();
    await page.getByRole('button', { name: 'Ещё', exact: true }).first().click();
    const dishDlg = page.getByRole('dialog');
    await dishDlg.getByRole('button', { name: 'Показать' }).click();
    await expect(dishDlg.getByLabel('Поиск среди вариантов замены')).toBeVisible();
    await dishDlg.getByRole('button', { name: 'Быстрее' }).click();
    await dishDlg.getByLabel('Закрыть').click().catch(() => page.keyboard.press('Escape'));
    await noHorizontalScroll(page);

    // Shopping quick presets & bulk clear purchased manual lines
    await page.goto('./#/shopping');
    await page.locator('summary.shop-presets-summary').click();
    await page.getByRole('button', { name: 'Быстро добавить: Салфетки' }).click();
    await expect(page.locator('.shop-columns').getByText('Салфетки')).toBeVisible();
    await page.getByLabel('Куплено: Салфетки').click();
    await page.getByRole('button', { name: /Убрать купленные свои/ }).click();
    await expect(page.locator('.shop-columns').getByText('Салфетки')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Быстро добавить: Салфетки' })).toBeEnabled();
    await noHorizontalScroll(page);

    // Pantry quick shelf-life preset & location filter chips
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    let pantryDlg = page.getByRole('dialog');
    let picker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await picker.click();
    await picker.fill('Молоко');
    await pantryDlg.getByRole('option', { name: /Молоко/ }).first().click();
    await pantryDlg.getByLabel('Количество').fill('500');
    await pantryDlg.getByRole('button', { name: '+неделя' }).click();
    await expect(pantryDlg.getByLabel('Годен до (необязательно)')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    pantryDlg = page.getByRole('dialog');
    picker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await picker.click();
    await picker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await pantryDlg.getByLabel('Количество').fill('1000');
    await pantryDlg.getByRole('button', { name: 'Кладовая', exact: true }).click();
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await page.getByRole('group', { name: 'Место хранения' }).getByRole('button', { name: /^Кладовая/ }).click();
    await expect(page.locator('.pantry-line')).toHaveCount(1);
    await noHorizontalScroll(page);

    // Account backup stats & About jump nav
    await page.goto('./#/account');
    const stats = page.getByLabel('Сохранено локально');
    await expect(stats).toContainText('Участников: 2');
    await expect(stats).toContainText('Меню: 1');
    await expect(stats).toContainText('Остатки: 2');
    await noHorizontalScroll(page);

    await page.goto('./#/about');
    await page.getByRole('navigation', { name: 'Быстрый переход к разделам' }).getByRole('button', { name: 'Обработка данных' }).click();
    await expect(page).toHaveURL(/#\/about$/);
    await noHorizontalScroll(page);
  });

  test('wave 2: recipes pantry filter, random pick, cooking mise-en-place, cooked home badge & scroll-to-top work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // Add potato to pantry and test pantry match filter + slot filter + scroll-top + random pick on #/recipes
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const pantryDlg = page.getByRole('dialog');
    const picker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await picker.click();
    await picker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await pantryDlg.getByLabel('Количество').fill('1500');
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await page.goto('./#/recipes');
    await expect(page.getByRole('button', { name: 'Из остатков дома' })).toBeVisible();
    await page.getByRole('button', { name: 'Из остатков дома' }).click();
    await expect(page).toHaveURL(/pantry=1/);
    await expect(page.locator('.recipe-card .badge').first()).toBeVisible();

    await page.getByRole('button', { name: /^Фильтры/ }).click();
    await page.getByRole('button', { name: 'Ужин' }).click();
    await page.getByRole('button', { name: /^Показать \d+/ }).click();
    await expect(page.getByRole('button', { name: 'Убрать фильтр: Ужин' })).toBeVisible();

    // Test ScrollToTop button on full recipes catalog
    await page.getByRole('button', { name: 'Сбросить всё' }).click();
    await page.evaluate(() => window.scrollTo(0, 700));
    const topBtn = page.getByRole('button', { name: 'Наверх' });
    await expect(topBtn).toBeVisible();
    await topBtn.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(80);

    await page.getByRole('button', { name: 'Случайное' }).click();
    await expect(page).toHaveURL(/#\/recipes\/.+/);
    await noHorizontalScroll(page);

    // Cooking mise-en-place & home cooked status
    await page.goto('./#/cooking');
    await expect(page.locator('.mise-en-place')).toBeVisible();
    await page.locator('.mise-en-place summary').click();
    await expect(page.locator('.mise-list li').first()).toBeVisible();
    const firstTask = page.locator('.cook-task').first();
    await firstTask.getByRole('button', { name: 'Приготовлено' }).click();
    await expect(firstTask.getByText('Приготовлено')).toBeVisible();
    await page.goto('./#/');
    await expect(page.locator('.hero').getByText('готово')).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('wave 3: menu day arrows, DishSheet scaled cook, RecipePage copy/reset, Settings tabs/budget presets, ProductPicker clear/empty & PriceSheet preview work at 360 px', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // Menu day prev/next navigation + DishSheet direct Готовить launch
    const dayHeading = page.locator('.day-nav-head h2');
    const firstDayText = await dayHeading.innerText();
    await page.getByRole('button', { name: 'Следующий день' }).click();
    await expect(dayHeading).not.toHaveText(firstDayText);
    await page.getByRole('button', { name: 'Предыдущий день' }).click();
    await expect(dayHeading).toHaveText(firstDayText);
    await noHorizontalScroll(page);

    await page.getByRole('button', { name: 'Ещё', exact: true }).first().click();
    const dishDlg = page.getByRole('dialog');
    await dishDlg.getByRole('button', { name: 'Готовить', exact: true }).click();
    await expect(page).toHaveURL(/#\/recipes\/.+\?.*cook=1/);
    const cookDlg = page.getByRole('dialog');
    await expect(cookDlg.getByText(/^Шаг 1 из \d+/)).toBeVisible();
    await cookDlg.getByRole('button', { name: 'Закрыть режим готовки' }).click();

    // RecipePage scaling reset & copy ingredients
    const resetServingsBtn = page.getByRole('button', { name: 'Сбросить порции' });
    if ((await resetServingsBtn.count()) > 0) {
      await resetServingsBtn.click();
      await expect(resetServingsBtn).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Увеличить: Порции' }).click();
    await expect(resetServingsBtn).toBeVisible();
    await resetServingsBtn.click();
    await expect(resetServingsBtn).toHaveCount(0);
    await page.getByRole('button', { name: 'Скопировать' }).click();
    await expect(page.getByText('Ингредиенты скопированы в буфер обмена')).toBeVisible();
    await noHorizontalScroll(page);

    // Settings quick section tabs, budget presets, ProductPicker clear/empty & PriceSheet live per-unit preview
    await page.goto('./#/settings/menu');
    const tabs = page.getByRole('navigation', { name: 'Разделы настроек' });
    await tabs.getByRole('link', { name: 'Питание' }).click();
    await expect(page).toHaveURL(/#\/settings\/food$/);
    await tabs.getByRole('link', { name: 'Покупки и цены' }).click();
    await expect(page).toHaveURL(/#\/settings\/shopping$/);
    await page.getByRole('group', { name: 'Быстрый выбор бюджета' }).getByRole('button', { name: /^5[\s\u00a0]000 ₽$/ }).click();
    await expect(page.getByLabel('Сколько готовы потратить на всё меню, ₽')).toHaveValue('5000');

    await page.getByRole('button', { name: 'Цена', exact: true }).click();
    const priceDlg = page.getByRole('dialog');
    const picker = priceDlg.getByRole('combobox', { name: 'Продукт' });
    await picker.click();
    await picker.fill('несуществующийпродукт999');
    await expect(priceDlg.getByText('Ничего не нашлось')).toBeVisible();
    await priceDlg.getByRole('button', { name: 'Очистить продукт' }).click();
    await picker.fill('Картофель');
    await priceDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await priceDlg.getByLabel('Цена, ₽').fill('90');
    const sizeInput = priceDlg.getByLabel(/Размер упаковки|Цена за/);
    await sizeInput.fill('500');
    await expect(priceDlg.getByText(/≈ 180 ₽ за 1 кг/)).toBeVisible();
    await priceDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/Цена сохранена/)).toBeVisible();
    await noHorizontalScroll(page);

    // Shopping missing-price filter toggle (ensure at least one menu item has a price if the menu skipped potato)
    await page.goto('./#/shopping');
    const inlinePriceBtn = page.getByRole('button', { name: 'Ввести цену' });
    if ((await inlinePriceBtn.count()) > 0) {
      await inlinePriceBtn.click();
      const firstPriceDlg = page.getByRole('dialog');
      await firstPriceDlg.getByLabel('Цена, ₽').fill('110');
      const sz = firstPriceDlg.getByLabel(/Размер упаковки|Цена за/);
      if (!(await sz.inputValue())) await sz.fill('1000');
      await firstPriceDlg.getByRole('button', { name: 'Сохранить' }).click();
    }
    const noPriceBtn = page.getByRole('button', { name: /^Без цены \(\d+\)$/ });
    await expect(noPriceBtn).toBeVisible();
    await noPriceBtn.click();
    await expect(noPriceBtn).toHaveAttribute('aria-pressed', 'true');
    await noHorizontalScroll(page);
  });

  test('complete ux suite: CityChooser quick-picks, price edit, pantry presets/copy, profile BMI/water, habits goal, cooking filter, favorites/articles/recipes work at 360 px', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. CityChooser popular city quick-picks, empty search & clear; then edit own price row
    await page.goto('./#/settings/shopping');
    const popularCities = page.getByRole('group', { name: 'Популярные города' });
    await expect(popularCities).toBeVisible();
    await page.getByPlaceholder('Или найдите город вручную').fill('НесуществующийГород999');
    await expect(page.getByText('Города с таким названием не нашлось.')).toBeVisible();
    await page.getByRole('button', { name: 'Очистить поиск города' }).click();
    await expect(popularCities).toBeVisible();
    await popularCities.getByRole('button', { name: 'Москва', exact: true }).click();
    await expect(page.getByText('Москва, Москва')).toBeVisible();

    await page.getByRole('button', { name: 'Цена', exact: true }).click();
    let priceDlg = page.getByRole('dialog');
    const pricePicker = priceDlg.getByRole('combobox', { name: 'Продукт' });
    await pricePicker.click();
    await pricePicker.fill('Картофель');
    await priceDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await priceDlg.getByLabel('Цена, ₽').fill('90');
    await priceDlg.getByLabel(/Размер упаковки|Цена за/).fill('1');
    await priceDlg.getByLabel('Ед.').selectOption('kg');
    await priceDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/Цена сохранена/)).toBeVisible();

    await page.getByRole('button', { name: 'Изменить цену: Картофель' }).click();
    priceDlg = page.getByRole('dialog');
    await expect(priceDlg.getByRole('heading', { name: 'Изменить цену' })).toBeVisible();
    await priceDlg.getByLabel('Цена, ₽').fill('120');
    await priceDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/Цена обновлена/)).toBeVisible();
    await expect(page.getByText('120 ₽ за 1 кг')).toBeVisible();
    await noHorizontalScroll(page);

    // 2. Pantry quick quantity preset & copy list
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const pantryDlg = page.getByRole('dialog');
    const pantryPicker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await pantryPicker.click();
    await pantryPicker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await pantryDlg.getByRole('group', { name: 'Быстрый выбор количества' }).getByRole('button', { name: '500 г' }).click();
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.locator('.pantry-line')).toHaveCount(1);
    await page.getByRole('button', { name: 'Скопировать' }).click();
    await expect(page.getByText('Список остатков скопирован')).toBeVisible();
    await noHorizontalScroll(page);

    // 3. Profile BMI readout & water preset chips
    await page.goto('./#/profile');
    await page.getByRole('button', { name: /^Изменить:/ }).first().click();
    const memberDlg = page.getByRole('dialog');
    await memberDlg.getByRole('button', { name: 'По цели калорий' }).click();
    await memberDlg.getByLabel('Рост, см').fill('175');
    await memberDlg.getByLabel('Вес, кг').fill('70');
    await expect(memberDlg.getByText(/ИМТ ≈ 22[,.]9/)).toBeVisible();
    await memberDlg.getByLabel('Цель, ккал в день').fill('2100');
    await memberDlg.getByRole('group', { name: 'Быстрый выбор нормы воды' }).getByRole('button', { name: /^2[\s\u00a0]500 мл$/ }).click();
    await memberDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/вода 2,5 л/)).toBeVisible();
    await noHorizontalScroll(page);

    // 4. Habits inline water goal switcher & today badge
    await page.goto('./#/habits');
    await page.getByRole('button', { name: 'Изменить цель' }).click();
    await page.getByRole('group', { name: 'Цель по воде в день' }).getByRole('button', { name: '3 л' }).click();
    await expect(page.getByText(/Цель 3 л/)).toBeVisible();
    await page.getByLabel('Новая привычка').fill('Витамины утром');
    await page.getByRole('button', { name: 'Добавить привычку' }).click();
    await expect(page.getByText('Сегодня: 0/1')).toBeVisible();
    await page.getByLabel('Сегодня: Витамины утром').click();
    await expect(page.getByText('Сегодня: 1/1')).toBeVisible();
    await noHorizontalScroll(page);

    // 5. Cooking «Только неготовые» filter
    await page.goto('./#/cooking');
    await page.locator('.cook-task').first().getByRole('button', { name: 'Приготовлено' }).click();
    const onlyRemBtn = page.getByRole('button', { name: 'Только неготовые' });
    await expect(onlyRemBtn).toBeVisible();
    await onlyRemBtn.click();
    await expect(onlyRemBtn).toHaveAttribute('aria-pressed', 'true');
    await noHorizontalScroll(page);

    // 6. Recipes «До 30 мин» pill + Favorites search clear
    await page.goto('./#/recipes');
    await page.getByRole('group', { name: 'Категории' }).getByRole('button', { name: 'До 30 мин' }).click();
    await expect(page.getByRole('button', { name: 'Убрать фильтр: До 30 мин' })).toBeVisible();
    await page.locator('.recipe-card button[aria-label^="В избранное:"]').first().click();

    await page.goto('./#/favorites');
    await expect(page.getByText('Избранных: 1')).toBeVisible();
    await page.getByLabel('Поиск в избранном и своих рецептах').fill('несуществующееблюдо999');
    await expect(page.getByRole('heading', { name: 'Совпадений нет' })).toBeVisible();
    await page.getByRole('button', { name: 'Сбросить поиск' }).click();
    await expect(page.locator('.recipe-card')).toHaveCount(1);
    await noHorizontalScroll(page);

    // 7. Articles search clear & reading time estimate
    await page.goto('./#/articles');
    await expect(page.getByText(/^~\d+ мин$/).first()).toBeVisible();
    await page.getByLabel('Поиск по статьям').fill('несуществующаятема999');
    await expect(page.getByRole('heading', { name: 'Статей по запросу не найдено' })).toBeVisible();
    await page.getByRole('button', { name: 'Сбросить поиск' }).click();
    await expect(page.locator('.card-link').first()).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('mega ux polish: water +150ml, home habit badge, menu BJU share/monday/search clear, history badge, shopping copy remaining & qty presets, cook step pills, editor mass/time & start budget presets work at 360 px', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. Habits + Home water +150 ml & habit badge
    await page.goto('./#/habits');
    await page.getByLabel('Новая привычка').fill('Утренняя зарядка');
    await page.getByRole('button', { name: 'Добавить привычку' }).click();

    await page.goto('./#/');
    await page.getByRole('button', { name: 'Добавить 150 мл воды' }).click();
    await expect(page.getByText(/осталось 1[\s\u00a0]850 мл/)).toBeVisible();
    await expect(page.getByText('0/1', { exact: true })).toBeVisible();
    await page.getByLabel('Утренняя зарядка').click();
    await expect(page.getByText('1/1', { exact: true })).toBeVisible();
    await noHorizontalScroll(page);

    // 2. Menu BJU share, NewMenu Monday preset, DishSheet search clear & WeekView cooked check
    await page.goto('./#/menu');
    await expect(page.getByText(/^Баланс ккал Б\/Ж\/У: \d+% \/ \d+% \/ \d+%$/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Новое меню' }).click();
    const newDlg = page.getByRole('dialog');
    const mondayBtn = newDlg.getByRole('group', { name: 'Быстрый выбор даты начала' }).getByRole('button', { name: /^С понедельника \(/ });
    await mondayBtn.click();
    await expect(mondayBtn).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Ещё', exact: true }).first().click();
    const dishDlg = page.getByRole('dialog');
    await dishDlg.getByRole('button', { name: 'Показать' }).click();
    const replaceInput = dishDlg.getByLabel('Поиск среди вариантов замены');
    await replaceInput.fill('суп');
    await dishDlg.getByRole('button', { name: 'Очистить поиск замены' }).click();
    await expect(replaceInput).toHaveValue('');
    await dishDlg.getByRole('button', { name: 'Приготовлено — списать продукты' }).click();

    await page.getByRole('button', { name: 'Неделя', exact: true }).click();
    await expect(page.locator('.week-dish.done .cook-check').first()).toBeVisible();
    await noHorizontalScroll(page);

    // 3. MenuHistoryPage current menu badge
    await page.goto('./#/menu/history');
    await expect(page.getByText('Сохранённых меню: 1')).toBeVisible();
    await expect(page.getByText('Открыто', { exact: true })).toBeVisible();
    await noHorizontalScroll(page);

    // 4. Shopping copy remaining & ManualLineSheet quantity presets
    await page.goto('./#/shopping');
    await page.getByLabel('Добавить свою строку').fill('Салфетки');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.locator('.shop-line input[type="checkbox"]:not(:disabled)').first().click();
    const copyRemBtn = page.getByRole('button', { name: 'Скопировать остаток списка' });
    await expect(copyRemBtn).toBeVisible();
    await copyRemBtn.click();
    await expect(page.getByText('Остаток списка скопирован')).toBeVisible();

    await page.getByRole('button', { name: 'Изменить: Салфетки' }).click();
    const manualDlg = page.getByRole('dialog');
    await manualDlg.getByRole('group', { name: 'Быстрый выбор количества' }).getByRole('button', { name: '2 шт.' }).click();
    await manualDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('button', { name: 'Изменить: Салфетки' })).toContainText('2 шт.');
    await noHorizontalScroll(page);

    // 5. RecipePage BJU share & CookMode step pills
    await page.goto('./#/recipes/borshch-s-govyadinoy');
    await expect(page.getByText(/^Баланс ккал Б\/Ж\/У: \d+% \/ \d+% \/ \d+%$/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Режим готовки' }).click();
    const cookDlg = page.getByRole('dialog');
    await cookDlg.getByRole('group', { name: 'Переход к шагу' }).getByRole('button', { name: 'Шаг 3' }).click();
    await expect(cookDlg.getByText(/^Шаг 3 из \d+/)).toBeVisible();
    await cookDlg.getByRole('button', { name: 'Закрыть режим готовки' }).click();

    // 6. RecipeEditorPage ingredient mass substitute & time preset
    await page.goto('./#/recipes/new');
    const picker = page.getByRole('combobox', { name: 'Добавить ингредиент' });
    await picker.click();
    await picker.fill('Картофель');
    await page.getByRole('option', { name: /Картофель/ }).first().click();
    await page.locator('input[aria-label^="Количество:"]').first().fill('500');
    await page.getByRole('button', { name: 'Подставить 500 г' }).click();
    await expect(page.getByLabel(/Выход готового блюда, г/)).toHaveValue('500');
    const timePreset = page.getByRole('group', { name: 'Быстрый выбор общего времени' }).getByRole('button', { name: '30 мин' });
    await timePreset.click();
    await expect(timePreset).toHaveAttribute('aria-pressed', 'true');
    await noHorizontalScroll(page);

    // 7. StartPage budget quick presets
    await page.goto('./#/start?step=7');
    const budgetChip = page.getByRole('group', { name: 'Быстрый выбор бюджета' }).getByRole('button', { name: /^5[\s\u00a0]000 ₽$/ });
    await budgetChip.click();
    await expect(budgetChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Бюджет на покупки за период, ₽ (необязательно)')).toHaveValue('5000');
    await noHorizontalScroll(page);
  });

  test('kitchen-pantry ux surge: cooking plan/ingredients copy, pantry expiry sort, recipes sort, favorites sort/random, habits summary, articles prev/next & profile rename work at 360 px', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. Cooking plan & mise-en-place checklist clipboard exports
    await page.goto('./#/cooking');
    await page.getByRole('button', { name: 'План на день' }).click();
    await expect(page.getByText('План готовки скопирован')).toBeVisible();
    await page.locator('.mise-en-place summary').click();
    await page.getByRole('button', { name: 'Скопировать продукты' }).click();
    await expect(page.getByText('Список продуктов скопирован')).toBeVisible();
    await noHorizontalScroll(page);

    // 2. Pantry expiry-first sorting
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    let pantryDlg = page.getByRole('dialog');
    let pantryPicker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await pantryPicker.click();
    await pantryPicker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await pantryDlg.getByRole('group', { name: 'Быстрый выбор количества' }).getByRole('button', { name: '500 г' }).click();
    await pantryDlg.getByRole('button', { name: '+неделя' }).click();
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    pantryDlg = page.getByRole('dialog');
    pantryPicker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await pantryPicker.click();
    await pantryPicker.fill('Молоко');
    await pantryDlg.getByRole('option', { name: /Молоко/ }).first().click();
    await pantryDlg.getByRole('group', { name: 'Быстрый выбор количества' }).getByRole('button', { name: '500 мл' }).click();
    await pantryDlg.getByRole('button', { name: '+3 дня' }).click();
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    const expiryChip = page.getByRole('button', { name: 'Сначала по сроку' });
    await expect(expiryChip).toBeVisible();
    await expiryChip.click();
    await expect(expiryChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: /^По сроку годности/ })).toBeVisible();
    await expect(page.locator('.pantry-line').first()).toContainText('Молоко');
    await noHorizontalScroll(page);

    // 3. Recipes 1-tap sort selector + add 2 favorites deterministically
    await page.goto('./#/recipes');
    await expect(page.getByText(/^Найдено: \d+$/)).toBeVisible();
    await page.getByLabel('Сортировка рецептов').selectOption('time');
    await expect(page).toHaveURL(/sort=time/);
    await page.locator('.recipe-card button[aria-label^="В избранное:"]').first().click();
    await expect(page.locator('.recipe-card button[aria-label^="Убрать из избранного:"]')).toHaveCount(1);
    await page.locator('.recipe-card button[aria-label^="В избранное:"]').first().click();
    await expect(page.locator('.recipe-card button[aria-label^="Убрать из избранного:"]')).toHaveCount(2);
    await noHorizontalScroll(page);

    // 4. Favorites sort + random pick
    await page.goto('./#/favorites');
    await expect(page.getByText('Найдено: 2')).toBeVisible();
    await page.getByLabel('Сортировка избранного').selectOption('kcal');
    await page.getByRole('button', { name: 'Случайное' }).click();
    await expect(page).toHaveURL(/#\/recipes\/.+/);
    await noHorizontalScroll(page);

    // 5. Habits water week stats & all-done banner
    await page.goto('./#/habits');
    await expect(page.getByText(/за 7 дн\.:/)).toBeVisible();
    await page.getByLabel('Новая привычка').fill('Овощи каждый день');
    await page.getByRole('button', { name: 'Добавить привычку' }).click();
    await page.getByLabel('Сегодня: Овощи каждый день').click();
    await expect(page.getByText('Все привычки на сегодня выполнены — отличная серия!')).toBeVisible();
    await noHorizontalScroll(page);

    // 6. Articles prev/next navigation & filtered count
    await page.goto('./#/articles');
    const rubrics = page.getByRole('group', { name: 'Рубрики' }).getByRole('button');
    if ((await rubrics.count()) > 1) {
      await rubrics.nth(1).click();
      await expect(page.getByText(/^Найдено статей: \d+$/)).toBeVisible();
    }
    await page.locator('.card-link').first().click();
    await expect(page.getByText(/Следующая статья/)).toBeVisible();
    await expect(page.getByText(/Предыдущая статья/)).toBeVisible();
    await noHorizontalScroll(page);

    // 7. Profile household rename & account backup reminder badge
    await page.goto('./#/profile');
    await page.getByRole('button', { name: 'Переименовать' }).click();
    const nameDlg = page.getByRole('dialog');
    await nameDlg.getByLabel('Название').fill('Дом на Озёрной');
    await nameDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Дом на Озёрной' })).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/account');
    await expect(page.getByText('Копия ещё не сохранялась')).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('wave 6: home macros, recipe full share, editor active presets/BJU, history status/cart shortcut, settings look reset/budget per-day & about catalog counts work at 360 px', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. Home daily macro grams on hero
    await page.goto('./#/');
    await expect(page.locator('.hero').getByText(/^Б \d+ · Ж \d+ · У \d+ г$/)).toBeVisible();
    await noHorizontalScroll(page);

    // 2. Recipe full share to clipboard
    await page.goto('./#/recipes/borshch-s-govyadinoy');
    await page.getByRole('button', { name: 'Поделиться рецептом' }).click();
    await expect(page.getByText('Рецепт скопирован в буфер обмена')).toBeVisible();
    await noHorizontalScroll(page);

    // 3. RecipeEditor ingredient count, BJU share, active time preset & readiness hint
    await page.goto('./#/recipes/new');
    const picker = page.getByRole('combobox', { name: 'Добавить ингредиент' });
    await picker.click();
    await picker.fill('Картофель');
    await page.getByRole('option', { name: /Картофель/ }).first().click();
    await page.locator('input[aria-label^="Количество:"]').first().fill('400');
    await expect(page.getByRole('heading', { name: 'Ингредиенты (1)' })).toBeVisible();
    await expect(page.getByText(/^Баланс ккал Б\/Ж\/У: \d+% \/ \d+% \/ \d+%$/)).toBeVisible();
    const activeChip = page.getByRole('group', { name: 'Быстрый выбор активного времени' }).getByRole('button', { name: 'активно 10 мин' });
    await activeChip.click();
    await expect(activeChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/^Для сохранения:/)).toBeVisible();
    await noHorizontalScroll(page);

    // 4. MenuHistory ongoing status badge & 1-tap shopping shortcut
    await page.goto('./#/menu/history');
    await expect(page.getByText('Идёт сейчас', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Открыть покупки:/ }).first().click();
    await expect(page).toHaveURL(/#\/shopping$/);
    await noHorizontalScroll(page);

    // 5. Settings look reset & budget per-person/day estimate
    await page.goto('./#/settings/look');
    await page.getByRole('button', { name: /^Тёмная/ }).click();
    const resetLook = page.getByRole('button', { name: 'Сбросить оформление' });
    await expect(resetLook).toBeVisible();
    await resetLook.click();
    await expect(resetLook).toHaveCount(0);

    await page.goto('./#/settings/shopping');
    await page.getByRole('group', { name: 'Быстрый выбор бюджета' }).getByRole('button', { name: /^7[\s\u00a0]000 ₽$/ }).click();
    await expect(page.getByText(/^Ориентир: ≈ \d+.*₽ на человека в день/)).toBeVisible();
    await noHorizontalScroll(page);

    // 6. About live catalog totals
    await page.goto('./#/about');
    await expect(page.getByText(/В базе сейчас: [\d\s\u00a0]+ рецептов · [\d\s\u00a0]+ продуктов · [\d\s\u00a0]+ статей/)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('wave 7: profile BJU presets, start budget/taste reset, menu today jump/DishSheet macros/stepper, recipes AddToMenu context, shopping manual filter/source links & pantry recipes bridge work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. ProfilePage MemberSheet 1-tap macro presets & member badge
    await page.goto('./#/profile');
    await page.getByRole('button', { name: /^Изменить:/ }).first().click();
    const memberDlg = page.getByRole('dialog');
    await memberDlg.getByRole('button', { name: 'По цели калорий' }).click();
    await memberDlg.getByLabel('Цель, ккал в день').fill('2000');
    const macroPreset = memberDlg.getByRole('group', { name: 'Быстрый выбор БЖУ' }).getByRole('button', { name: '30/30/40 · баланс' });
    await macroPreset.click();
    await expect(macroPreset).toHaveAttribute('aria-pressed', 'true');
    await expect(memberDlg.getByText(/Из БЖУ: ≈/)).toBeVisible();
    await memberDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/Б 150 · Ж 67 · У 200 г/)).toBeVisible();
    await noHorizontalScroll(page);

    // 2. StartPage daily budget estimate & 1-tap taste reset
    await page.goto('./#/start?step=5');
    await page.locator('.chip.like').first().click();
    const resetTaste = page.getByRole('button', { name: 'Сбросить предпочтения' });
    await expect(resetTaste).toBeVisible();
    await resetTaste.click();
    await expect(resetTaste).toHaveCount(0);

    await page.goto('./#/start?step=7');
    await page.getByRole('group', { name: 'Быстрый выбор бюджета' }).getByRole('button', { name: /^7[\s\u00a0]000 ₽$/ }).click();
    await expect(page.getByText(/^Ориентир: ≈ \d+.*₽ на человека в день/)).toBeVisible();
    await noHorizontalScroll(page);

    // 3. MenuPage today jump, DishSheet nutrition readout & NewMenuSheet days stepper
    await page.goto('./#/menu');
    await page.getByRole('button', { name: 'Следующий день' }).click();
    const todayBtn = page.getByRole('button', { name: 'Сегодня', exact: true });
    await expect(todayBtn).toBeVisible();
    await todayBtn.click();
    await expect(todayBtn).toHaveCount(0);

    await page.getByRole('button', { name: 'Ещё', exact: true }).first().click();
    const dishDlg = page.getByRole('dialog');
    await expect(dishDlg.getByText(/^На 1 порцию: .* · Б [\d\s\u00a0]+ · Ж [\d\s\u00a0]+ · У [\d\s\u00a0]+ г/)).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Новое меню' }).click();
    const newMenuDlg = page.getByRole('dialog');
    await expect(newMenuDlg.getByRole('button', { name: 'Увеличить: Дней в меню' })).toBeVisible();
    await page.keyboard.press('Escape');
    await noHorizontalScroll(page);

    // 4. RecipesPage AddToMenuSheet scheduled slot context
    await page.goto('./#/recipes');
    await page.getByRole('button', { name: 'В меню', exact: true }).first().click();
    await expect(page.getByRole('dialog').getByText(/^(Уже в приёме:|Сейчас приём пустой)/)).toBeVisible();
    await page.keyboard.press('Escape');
    await noHorizontalScroll(page);

    // 5. ShoppingPage manual filter chip & clickable source recipe link in detail sheet
    await page.goto('./#/shopping');
    await page.getByLabel('Добавить свою строку').fill('Салфетки');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const manualChip = page.getByRole('button', { name: 'Свои (1)' });
    await expect(manualChip).toBeVisible();
    await manualChip.click();
    await expect(manualChip).toHaveAttribute('aria-pressed', 'true');
    await manualChip.click();

    await page.locator('.shop-line:not(:has-text("своё")) button').first().click();
    const itemDlg = page.getByRole('dialog');
    await expect(itemDlg.getByText('Для каких блюд')).toBeVisible();
    await expect(itemDlg.locator('a[href*="#/recipes/"]').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await noHorizontalScroll(page);

    // 6. PantryPage recipes-from-pantry header CTA & per-product recipes link inside PantrySheet
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const pantryDlg = page.getByRole('dialog');
    const pantryPicker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await pantryPicker.click();
    await pantryPicker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await expect(pantryDlg.getByRole('link', { name: 'Рецепты с продуктом' })).toBeVisible();
    await pantryDlg.getByRole('group', { name: 'Быстрый выбор количества' }).getByRole('button', { name: '500 г' }).click();
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('link', { name: 'Рецепты из остатков' })).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('wave 8: PriceSheet pack chips, CityChooser reset, Home BJU/water %, RecipePage check-at-home & structured AddToMenu, Favorites pantry badges/sort work at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    // 1. CityChooser clear + PriceSheet 1-tap package size chips
    await page.goto('./#/settings/shopping');
    await page.getByRole('group', { name: 'Популярные города' }).getByRole('button', { name: 'Москва', exact: true }).click();
    await expect(page.getByText('Москва, Москва')).toBeVisible();
    await page.getByRole('button', { name: 'Сбросить город' }).click();
    await expect(page.getByText('Москва, Москва')).toHaveCount(0);

    await page.getByRole('button', { name: 'Цена', exact: true }).click();
    const priceDlg = page.getByRole('dialog');
    const pricePicker = priceDlg.getByRole('combobox', { name: 'Продукт' });
    await pricePicker.click();
    await pricePicker.fill('Картофель');
    await priceDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await priceDlg.getByLabel('Цена, ₽').fill('90');
    const packChip = priceDlg.getByRole('group', { name: 'Быстрый выбор упаковки' }).getByRole('button', { name: '500 г' });
    await packChip.click();
    await expect(packChip).toHaveAttribute('aria-pressed', 'true');
    await expect(priceDlg.getByText(/≈ 180 ₽ за 1 кг/)).toBeVisible();
    await priceDlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('90 ₽ за 500 г')).toBeVisible();
    await noHorizontalScroll(page);

    // 2. HomePage daily macro % share & water goal %
    await page.goto('./#/');
    await expect(page.locator('.hero').getByText(/^Б\/Ж\/У \d+\/\d+\/\d+%$/)).toBeVisible();
    await page.getByRole('button', { name: 'Добавить 250 мл воды' }).click();
    await expect(page.getByText(/цель 2 л \(13%\)/)).toBeVisible();
    await noHorizontalScroll(page);

    // 3. Pantry -> RecipePage «Отметить что дома» & structured AddToMenuSheet -> FavoritesPage pantry sort
    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const pantryDlg = page.getByRole('dialog');
    const pantryPicker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await pantryPicker.click();
    await pantryPicker.fill('Картофель');
    await pantryDlg.getByRole('option', { name: /Картофель/ }).first().click();
    await pantryDlg.getByLabel('Количество').fill('1500');
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await page.goto('./#/recipes?pantry=1&sort=pantry');
    await expect(page.locator('.recipe-card .badge').first()).toBeVisible();
    await page.locator('.recipe-card h3').first().click();

    const checkHomeBtn = page.getByRole('button', { name: /^Отметить что дома \(\d+\)$/ });
    await expect(checkHomeBtn).toBeVisible();
    await checkHomeBtn.click();
    await expect(page.getByText(/^Собрано \d+\//)).toBeVisible();
    await expect(checkHomeBtn).toHaveCount(0);

    await page.getByRole('button', { name: 'В меню', exact: true }).click();
    const addDlg = page.getByRole('dialog');
    await expect(addDlg.getByText('День', { exact: true })).toBeVisible();
    await expect(addDlg.getByText('Приём пищи', { exact: true })).toBeVisible();
    await expect(addDlg.getByText(/^(Уже в приёме:|Сейчас приём пустой)/)).toBeVisible();
    await addDlg.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.getByText(/добавлено в меню/)).toBeVisible();

    await page.getByRole('button', { name: 'В избранное', exact: true }).click();
    await expect(page.getByRole('button', { name: 'В избранном', exact: true })).toBeVisible();
    await page.goto('./#/recipes');
    await page.locator('.recipe-card button[aria-label^="В избранное:"]').first().click();
    await expect(page.locator('.recipe-card button[aria-label^="Убрать из избранного:"]')).toHaveCount(1);

    await page.goto('./#/favorites');
    await expect(page.locator('.recipe-card .badge').first()).toBeVisible();
    await page.getByLabel('Сортировка избранного').selectOption('pantry');
    await expect(page.locator('.recipe-card').first().locator('.badge')).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('visual redesign: Midnight OLED Cockpit layout, Concentric HUD, cmdbar navigation & quick look controls work on mobile & desktop', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('./');
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(9, 11, 14)');
    await expect(page.locator('.landing-stats .landing-stat-pill').first()).toBeVisible();
    await expect(page.locator('.landing-flow .landing-step')).toHaveCount(3);
    await expect(page.locator('.landing-mockup .hud-ring-svg')).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/about');
    await expect(page.locator('.about-metrics .about-metric')).toHaveCount(3);
    await noHorizontalScroll(page);

    await onboard(page);
    await page.goto('./#/recipes');
    await expect(page.locator('.recipe-card .recipe-cover-tag').first()).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/settings/look');
    const paletteGroup = page.getByRole('group', { name: 'Выбор палитры' });
    const berryBtn = paletteGroup.getByRole('button', { name: /^Малина и индиго/ });
    await berryBtn.click();
    await expect(berryBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'berry');

    await page.getByRole('switch', { name: /Крупный текст/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'berry');
    await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
    await noHorizontalScroll(page);

    await page.goto('./#/');
    await expect(page.locator('.hero .hero-meal-row').first()).toBeVisible();
    await expect(page.locator('.hero .hero-hud .hud-ring-svg')).toBeVisible();
    await expect(page.locator('.hero .hero-hud .bju-stack')).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/menu');
    await noHorizontalScroll(page);

    // Desktop floating top command bar 1-click palette & light/dark toggle syncs with html attrs and Settings
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./#/settings/look');
    const cmdbar = page.locator('.cmdbar');
    await expect(cmdbar).toBeVisible();
    await expect(cmdbar.locator('.cmdbar-nav .cmd-pill').first()).toBeVisible();
    const studio = cmdbar.locator('.studio-controls');
    await expect(studio).toBeVisible();
    await studio.getByRole('button', { name: 'Палитра: Цитрус' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'terracotta');
    await studio.getByRole('button', { name: /^Включить светлую тему$/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await noHorizontalScroll(page);

    const resetLook = page.getByRole('button', { name: 'Сбросить оформление' });
    await resetLook.click();
    await expect(resetLook).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-palette', /.+/);
    await expect(page.locator('html')).not.toHaveAttribute('data-text', /.+/);
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  });
});

test.describe('published prices', () => {
  // page.route() does not see requests a service worker makes; the worker takes the page over at once
  // (clientsClaim), so it is blocked here to serve the mocked price files. Offline use has its own test.
  test.use({ serviceWorkers: 'block' });

  test('published Rosstat prices for the chosen city appear as estimates (prices)', async ({ page }) => {
    const entry = (product_id: string, price_kop: number) => ({
      product_id,
      price_kop,
      package_size: 1,
      package_unit: 'kg',
      currency: 'RUB',
      date: '2026-09-30',
      source: 'Росстат, средние потребительские цены, 09.2026',
      kind: 'rosstat',
      loose: true,
    });
    const requested: string[] = [];
    await page.route('**/data/prices/**', async (route) => {
      const url = route.request().url();
      requested.push(url);
      if (url.endsWith('/index.json')) {
        return route.fulfill({
          json: {
            files: { 'region:Республика Татарстан': 'tat.json' },
            status: { sources: { rosstat: { ok: true, period: '2026-09', updated_at: '2026-10-16T00:00:00+00:00' }, pyaterochka: { collected: false, reason: 'Сайт недоступен из сети GitHub Actions.' } } },
          },
        });
      }
      if (url.endsWith('/tat.json')) return route.fulfill({ json: { entries: [entry('potato', 4550), entry('onion', 3990), entry('carrot', 4200)] } });
      return route.fulfill({ status: 404, body: '' });
    });
    await onboard(page);
    await page.goto('./#/settings/shopping');
    await page.getByPlaceholder('Или найдите город вручную').fill('Казань');
    await page.getByRole('button', { name: /^Казань/ }).first().click();
    await page.getByText('Откуда цены').click();
    await expect(page.getByText('период 2026-09')).toBeVisible();
    await expect(page.getByText('Сайт недоступен из сети GitHub Actions.')).toBeVisible();
    await page.goto('./#/shopping');
    await expect(page.getByText('часть цен — средние Росстата (оценка)')).toBeVisible();
    // Only file names were requested — no profile data in the URL.
    expect(requested.every((u) => /\/data\/prices\/(index|tat)\.json$/.test(u))).toBe(true);
  });

  test('a city chosen in the questionnaire gives prices on the first shopping list (prices)', async ({ page }) => {
    await page.route('**/data/prices/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/index.json')) return route.fulfill({ json: { files: { 'region:Республика Татарстан': 'tat.json' }, status: null } });
      if (url.endsWith('/tat.json')) {
        const entry = (product_id: string, price_kop: number) => ({ product_id, price_kop, package_size: 1, package_unit: 'kg', currency: 'RUB', date: '2026-09-30', source: 'Росстат, 09.2026', kind: 'rosstat', loose: true });
        return route.fulfill({ json: { entries: [entry('potato', 4550), entry('onion', 3990), entry('carrot', 4200)] } });
      }
      return route.fulfill({ status: 404, body: '' });
    });
    await page.goto('./');
    await page.getByRole('link', { name: 'Составить меню бесплатно' }).first().click();
    await walkQuestionnaire(page, {
      'Где покупаете продукты?': async () => {
        await page.getByPlaceholder('Или найдите город вручную').fill('Казань');
        await page.getByRole('button', { name: /^Казань/ }).first().click();
        await expect(page.getByText('Казань, Республика Татарстан')).toBeVisible();
      },
    });
    await expect(page.getByText('Казань, любой магазин')).toBeVisible();
    await page.getByRole('button', { name: 'Составить меню' }).click();
    await page.waitForURL(/#\/menu/);
    await page.goto('./#/shopping');
    await expect(page.getByText('часть цен — средние Росстата (оценка)')).toBeVisible();
    await expect(page.getByText('Сколько это стоит?')).toHaveCount(0);
  });

  test('without any price the shopping list offers to choose a city right there (prices)', async ({ page }) => {
    await page.route('**/data/prices/**', (route) => route.fulfill({ status: 404, body: '' }));
    await onboard(page);
    await page.goto('./#/shopping');
    await expect(page.getByText('Сколько это стоит?')).toBeVisible();
    await page.getByRole('button', { name: 'Выбрать город' }).click();
    await page.getByRole('dialog').getByPlaceholder('Или найдите город вручную').fill('Казань');
    await page.getByRole('dialog').getByRole('button', { name: /^Казань/ }).first().click();
    await expect(page.getByRole('dialog').getByText('Казань, Республика Татарстан')).toBeVisible();
  });

  test('shopping search, manual department, inline price & pantry quick steppers work at 360 px', async ({ page }) => {
    await page.route('**/data/prices/**', (route) => route.fulfill({ status: 404, body: '' }));
    await page.setViewportSize({ width: 360, height: 780 });
    await onboard(page);

    await page.goto('./#/shopping');
    await page.getByLabel('Добавить свою строку').fill('Бумажные салфетки');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(page.locator('summary.shop-dept-summary', { hasText: 'Хозтовары' })).toBeVisible();
    await expect(page.getByText('Бумажные салфетки')).toBeVisible();

    await page.getByLabel('Поиск по списку покупок').fill('салфет');
    await expect(page.getByText('Бумажные салфетки')).toBeVisible();
    await page.getByRole('button', { name: 'Очистить поиск' }).click();

    await page.getByRole('button', { name: 'Свернуть отделы' }).click();
    await expect(page.getByRole('button', { name: 'Развернуть отделы' })).toBeVisible();
    await page.getByRole('button', { name: 'Развернуть отделы' }).click();

    await page.getByRole('button', { name: 'Ввести цену' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Цена, ₽').fill('120');
    const sizeField = dlg.getByLabel(/Размер упаковки|Цена за/);
    if (!(await sizeField.inputValue())) await sizeField.fill('1000');
    await dlg.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('На кассе (упаковки)')).toBeVisible();
    await noHorizontalScroll(page);

    await page.goto('./#/pantry');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const pantryDlg = page.getByRole('dialog');
    const picker = pantryDlg.getByRole('combobox', { name: 'Продукт' });
    await picker.click();
    await picker.fill('Молоко');
    await pantryDlg.getByRole('option', { name: /Молоко/ }).first().click();
    await pantryDlg.getByLabel('Количество').fill('500');
    await pantryDlg.getByLabel('Годен до (необязательно)').fill('2020-01-01');
    await pantryDlg.getByRole('button', { name: 'Сохранить' }).click();

    await expect(page.getByText(/Просрочено: 1/)).toBeVisible();
    await page.getByRole('button', { name: /^Увеличить количество:/ }).first().click();
    await expect(page.getByText(/600\s*мл|0,6\s*л/)).toBeVisible();
    await page.getByRole('button', { name: /Истекает и просрочено/ }).click();
    await expect(page.locator('.pantry-line')).toHaveCount(1);
    await page.getByLabel('Поиск по остаткам').fill('молок');
    await expect(page.locator('.pantry-line')).toHaveCount(1);
    await page.getByRole('button', { name: 'Убрать просроченное' }).click();
    await expect(page.getByRole('heading', { name: 'Пока пусто' })).toBeVisible();
    await noHorizontalScroll(page);
  });
});
