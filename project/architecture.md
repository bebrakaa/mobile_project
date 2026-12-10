# Диаграммы Дорожного монитора

Диаграммы отражают основной путь заявки. Полный набор требований приведён в [сверке с заданием](./requirements.md).

## Диаграмма развёртывания

```mermaid
flowchart LR
    subgraph phone["Устройство Android"]
        App["Дорожный монитор<br/>React Native и Expo"]
        Device["Камера, галерея<br/>и геолокация"]
        Store["SecureStore<br/>и хранилище черновика"]
        App --- Device
        App --- Store
    end
    App -->|HTTPS REST| API["Node.js и Express"]
    API -->|Prisma| DB[("PostgreSQL")]
    App -->|Markdown по HTTPS| Docs["GitHub Pages"]
    App -->|Тайлы по HTTPS| Map["Картографическая подложка"]
    API -->|События из очереди PostgreSQL| Expo["Expo Push Service"]
    Expo --> FCM["Firebase Cloud Messaging"]
    FCM -->|Push| App
```

APK для ручной проверки соединяется с локальным API через `adb reverse`. При запуске из исходников на эмуляторе можно использовать адрес хоста `10.0.2.2`. Для выпуска предусмотрено соединение с сервером по HTTPS.

## Устройство кода

| Зона | Назначение |
| --- | --- |
| `app/src/dashboard.tsx` | Вкладки, фильтры, постраничная загрузка и состояние экранов списка |
| `app/src/reports.tsx` | Карточка, фотографии и история заявки |
| `app/src/field-actions.tsx`, `app/src/inspector-actions.tsx` | Модерация, осмотр, приёмка и подтверждение действий |
| `app/src/working-draft.ts`, `app/src/working-draft-store.ts` | Черновики сотрудников с последовательной записью и восстановлением вложений |
| `app/src/work-order.tsx`, `server/src/work-orders.ts` | Выдача и принятие наряда, смета, версии и протокол подрядчика |
| `app/src/statistics.tsx` | Статистика по району и периоду, диаграмма и отправка сводки |
| `app/src/contracts.ts` | Проверка ответов API и вывод типов данных для компонентов |
| `server/src/reports.ts` и `server/src/workflow.ts` | Изменения заявки с транзакциями и правила переходов |

Компоненты получают проверенные данные через общий HTTP-клиент. В списках устаревший ответ после смены вкладки или фильтра игнорируется. Сводка считается на сервере по дате подачи за последние 7 или 30 суток и по выбранному району. Просрочки рассчитываются по тому же набору заявок.

Рабочие формы сохраняются по ключу пользователя, заявки, серверной версии и операции. Новая версия карточки открывает новый черновик. Это исключает применение старых полей к перевыданному наряду. AsyncStorage хранит текст и путь фотографии, а файл копируется в каталог документов приложения. Перед отправкой форма дожидается записи черновика. После успешной операции локальные данные этой формы удаляются. При конфликте версии пользователь получает сообщение и действие обновления карточки.

## Принятые технические решения

| Задача | Решение и границы применения |
| --- | --- |
| Геопривязка | GeoJSON в PostgreSQL, отбор по ограничивающему прямоугольнику и расчёт проекции в `geo.ts`. Для курсового набора данных проверены ближайшая дорога и пикет. |
| Карта | 2ГИС MapGL в Android WebView. Клиент передаёт координаты, отметки и слои через мост WebView. Геометрии, привязка к дороге и порядок объезда обрабатываются сервером независимо от картографической подложки. |
| Очередь уведомлений | Таблицы PostgreSQL, транзакционная регистрация события, аренда задания и повторная доставка. |
| Клиентское хранение | SecureStore для сеанса, AsyncStorage для черновиков, каталог документов приложения для вложений. |
| Сетевой контур | Express и PostgreSQL, локальный Docker Compose с Caddy либо демостенд Render с Neon. |

Технические решения отражают текущий код. Первоначальная схема КП-03 содержит другие технологии. Соответствие функций проверяется по FR, UI, EXT и NFR. Согласование технологических замен с преподавателем фиксируется отдельно от автоматических результатов испытаний.

## Схема базы данных

