<div align="center">

<img src="public/pineapple-mascot.svg" alt="Ананасик — талисман LibreTranslate" width="150"/>

# 🍍 Ананасик — LibreTranslate

### Твой переводчик. Переводим вместе.

**Русскоязычный веб-клиент собственного сервера LibreTranslate с моделями Argos Translate.**

<img src="docs/branding/banner.svg" alt="Ананасик — Переводим вместе" width="100%"/>

[Открыть переводчик](https://libretranslate.ludmilaharitonova721.workers.dev) · [Исходный код](https://github.com/Lina1209/LibreTranslate-)

</div>

---

## ✨ О проекте

Ананасик — дружелюбный талисман нашего переводчика. Приложение подключается к собственному серверу LibreTranslate через защищённый серверный канал: пользователю не нужно вводить адрес движка или API-ключ.

Перевод выполняется установленными на нашем сервере моделями **Argos Translate**. Список языков и направлений приложение получает непосредственно от движка.

## 🧩 Возможности

- Перевод текста и автоматическое определение языка.
- Получение актуального списка языков с сервера.
- Перевод документов: PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, EPUB, HTML, TXT, MD, CSV, JSON, SRT и VTT.
- Сохранение результата в исходном формате документа.
- Защищённое соединение между клиентом и собственным движком.
- Интерфейс на русском языке и фирменный талисман Ананасик.

## 🌍 Языки

Сейчас движок предоставляет 12 языков: английский, русский, испанский, французский, немецкий, португальский, китайский, турецкий, арабский, хинди, украинский и кыргызский.

Точный список доступных направлений определяется установленными моделями и проверяется через API движка.

### 🇰🇿 Казахский язык — в разработке

Мы отдельно исследуем подключение моделей kazRush для направлений казахский ↔ русский. Это не пакет Argos, поэтому казахский нельзя безопасно добавить простым изменением списка языков.

Файл весов каждой опубликованной модели kazRush занимает около 788 MB; конфигурация указывает float32. Бесплатный Render Web Service располагает 512 MB RAM, поэтому исходная модель не помещается даже без учёта памяти самого приложения. Мы не будем запускать её на текущем сервисе. План проверки оптимизации: [docs/kazakh-model-assessment.md](docs/kazakh-model-assessment.md).

- [kazRush: казахский → русский](https://huggingface.co/deepvk/kazRush-kk-ru)
- [kazRush: русский → казахский](https://huggingface.co/deepvk/kazRush-ru-kk)

**Важно:** кыргызский (ky) и казахский (kk) — разные языки.

## 🖼️ Фирменные материалы

- Значок приложения: [public/app-icon.svg](public/app-icon.svg)
- Талисман: [public/pineapple-mascot.svg](public/pineapple-mascot.svg)
- Баннер проекта: [docs/branding/banner.svg](docs/branding/banner.svg)
- Анонс-постер: [docs/branding/announcement-poster.svg](docs/branding/announcement-poster.svg)

![Анонс-постер Ананасика](docs/branding/announcement-poster.svg)

## 🚀 Открыть приложение

[**Запустить Ананасик — LibreTranslate**](https://libretranslate.ludmilaharitonova721.workers.dev)

Первое обращение к бесплатному Render после простоя может занять некоторое время: сервису нужно проснуться и ответить на запрос.

## 🛠️ Технологии

- LibreTranslate
- Argos Translate
- React, TypeScript, Vite
- Cloudflare Workers
- Render (собственный движок)

## 💻 Локальный запуск клиента

Требуется Node.js 20 или новее.

```bash
npm ci
npm run dev
```

Для production-сборки:

```bash
npm run build
```

## 🧱 Структура движка

Docker-конфигурация находится в `engine/`. Текущий Render-сервис использует Docker context `engine`, файл `engine/Dockerfile` и порт `10000`.

Подробности — в [engine/README.md](engine/README.md).

## 🏷️ GitHub Topics

Рекомендуемые темы репозитория:

`libretranslate` · `translation` · `translator` · `argos-translate` · `machine-translation` · `react` · `typescript` · `cloudflare-workers` · `render` · `kazakh-language` · `russian-language` · `pineapple`

## 📣 Анонс

**Знакомьтесь: Ананасик 🍍 — наш маленький помощник в большом мире языков!**

Мы создаём собственный переводчик на базе LibreTranslate и Argos Translate. Он умеет переводить тексты и документы, определять язык и получать доступные языковые направления прямо с нашего сервера. Следующая цель — аккуратно добавить перевод между русским и казахским языками, не нарушая работу уже подключённых языков.

**Переводим вместе!**

---

<div align="center">

**Ананасик — талисман LibreTranslate**

*Lina1209 Mirror Studio · Переводим вместе 🍍*

</div>
