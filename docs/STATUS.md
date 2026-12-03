# Статус проекта

Обновлено: 2026-12-03. Опубликована версия 0.2.8: сквозной аудит и исправления движка (TS и Python), API, гостевого хранилища, интерфейса, экспорта PDF, Android-приложения и CI/сборщиков. Предыдущие: 0.2.7 — пищевая ценность ещё 28 продуктов из шведской Livsmedelsdatabasen; 0.2.6 — витамин A учитывается при подборе меню; 0.2.5 — экран «Готовка», город в анкете, новые настройки, пищевая ценность из USDA (список — `CHANGELOG.md`).

## Готово (создано и проверено в облачной среде разработки)

| Область | Состояние |
| --- | --- |
| Движок (TS + Python) | Генератор, КБЖУ, единицы, ограничения, покупки, отчёт, витамины, энергия; типы питания, острота, лимит времени в выходные, кухни, любимые продукты, режим «Больше белка». Паритет: 10 сценариев + примитивы, результаты Python совпадают с TS. |
| Backend | Django 5.2 LTS + DRF, PostgreSQL 16: аккаунты, семьи и роли, меню, покупки, остатки, цены, вода, привычки, импорт гостя, экспорт и удаление аккаунта, админка с импортом, OpenAPI. Стартовые данные загружаются идемпотентно и не перезаписывают исправления администратора. |
| Frontend | React 19 PWA: анкета перед первым меню (8 шагов), все экраны основного сценария, гостевой режим (IndexedDB), аккаунт, экспорт PDF/XLSX, JSON-копия гостя, офлайн. Светлая тема «Свежая зелень и манго», тёмная «Глубокий чёрный», анимации, раскладка от 360 px до 4K, CSP. |
| Инфраструктура | Docker-образы API и web, Compose (dev и production с Caddy), nginx с CSP. Workflows CI, CodeQL, Pages, Android, Photos, Prices, Release (Sigstore). Actions закреплены по SHA, аудит зависимостей в CI (`npm audit`, `pip-audit`). Dependabot отключён по решению владельца: зависимости обновляются вручную. |
| Android | APK (Capacitor 8) с проверяемым автообновлением из GitHub Releases, отменой загрузки обновления и закрытием модальных листов кнопкой «Назад»; сборка, unit-тесты и смоук-тест на эмуляторе Android 14 проходят в GitHub Actions. Подробности — `docs/ANDROID.md`. |
| Каталог | 1000 рецептов в 8 категориях (завтраки, супы, вторые блюда, салаты, перекусы, десерты, выпечка, напитки) с граммовками, шагами, альтернативными способами готовки, кухней, остротой и пометкой «детям»; 445 продуктов: у 338 пищевая ценность из USDA FoodData Central (SR Legacy), у 28 — из шведской Livsmedelsdatabasen (CC BY 4.0), у 79 — оценки разработчика с пометкой в интерфейсе. Источники — `scripts/catalog/sources`, сборщик проверяется в CI. |
| Цены | Workflow Prices, данные в `shared/data/prices` (еженедельный сбор на `main`): Росстат — средние цены по регионам и городам; «Магнит» — каталог сайта для магазина по умолчанию; METRO — единая цена интернет-магазина (разметка schema.org на страницах товаров) с проверкой по городам. Сбой одного источника помечает неудачным только его. Лента, Ашан и Монетка закрыты проверкой браузера (Qrator), Пятёрочка, Перекрёсток, Дикси, О'Кей и другие недоступны из сети GitHub (403); причины публикуются в «Откуда цены». |
| Фото | 730 из 1000 рецептов с фото из Wikimedia Commons. Каждое проверено визуально; WebP 800 px и 400 px на сайте, автор, лицензия и ссылка на файл на странице рецепта. У остальных — рисованная обложка своей категории. Workflow Photos (перескачивает фото при смене выбора в `selection.json`). |
| Документация | README, SPEC (с решениями владельца), ARCHITECTURE, NUTRITION_RULES, NUTRIENTS, PRICES, PHOTOS, DEPLOYMENT, CHANGELOG. |

## Результаты проверок (актуально для 0.2.8)

