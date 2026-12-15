# JustGenius - карта проекта для агентов

Читать до первой правки. Это десктоп-программа (локальный ИИ-хаб), а не сайт.
Витрина - отдельный сайт justgenius.ru (запущен, отдельный приватный репозиторий).

## Что это

JustGenius - бесплатная (MIT) десктоп-программа для работы со всеми типами моделей
через свои ключи (BYOK): чат, картинки, видео, музыка, речь. Без регистрации, без
облака. Каталог моделей PlusVibe и инструменты Bratuha подтягиваются как данные;
формы параметров строятся по их схемам.

Виденье и границы продукта - `docs/VISION.md`. Текущее состояние - `STATUS.md`.

## Стек и структура

- **Electron 43** (Node 24 внутри: встроенный `fetch`, `node:sqlite`, `safeStorage`),
  главный процесс - ESM (`electron/*.js`).
- **Интерфейс**: React 19 + TypeScript + Vite (`src/`). Стили - `src/styles.css`
  (без CSS-фреймворков). Иконки - свои SVG в `src/icons.tsx`.
- **Хранение**: SQLite в папке данных (`%APPDATA%/JustGenius`), файлы результатов -
  `files/<jobId>/`; ключи - в таблице `providers.key_enc`, зашифрованы `safeStorage`.
- **IPC**: `electron/preload.cjs` отдаёт `window.jg` (см. `src/api.ts`). Ключи наружу
  не отдаются - только `hasKey` и результат проверки.

```
electron/
  main.js       окно, протокол jg:// (раздача файлов результатов), запуск
  preload.cjs   contextBridge window.jg
  db.js         SQLite: settings, providers, chats, messages, jobs, assets
  crypto.js     encryptSecret/decryptSecret (safeStorage)
  jobs.js       очередь: submit -> poll -> download -> assets; переживает рестарт
  ipc.js        обработчики IPC, кэши каталогов/схем/моделей
  providers/
    openai.js   OpenAI-совместимый чат (SSE-стрим) и /models
    plusvibe.js каталог (публичный), price, generate, jobs, download
    bratuha.js  tools, schema, estimate, operations, collectUrls
src/
  App.tsx       сайдбар + переключение страниц
  pages/        ChatPage, GeneratePage, ShelfPage, SettingsPage
  components/   SchemaForm (поля по JSON Schema с x-bratuha-show-if), MediaPreview
  theme.ts      темы light (по умолчанию) / dark / system, localStorage
  styles.css    переменные CSS: светлая палитра в :root, тёмная в [data-theme='dark']
build/          icon-source.png -> make-icon.py -> icon.png, icon.ico, icons/*
scripts/
  dev.mjs       Vite + Electron
  smoke.mjs     дымовой прогон по CDP (--live, --gen)
  make-icon.py  иконки приложения и favicon-набор витрины из build/icon-source.png
tests/          node --test, только чистые функции провайдеров
```

## Команды

```bash
npm run dev        # разработка (Vite + Electron)
npm test           # юнит-тесты
npm run check      # тесты + сборка интерфейса
npm run build      # установщик Windows в release/
npm run build:dir  # распакованная сборка
```

Проверка после изменений: `npm run check`, затем дымовой прогон
`node scripts/smoke.mjs` (интерфейс). С ключами в переменных окружения
(`PLUSVIBE_API_KEY`, `BRATUHA_API_KEY`, `DEEPSEEK_API_KEY`) -
`node scripts/smoke.mjs --live` (провайдеры, каталоги, чат). Флаг `--gen` тратит
~0.6 ₽ (картинка PlusVibe + речь Bratuha).

## Правила и грабли

1. **Ключи - только в main-процессе.** Не добавлять IPC, возвращающий ключ в renderer.
2. **Каталоги и схемы - данные.** Не хардкодить модели/инструменты в интерфейсе: новые
   модели должны появляться из `catalog:plusvibe` / `bratuha:tools` без правок кода.
   Единственное исключение - пресеты провайдеров и их base URL в `db.js`.
3. **Bratuha: операция не идемпотентна.** `POST /operations` повторно списывает деньги.
   Поэтому `Idempotency-Key` = id задачи, а после рестарта задача продолжает опрос по
   `provider_job_id`, не отправляясь заново (`jobs.js`).
4. **Опрос Bratuha - не чаще 1 раза в секунду** (в `jobs.js` интервал 2.5 с, у
   PlusVibe 2 с).
5. **PlusVibe: суффикс адреса = канал и цена** (`gpt-image-2:network` 0.53 ₽ против
   `gpt-image-2` 4 ₽). В `model` уходит именно `addressAs` варианта.
6. **Типы параметров PlusVibe**: enum-значения строки (`"1K"`, `"5"`), bool - строки
   `"true"/"false"`; числа отправляются числами. См. `coerceOpts` и `buildPvOpts`.
7. **Файлы результатов отдаются интерфейсу по протоколу `jg://asset/<jobId>/<file>`.**
   Не открывать путь наружу без проверки, что он внутри `filesDir`.
8. **Windows-установщик не подписан** (решение владельца). SmartScreen предупреждает.
9. **Ничего внутреннего в публичный репозиторий**: это открытый код (MIT). Никаких
   личных путей, ключей, адресов инфраструктуры, имён внутренних сайтов. Перед push
   проверить дифф на секреты и личные данные.
10. **Frontmatter и тексты**: длинное тире в текстах интерфейса и документов не
    используем, ставим дефис.
11. **Коммит - в конце сессии, после одобрения владельцем** (общее правило).

## Провайдеры и API

- **PlusVibe** (`plusvibeapi.ru`): публичный каталог `GET /api/media-catalog`, цена
  `POST /api/media/price`, генерация `POST /api/media/generate` (в теле `max_price_rub`),
  опрос `GET /api/media/jobs/{id}`. Суффикс в адресе модели = канал/цена
  (`gpt-image-2:network` дешевле в разы).
- **Bratuha** (`bratuha.ru/api/v1`): `GET /tools`, `GET /tools/{slug}/schema`,
  `POST /operations/estimate`, `POST /operations` (`Idempotency-Key`, `max_price`),
  `GET /operations/{id}`; чат - OpenAI-совместимый `POST /chat/completions`,
  модели - `GET /models`. Схемы полей используют `x-bratuha-show-if` и
  `x-bratuha-option-labels` - их разбирает `SchemaForm.tsx`.
- **DeepSeek** и любой **OpenAI-совместимый** - `GET /models`, `POST /chat/completions`
  со стримом (`electron/providers/openai.js`).
