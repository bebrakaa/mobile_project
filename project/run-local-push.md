# Проверка push с локальным API на Windows

Для теста нужен Android с Google Play Services и интернетом. API и PostgreSQL работают на компьютере. Телефон обращается к API через `adb reverse` по USB или Wi-Fi, а уведомления получает через Expo и Firebase. Сборка выполняется локально в Gradle. [Требования Expo к устройству](https://docs.expo.dev/push-notifications/push-notifications-setup/#prerequisites)

## Настроить аккаунты

1. Зарегистрируйтесь в Expo. Из каталога `app` выполните `npx.cmd eas-cli@latest login` и `npx.cmd eas-cli@latest project:init`. Выберите свой аккаунт владельцем. Скопируйте **Project ID** из настроек проекта Expo. [Expo CLI](https://docs.expo.dev/eas/cli/#eas-projectinit)
2. В Firebase Console войдите через Google, создайте проект и добавьте Android-приложение с пакетом `ru.bebrakaa.roadmonitor`. Скачайте `google-services.json` и сохраните его на компьютере. [Регистрация Android-приложения](https://firebase.google.com/docs/android/setup#register-app)
3. В Firebase откройте **Project settings → Service accounts** и создайте JSON-ключ сервисного аккаунта. Если Android-идентификатор уже есть в Expo, откройте его в **Project settings → Credentials → Android**, затем **Service credentials → FCM V1 service account key**. Если веб-мастер создания идентификатора запрашивает ключ подписи APK, выйдите из мастера. В каталоге `app` выполните `npx.cmd eas-cli@latest credentials -p android`, выберите профиль `production`, затем **Google Service Account → Manage your Google Service Account Key for Push Notifications (FCM V1)**. Загрузите ключ в настройках FCM. Профиль нужен для меню учётных данных, сборка APK выполняется локально. Храните JSON с приватным ключом отдельно от исходников. [Подключение FCM v1](https://docs.expo.dev/push-notifications/fcm-credentials/)

## Запустить локальные проверки

Из корня репозитория в PowerShell запустите API. Команда использует отдельную базу `.local/push-api` и локальный порт API 4000. Закройте прежний экземпляр локального API перед запуском. Если для отправки в проекте Expo включена авторизация, задайте `EXPO_PUSH_ACCESS_TOKEN` в окружении этого терминала.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\project\start-local-api.ps1 -PostgresBin 'D:\Games\PostgreSQL\bin' -EnablePush
```

Во втором терминале запустите сборку. Укажите свои значения. Параметр `-CheckConfig` проверяет конфигурацию и пакет через Expo и подходит для проверки входных данных перед Gradle.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\project\build-local-push.ps1 -ExpoProjectId '<UUID проекта Expo>' -GoogleServicesFile 'C:\путь\google-services.json'
```

Подключите телефон по USB или включите беспроводную отладку на Android 11 и новее. Для Wi-Fi выполните `adb pair IP:ПОРТ_СОПРЯЖЕНИЯ` с адресом из окна с кодом, затем `adb connect IP:ПОРТ_ПОДКЛЮЧЕНИЯ` с адресом на главном экране беспроводной отладки. При активном VPN проверьте, что адрес телефона доступен по локальной сети. Тестовый APK содержит JavaScript и запускается без Metro. Путь к APK выводится после сборки. [Беспроводная отладка Android](https://developer.android.com/tools/adb#wireless)

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb devices
& $adb reverse tcp:4000 tcp:4000
& $adb install -r .\app\android\app\build\outputs\apk\release\app-release.apk
```

## Проверить доставку

1. Зарегистрируйте тестового жителя, создайте заявку и в профиле нажмите «Включить уведомления». Подтвердите разрешение Android и сверните приложение.
2. Во втором сеансе под тестовым модератором примите заявку и назначьте инспектора. Можно использовать другое устройство или локальный API напрямую. Вход модератора `moderator@example.test`, пароль `RoadTestModerator2026` подходит только для тестового API.
3. Дождитесь уведомления о новом статусе. Откройте его и сравните номер карточки с тестовой заявкой. В протоколе отметьте время, номер заявки и результат доставки.
4. Для проверки эскалации включите уведомления у назначенного инспектора или подрядчика и повторите наблюдение после истечения срока тестового наряда. Запишите, какой аккаунт получил уведомление.