| Проверка | Где | Результат |
| --- | --- | --- |
| ESLint, `tsc --noEmit` | CI | без ошибок |
| vitest (движок, анкета, ввод чисел, поиск, свои рецепты, хранилище гостя, цены, покупки, экспорт PDF/XLSX, логика обновления APK, план готовки, штуки в покупках на вес, проверки P0–P3) | CI | пройдено |
| ruff, ruff format, mypy, `pip-audit` (бэкенд и скрипты), `npm audit` | CI | без ошибок и известных уязвимостей |
| pytest на PostgreSQL 16 (API, доступ, движок, паритет 10 сценариев, каталог, фильтры, правило остроты, перенос гостя, границы API и проверки P0–P3) | CI | пройдено |
| Сборщики каталога, цен и фото (pytest сборщиков цен, фото, каталога; `scripts.catalog.build`) | CI | без ошибок |
| Справочные данные: нормы витаминов против текста МР 2.3.1.0253-21, `usda_values.json` против набора USDA SR Legacy, `livsmedel_values.json` против API Livsmedelsverket | workflow «Reference data» | совпадают |
| Playwright, гость: анкета → меню → покупки, замена, 360 px, клавиатура, офлайн, PDF/XLSX, приватность, CSP, нижние листы на телефоне, техника кухни, цены, город в анкете, настройки, «Готовка», автор и лицензия, «Покупки и цены» | CI | пройдено |
| Playwright, аккаунт: регистрация, меню на сервере, перенос гостя, выход | CI | пройдено |
| Docker: сборка образов, чистый старт, health, перезапуск с сохранением БД | CI | пройдено |
| Android: веб-сборка, debug и минифицированный release APK, unit-тесты обновления, проверка манифеста, запуск на эмуляторе Android 14 | CI | пройдено |
| CodeQL (TypeScript, Python, workflows) | CI | без открытых предупреждений |
| Подпись APK ключом из секретов | Release | проверена `apksigner` (схемы v2 и v3, сертификат `56ed3de0…6ad3`) при выпуске 0.2.8 |

## Опубликовано

| Что | Где | Как проверено |
| --- | --- | --- |
| Сайт, гостевой режим | https://lucky2356.github.io/Foodo/ | задание `verify` workflow Pages после каждой публикации на `main`: HTTPS 200 для главной, manifest, service worker, офлайн-страницы и фото; Playwright на опубликованном адресе; проверка версии `0.2.8` в браузере |
| Релиз 0.2.8 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.8 | `foodo-0.2.8.apk` (versionCode 208, versionName 0.2.8, пакет `io.github.lucky2356.foodo`), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS`; сертификат подписи `56ed3de0…6ad3`; аттестация SLSA provenance |
| Релиз 0.2.7 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.7 | `foodo-0.2.7.apk` (versionCode 207, versionName 0.2.7, пакет `io.github.lucky2356.foodo`), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS`; сертификат подписи `56ed3de0…6ad3`; аттестация SLSA provenance |
| Релиз 0.2.6 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.6 | `foodo-0.2.6.apk` (versionCode 206), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS`; сертификат подписи `56ed3de0…6ad3` |
| Релиз 0.2.5 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.5 | `foodo-0.2.5.apk` (versionCode 205), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS` |
| Релиз 0.2.4 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.4 | `foodo-0.2.4.apk` (versionCode 204), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS` |
| Релиз 0.2.3 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.3 | `foodo-0.2.3.apk` (versionCode 203), архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS` |
| Релиз 0.2.2 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.2 | `foodo-0.2.2.apk`, архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS` |
| Релиз 0.2.1 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.1 | `foodo-0.2.1.apk` (versionCode 201), архив сайта, `SHA256SUMS` |
| Релиз 0.2.0 | https://github.com/Lucky2356/Foodo/releases/tag/v0.2.0 | `foodo-0.2.0.apk`, архив сайта, `docker-compose.prod.yml`, `env.example`, `SHA256SUMS` |
| Релиз 0.1.0 | https://github.com/Lucky2356/Foodo/releases/tag/v0.1.0 | архив сайта, `docker-compose.prod.yml`, `SHA256SUMS` |
| Образы | `ghcr.io/lucky2356/foodo-api`, `ghcr.io/lucky2356/foodo-web` | публикуются с Sigstore-аттестациями в каждом релизе |

## Ограничения и блокеры

- **Пищевая ценность**: 79 из 445 продуктов — оценки разработчика (`verified: false`, помечены на странице рецепта).
- **Присутствие сетей по регионам** — по открытым данным, не сверено.
- **Сервер production** не развёрнут — отложен по решению владельца; инструкции в `docs/DEPLOYMENT.md`.

## Следующий шаг

Плановые задачи аудита (P0–P3) выполнены, релиз `v0.2.8` опубликован и проверен. Следующие задачи — по решению владельца (например, плановый сбор цен и фото или развёртывание production-сервера по `docs/DEPLOYMENT.md`).
