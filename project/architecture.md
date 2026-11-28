# Диаграммы Дорожного монитора

Диаграммы отражают текущую реализацию для жителя и инспектора. Полный набор требований приведён в [сверке с заданием](./requirements.md).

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
```

На испытательном стенде эмулятор обращается к API через адрес хоста `10.0.2.2`. Для выпуска предусмотрено соединение с сервером по HTTPS.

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
```

Уникальная пара `authorId` и `requestKey` обеспечивает идемпотентность подачи. Поле `version` защищает от одновременной записи по одной карточке. Изменение статуса и запись истории применяются в общей транзакции. Внешние ключи и индексы определены в [Prisma-схеме](../server/prisma/schema.prisma).

## Диаграмма прецедентов

```mermaid
flowchart LR
    Resident([Житель])
    Inspector([Инспектор])
    subgraph system["Дорожный монитор"]
        Register([Зарегистрироваться])
        SignIn([Войти])
        Submit([Подать заявку с фото и точкой])
        Track([Посмотреть статус и историю])
        Check([Проверить и классифицировать заявку])
        Inspect([Зафиксировать осмотр и наряд])
        Accept([Получить фото результата и принять работу])
        Stats([Открыть сводку])
    end
    Resident --> Register & SignIn & Submit & Track
    Inspector --> SignIn & Check & Inspect & Accept & Stats
```

## Схема работы системы

```mermaid
stateDiagram-v2
    [*] --> Pending
    state "На модерации" as Pending
    state "Принята" as Accepted
    state "Отклонена" as Rejected
    state "В работе" as InProgress
    state "На приёмке" as Review
    state "Выполнена" as Completed
    Pending --> Accepted: инспектор принял заявку
    Pending --> Rejected: указана причина
    Accepted --> InProgress: осмотр, задание и срок
    InProgress --> Review: результат и фото
    Review --> InProgress: требуется доработка
    Review --> Completed: работа подтверждена
    Rejected --> [*]
    Completed --> [*]
```
