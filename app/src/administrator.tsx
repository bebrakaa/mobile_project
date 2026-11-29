import { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api, localDate, message, roleLabels, type Session, type User } from './api';
import { accountPageSchema, accountSchema, auditPageSchema } from './contracts';
import { Button, Choice, Field, Loading, PageView, ui } from './ui';

type Role = User['role'];
type Account = User & { blockedAt: string | null };
const actions: Record<string, string> = {
  ACCOUNT_CREATED: 'Создан аккаунт', ACCOUNT_BLOCKED: 'Аккаунт заблокирован', ACCOUNT_UNBLOCKED: 'Аккаунт разблокирован',
  STATUS_CHANGED: 'Изменён статус', INSPECTOR_CHANGED: 'Назначен другой инспектор', INSPECTION_SAVED: 'Сохранён осмотр',
  ORDER_ISSUED: 'Выдан наряд', GEOMETRY_CREATED: 'Создан геообъект', GEOMETRY_UPDATED: 'Обновлён геообъект',
  ORDER_ACCEPTED: 'Принят наряд', PROTOCOL_SUBMITTED: 'Сдан протокол',
};

export function Administrator({ session }: { session: Session }) {
  const [section, setSection] = useState<'accounts' | 'audit'>('accounts');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [after, setAfter] = useState<string | null>();
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof loadAudit>>['rows']>([]);
  const [before, setBefore] = useState<number | null>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('INSPECTOR');
  const [target, setTarget] = useState<Account>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function loadAudit(cursor?: number | null) {
    return api(auditPageSchema, `/admin/audit${cursor ? `?before=${cursor}` : ''}`, session.token);
  }

  function loadAccounts(cursor: string | null | undefined, filter: string) {
    return api(accountPageSchema, `/admin/accounts?search=${encodeURIComponent(filter)}${cursor ? `&after=${cursor}` : ''}`, session.token);
  }

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    const load = section === 'accounts' ? loadAccounts(null, query).then(result => {
      if (active) { setAccounts(result.accounts); setAfter(result.after); }
    }) : loadAudit().then(result => { if (active) { setAudit(result.rows); setBefore(result.before); } });
    void load.catch(failure => { if (active) setError(message(failure)); }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [section, query, revision, session.token]);

  async function more() {
    setBusy(true);
    setError('');
    try {
      if (section === 'accounts' && after) {
        const result = await loadAccounts(after, query);
        setAccounts([...accounts, ...result.accounts]); setAfter(result.after);
      } else if (section === 'audit' && before) {
        const result = await loadAudit(before);
        setAudit([...audit, ...result.rows]); setBefore(result.before);
      }
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function saveAccount() {
    setBusy(true);
    setError('');
    try {
      await api(accountSchema, '/admin/accounts', session.token, 'POST', { name, email: email.trim(), role, password });
      setPassword(''); setEmail(''); setName(''); setCreating(false);
      setRevision(value => value + 1);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  async function saveStatus(account: Account) {
    setBusy(true);
    setError('');
    try {
      const updated = await api(accountSchema, `/admin/accounts/${account.id}`, session.token, 'PATCH', { blocked: !account.blockedAt, note });
      setAccounts(items => items.map(item => item.id === account.id ? updated : item));
      setNote(''); setTarget(undefined);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  return <PageView>
    <View style={ui.row}>
      <Choice label="Аккаунты" selected={section === 'accounts'} disabled={busy} onPress={() => setSection('accounts')} />
      <Choice label="Журнал действий" selected={section === 'audit'} disabled={busy} onPress={() => setSection('audit')} />
    </View>
    {section === 'accounts' ? <>
      <Field label="Имя или email" value={search} onChangeText={setSearch} maxLength={100} />
      <View style={ui.row}>
        <Button label="Найти" disabled={busy} secondary onPress={() => { setQuery(search.trim()); setRevision(value => value + 1); }} />
        <Button label={creating ? 'Закрыть создание' : 'Создать аккаунт'} disabled={busy} onPress={() => { setCreating(!creating); setPassword(''); }} />
      </View>
      {creating && <View style={ui.card}>
        <Field label="Имя" value={name} maxLength={100} onChangeText={setName} />
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        <Field label="Временный пароль" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
        <Text style={ui.muted}>От 12 символов. Передайте пароль владельцу учётной записи по защищённому каналу.</Text>
        <View style={ui.row}>{(Object.keys(roleLabels) as Role[]).filter(value => value !== 'ADMIN').map(value =>
          <Choice key={value} label={roleLabels[value]} selected={role === value} onPress={() => setRole(value)} disabled={busy} />)}</View>
        <Button label="Сохранить аккаунт" disabled={busy || name.trim().length < 2 || !email.includes('@') || password.length < 12}
          onPress={() => void saveAccount()} />
      </View>}
      {!busy && !accounts.length && <Text style={ui.muted}>Аккаунты не найдены.</Text>}
      {accounts.map(account => <View key={account.id} style={ui.card}>
        <Text style={ui.heading}>{account.name}</Text>
        <Text style={ui.body}>{account.email}</Text>
        <Text style={ui.muted}>{roleLabels[account.role]} · {account.blockedAt ? 'Заблокирован' : 'Активен'}</Text>
        {account.role !== 'ADMIN' && <Button secondary disabled={busy} label={account.blockedAt ? 'Разблокировать' : 'Заблокировать'}
          onPress={() => { setTarget(account); setNote(''); }} />}
        {target?.id === account.id && <>
          <Field label="Основание" value={note} onChangeText={setNote} maxLength={300} multiline />
          <Button label="Подтвердить изменение" disabled={busy || note.trim().length < 3} onPress={() => Alert.alert('Изменить доступ?',
            account.name, [{ text: 'Отмена', style: 'cancel' }, { text: 'Подтвердить', onPress: () => void saveStatus(account) }])} />
        </>}
      </View>)}
    </> : <>
      {!busy && !audit.length && <Text style={ui.muted}>Действий в журнале пока нет.</Text>}
      {audit.map(entry => <View key={entry.id} style={ui.card}>
        <Text style={ui.eyebrow}>{localDate(entry.createdAt)} · {entry.actor.name}</Text>
        <Text style={ui.heading}>{actions[entry.action] ?? entry.action}</Text>
        <Text style={ui.muted}>{entry.subject}</Text>
        {typeof entry.details.note === 'string' && <Text style={ui.body}>{entry.details.note}</Text>}
        {typeof entry.details.to === 'string' && <Text style={ui.body}>{entry.details.to}</Text>}
      </View>)}
    </>}
    {(section === 'accounts' ? after : before) && <Button label="Показать ещё" secondary disabled={busy} onPress={() => void more()} />}
    {busy && <Loading />}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
  </PageView>;
}
