# Бесплатный HTTPS-стенд на Render и Neon

Render запускает API из существующего Dockerfile и выдаёт адрес `https://<имя>.onrender.com` с сертификатом. PostgreSQL работает отдельно в Neon. Схема и начальные справочники применяются при запуске сервиса. Данные для демонстрации создаются в новой базе. [Бесплатные сервисы Render](https://render.com/docs/free) · [Тариф Neon](https://neon.com/pricing)

## Создать базу и подключить репозиторий

1. В [Neon Console](https://console.neon.tech/) создайте проект `road-monitor-demo` на плане Free. Выберите регион Frankfurt, если он доступен. Откройте **Connect**, отключите **Connection pooling** и скопируйте строку **Direct connection** с `sslmode=require`. Миграции используют это прямое подключение. [Подключение к Neon](https://neon.com/docs/connect/choose-connection)
2. В [Render Dashboard](https://dashboard.render.com/) откройте **New → Blueprint**. Подключите GitHub и выберите репозиторий `bebrakaa/mobile_project`, ветку `main` и файл `render.yaml`. В предпросмотре должен быть один Web Service на плане **Free**. [Создание Blueprint](https://render.com/docs/infrastructure-as-code)
3. Введите значения в форму Render. `DATABASE_URL` — строка из Neon, `ADMIN_EMAIL` — адрес администратора демостенда, `ADMIN_PASSWORD` — уникальный пароль длиной от 12 символов и до 72 байт. `JWT_SECRET` генерирует Render. Пароли и строку подключения вводите только в настройках Render.
4. Нажмите **Deploy Blueprint**. В логах первого запуска проверьте успешное применение миграций и запуск API. Скопируйте адрес `https://<имя>.onrender.com` со страницы сервиса. Откройте `https://<имя>.onrender.com/health`: после запуска ожидается HTTP 200 и `{"status":"ok"}`.

Если Blueprint уже создан, добавьте недостающие переменные в **Web Service → Environment**. После сохранения синхронизируйте Blueprint с веткой `main`, чтобы сервис использовал актуальную команду запуска. [Переменные Render](https://render.com/docs/configure-environment-variables)

## Приёмка

1. Проверьте вход администратора и доступ к защищённому API. Через интерфейс администратора создайте отдельные аккаунты для демонстрации. При сборке APK задайте `EXPO_PUBLIC_API_URL` равным адресу сервиса без `/health`. [Сборка и приёмка APK](./README.md#выпускной-apk-для-github-releases)
2. Для отдельной демонстрации push включите `PUSH_ENABLED=1` в **Render → Environment** и перезапустите сервис. Если Expo требует авторизацию отправки, добавьте `EXPO_PUSH_ACCESS_TOKEN`. После демонстрации верните флаг в `0`: фоновый обработчик периодически обращается к PostgreSQL и расходует лимит Neon.

На бесплатном плане Render засыпает через 15 минут без входящего трафика. Первый запрос после простоя может занять около минуты. Перед демонстрацией дождитесь ответа `/health`. Push-обработчик работает, пока активен процесс API. Замеры на таком стенде отражают его фактические ограничения. [Ограничения бесплатного Render](https://render.com/docs/free#free-web-services)
