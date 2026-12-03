import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { api, message, type Session } from './api';
import { emptySchema } from './contracts';
import { Button, Field, PageView, ui } from './ui';

export function DeleteAccount({ session, onDeleted, onCancel }: {
  session: Session; onDeleted: () => Promise<void>; onCancel: () => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  async function removeAccount() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await api(emptySchema, '/me', session.token, 'DELETE', { password });
      await onDeleted();
    } catch (failure) {
      setError(message(failure));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <PageView>
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.heading}>Что будет удалено</Text>
      <Text style={ui.body}>Аккаунт, ваши заявки с фотографиями и их история, а также ваш черновик на этом устройстве. Вы выйдете из аккаунта на всех устройствах.</Text>
      <Text style={ui.error}>Восстановить удалённые данные через приложение нельзя.</Text>
      <Field label="Текущий пароль" value={password} onChangeText={setPassword} secureTextEntry
        autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
        maxLength={256} editable={!busy} />
      {!!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
      <Button label={busy ? 'Удаление…' : 'Удалить аккаунт и заявки'} disabled={busy || !password}
        onPress={() => void removeAccount()} />
      <Button label="Отмена" secondary disabled={busy} onPress={onCancel} />
    </View>
  </PageView>;
}