```mermaid
erDiagram
    User ||--o{ Defect : "создаёт"
    User o|--o{ Defect : "обрабатывает"
    User ||--o{ StatusHistory : "выполняет действие"
    DefectType ||--o{ Defect : "классифицирует"
    District o|--o{ Defect : "указывает район"
    Defect ||--o{ DefectPhoto : "содержит фото"
    Defect ||--o{ StatusHistory : "содержит записи"
    Defect ||--o| Task : "имеет наряд"
    Defect ||--o| ReportRating : "имеет оценку автора"
    Task ||--o{ WorkOrderRevision : "сохраняет версии"
    User ||--o{ WorkOrderRevision : "исполняет"
    User ||--o{ AuthSession : "входит"
    User ||--o{ AuditEntry : "совершает действие"
    WorkOrderRevision ||--o{ WorkSubmission : "получает протоколы"
    DefectPhoto ||--o| WorkSubmission : "подтверждает результат"
    User ||--o{ PushDevice : "подписывает устройство"
    User ||--o{ PushEvent : "получает событие"
    Defect ||--o{ PushEvent : "порождает уведомление"
    PushEvent ||--o{ PushDelivery : "доставляется"
    PushDevice ||--o{ PushDelivery : "принимает"
    User ||--o{ PublicVote : "голосует"
    Defect ||--o{ PublicVote : "собирает голоса"
    User ||--o{ GeoFeature : "редактирует"
    GeoFeature o|--o{ Defect : "связывает с дорогой, объектом и зоной"
    GeoDataset {
        Int id PK
        Int revision
    }
```

Уникальная пара `authorId` и `requestKey` обеспечивает идемпотентность подачи. Поле `version` защищает от одновременной записи по одной карточке. Изменение статуса или ответственного и запись истории применяются в общей транзакции. Житель видит события по своим заявкам и может отмечать их прочитанными. Одной завершённой заявке соответствует максимум одна оценка. Внешние ключи и индексы определены в [Prisma-схеме](../server/prisma/schema.prisma).

## Диаграмма прецедентов

```mermaid
flowchart LR
    Resident([Житель])
    Inspector([Инспектор])
    Contractor([Подрядчик])
    Moderator([Модератор])
    Engineer([Инженер])
    Analyst([Аналитик])
    Admin([Администрация])
    GIS([ГИС-специалист])
    RoadUser([Участник дорожного движения])
    subgraph system["Дорожный монитор"]
        Register([Зарегистрироваться])
        SignIn([Войти])
        Submit([Подать заявку с фото и точкой])
        Track([Посмотреть статус и историю])
        Rate([Оценить выполненную работу])
        Check([Проверить и классифицировать заявку])
        Assign([Передать заявку инспектору])
        Inspect([Зафиксировать осмотр])
        Issue([Выдать наряд])
        Perform([Принять наряд и отправить протокол])
        Accept([Получить фото результата и принять работу])
        Stats([Открыть сводку])
        Registry([Реестр, аналитика и прогноз износа])
        Layers([Вести дороги, объекты и зоны])
        Accounts([Управлять аккаунтами и справочником])
        Audit([Читать журнал аудита])
        Vote([Голосовать на публичной карте])
    end
    Resident --> Register & SignIn & Submit & Track & Rate
    Moderator --> SignIn & Check
    Inspector --> SignIn & Assign & Inspect & Accept & Stats
    Engineer --> SignIn & Issue
    Contractor --> SignIn & Perform
    Analyst --> SignIn & Registry
    Admin --> SignIn & Accounts & Audit & Issue & Registry
    GIS --> SignIn & Layers
    RoadUser --> Register & SignIn & Submit & Vote
    Resident --> Vote
```

## Схема работы системы

```mermaid
stateDiagram-v2
    [*] --> Pending
    state "На модерации" as Pending
    state "Принята" as Accepted
    state "Осмотрена" as Inspected
    state "Назначена подрядчику" as Assigned
    state "Отклонена" as Rejected
    state "В работе" as InProgress
    state "На приёмке" as Review
    state "Выполнена" as Completed
    Pending --> Accepted: модератор назначил инспектора
    Pending --> Rejected: указана причина
    Accepted --> Inspected: инспектор сохранил осмотр с фото
    Inspected --> Assigned: инженер выдал наряд
    Assigned --> InProgress: подрядчик принял текущую версию
    InProgress --> Assigned: перевыдача наряда
    InProgress --> Review: подрядчик отправил протокол и фото
    Review --> InProgress: требуется доработка
    Review --> Completed: работа подтверждена
    Rejected --> [*]
    Completed --> [*]
```
