import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAddressSuggestion } from '../src/address-suggestion.ts';

test('геокодер предлагает улицу и номер с населённым пунктом, если он известен', () => {
  assert.equal(formatAddressSuggestion({ city: ' Владимир ', street: ' улица Горького ', streetNumber: ' 59 ' }),
    'Владимир, улица Горького, 59');
  assert.equal(formatAddressSuggestion({ city: null, street: 'улица Горького' }), 'улица Горького');
});

test('ответ без улицы или длиннее допустимого адреса оставляет ручной ввод', () => {
  assert.equal(formatAddressSuggestion({ city: 'Владимир', street: null }), undefined);
  assert.equal(formatAddressSuggestion({ street: 'а'.repeat(251) }), undefined);
  assert.equal(formatAddressSuggestion(undefined), undefined);
});
