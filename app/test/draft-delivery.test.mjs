import assert from 'node:assert/strict';
import test from 'node:test';
import { deliverDraft } from '../src/draft-delivery.ts';

test('первая отправка не запрашивает существующую заявку', async () => {
  assert.equal(await deliverDraft(false, () => assert.fail('Лишний запрос'), async () => 17), 17);
});

test('после потери ответа сохранённая заявка открывается без повторной передачи фото', async () => {
  assert.equal(await deliverDraft(true, async () => 17, () => assert.fail('Повторная передача')), 17);
});

test('повтор отправляет исходный черновик после отсутствия заявки на сервере', async () => {
  assert.equal(await deliverDraft(true, async () => undefined, async () => 18), 18);
});

test('ошибка проверки сохраняет возможность повторить и не запускает загрузку фото', async () => {
  const failure = new Error('Связь с API прервалась');
  await assert.rejects(deliverDraft(true, async () => { throw failure; }, () => assert.fail('Повторная передача')), failure);
});
