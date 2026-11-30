# Тестовый HTTPS-стенд Дорожного монитора

Для бесплатного публичного демостенда используйте [Render и Neon](./render.md). Приведённый ниже вариант Docker Compose подходит для своего сервера.

Понадобятся Linux-сервер с Docker Compose, постоянное место для PostgreSQL и имя API в DNS. Направьте записи DNS на сервер и откройте входящие порты 80 и 443. Caddy получает и обновляет публичный TLS-сертификат, том `caddy-data` сохраняет его между перезапусками. [Условия автоматического HTTPS](https://caddyserver.com/docs/automatic-https#overview)

1. Скопируйте `deploy/.env.example` в `deploy/.env` на сервере. Укажите домен в `API_DOMAIN`, создайте независимые `DB_PASSWORD` и `JWT_SECRET` командой `openssl rand -hex 32` для каждого значения. Для начального администратора задайте `ADMIN_EMAIL` и уникальный `ADMIN_PASSWORD` от 12 символов. Храните `.env` на сервере с ограниченным доступом.
2. Из каталога `deploy` выполните `docker compose up --build --detach --wait`. Сервис миграции дождётся PostgreSQL, применит миграции и подготовит справочники. После первого входа администратора создайте нужные тестовые аккаунты через приложение. `ADMIN_PASSWORD` используется при первом создании аккаунта. Изменение переменной не меняет существующий пароль.
3. Проверьте `curl --fail https://ваш-домен/health`. Порт PostgreSQL и порт Node.js остаются внутри Compose. Для сборки Android задайте `EXPO_PUBLIC_API_URL=https://ваш-домен`. При использовании Compose параметр `TRUST_SINGLE_PROXY` рассчитан на единственный прокси Caddy.
4. Перед обновлением сохраните копию БД командой `docker compose exec -T db pg_dump -U road_monitor -d road_monitor -Fc > road-monitor.dump` на сервере. Затем выполните `docker compose build migrate`, `docker compose run --rm migrate`, `docker compose up --detach --wait --force-recreate api caddy` и повторите проверку `/health`. Перед изменением конфигурации рабочей базы проверьте команду восстановления на отдельной базе.

## Проверка push

Привяжите Android-пакет `ru.bebrakaa.roadmonitor` к проекту Firebase и настройте FCM v1 в Expo. Соберите APK с `ROAD_MONITOR_GOOGLE_SERVICES_FILE`, `EXPO_PUBLIC_EAS_PROJECT_ID` и HTTPS-адресом API. Включите `PUSH_ENABLED=1` на сервере. Если проект Expo требует авторизации отправки, добавьте `EXPO_PUSH_ACCESS_TOKEN` только на сервере. [Руководство Expo](https://docs.expo.dev/push-notifications/push-notifications-setup/)

В профиле тестового жителя включите уведомления, сверните приложение, затем измените статус его заявки в другом сеансе. Откройте уведомление и проверьте номер карточки. Повторите проверку для просроченного наряда с подписанным инспектором или подрядчиком. Для контроля отключите уведомления и выполните ещё один переход статуса. Сохраните время, номер заявки и результат каждого сценария в протоколе.

## Выпускной APK для GitHub Releases

После запуска публичного API соберите клиент с его HTTPS-адресом, настройками Expo и `google-services.json`. Переменная `ROAD_MONITOR_LOCAL_BUILD` должна отсутствовать, чтобы сборка запрещала незашифрованный трафик. В каталоге `app` выполните `npm ci` и `npx expo prebuild --platform android --no-install` с этими настройками. Используйте ту же среду при сборке Gradle, чтобы адрес API и идентификатор Expo попали в JavaScript.

В Android Studio откройте `app/android` и выберите **Build → Generate Signed Bundle / APK → APK → release**. Укажите собственное хранилище ключей и сохраните его отдельно от репозитория. Перед публикацией проверьте сертификат командой `apksigner verify --verbose --print-certs app-release.apk` и пройдите [приёмку выпускной сборки](../project/testing.md#приёмка-выпускного-apk). После приёмки прикрепите этот APK к релизу GitHub и внесите ссылку на релиз в протокол.

## Журнал доступности

Внешний наблюдатель с Node.js 22 выполняет команду раз в пять минут и дописывает stdout в журнал JSONL. Разместите наблюдателя отдельно от API. Код возврата `1` означает сбой, строка журнала при этом сохраняется.

```sh
node project/availability.mjs probe https://api.example.test/health >> availability.jsonl
node project/availability.mjs month availability.jsonl 2026-12
```

`/health` проверяет доступность API и соединение с PostgreSQL. При сбое БД возвращается HTTP 503. Итог строится за календарный месяц UTC. Пропущенные пятиминутные интервалы показываются отдельно. Подтверждение порога 99% появляется только после окончания месяца с полным журналом. Тест GitHub Actions использует контейнеры и локальный доверенный сертификат для проверки запуска, входа и восстановления БД. Доступность публичного API проверяется отдельным внешним наблюдением.
