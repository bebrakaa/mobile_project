import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkingDraftStore, workingDraftSchema } from '../src/working-draft-store.ts';

function memoryStorage() {
  const values = new Map();
  return {
    values,
    async getItem(key) { return values.get(key) ?? null; },
    async setItem(key, value) { values.set(key, value); },
    async removeItem(key) { values.delete(key); },
  };
}

test('рабочий черновик восстанавливает поля и ссылку на долговечное фото без base64 в AsyncStorage', async () => {
  const storage = memoryStorage();
  const draft = workingDraftSchema.parse({
    note: 'Осмотр подтверждён', area: '0,75', severity: 3, typeId: 'pavement',
    photo: { uri: 'file:///documents/work-photo.jpg', base64: 'large-image-payload' },
  });
  await createWorkingDraftStore(storage, 'user-a:17:2:inspection').save(draft);
  const reopened = createWorkingDraftStore(storage, 'user-a:17:2:inspection');
  assert.deepEqual(await reopened.load(), { ...draft, photo: { ...draft.photo, base64: '' } });
  assert.equal(await createWorkingDraftStore(storage, 'user-b:17:2:inspection').load(), undefined);
  assert.equal(await createWorkingDraftStore(storage, 'user-a:17:3:inspection').load(), undefined);
});

test('последовательная запись не позволяет старому черновику затереть новую правку', async () => {
  const storage = memoryStorage();
  let release;
  const original = storage.setItem;
  storage.setItem = async (key, value) => {
    if (JSON.parse(value).note === 'Первая') await new Promise(resolve => { release = resolve; });
    await original(key, value);
  };
  const store = createWorkingDraftStore(storage, 'contractor:17:4');
  const first = store.save(workingDraftSchema.parse({ note: 'Первая' }));
  await new Promise(resolve => setImmediate(resolve));
  const second = store.save(workingDraftSchema.parse({ note: 'Последняя' }));
  release();
  await Promise.all([first, second, store.flush()]);
  assert.equal((await store.load()).note, 'Последняя');
  await store.clear();
  assert.equal(await store.load(), undefined);
});

test('сбой записи виден вызывающему коду, следующая правка восстанавливает сохранение', async () => {
  const storage = memoryStorage();
  const original = storage.setItem;
  storage.setItem = async () => { throw new Error('disk full'); };
  const store = createWorkingDraftStore(storage, 'inspection');
  await assert.rejects(store.save(workingDraftSchema.parse({ note: 'Исходная' })), /disk full/);
  await assert.rejects(store.flush(), /disk full/);
  storage.setItem = original;
  await store.save(workingDraftSchema.parse({ note: 'Сохранена повторно' }));
  assert.equal((await store.load()).note, 'Сохранена повторно');
});
