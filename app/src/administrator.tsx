import { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { api, localDate, message, roleLabels, type Catalog, type Session, type User } from './api';
import { accountPageSchema, accountSchema, auditPageSchema, catalogSchema, defectTypeSchema } from './contracts';
import { Button, Choice, color, Disclosure, Field, Loading, PageView, ui } from './ui';

type Role = User['role'];
type Account = User & { blockedAt: string | null };
const actions: Record<string, string> = {
  ACCOUNT_CREATED: 'Создан аккаунт', ACCOUNT_BLOCKED: 'Аккаунт заблокирован', ACCOUNT_UNBLOCKED: 'Аккаунт разблокирован',
  STATUS_CHANGED: 'Изменён статус', INSPECTOR_CHANGED: 'Назначен другой инспектор', INSPECTION_SAVED: 'Сохранён осмотр',
  ORDER_ISSUED: 'Выдан наряд', GEOMETRY_CREATED: 'Создан геообъект', GEOMETRY_UPDATED: 'Обновлён геообъект',
  ORDER_ACCEPTED: 'Принят наряд', PROTOCOL_SUBMITTED: 'Сдан протокол',
  CATALOG_SAVED: 'Обновлён справочник',
  MAP_COMPLAINT_RESOLVED: 'Рассмотрена жалоба на карте',
};

function CatalogEditor({ token }: { token: string }) {
  const [items, setItems] = useState<Catalog['types']>();
  const [id, setId] = useState('');
  const [label, setLabel] = useState('');
  const [weight, setWeight] = useState('1');
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    try { setItems((await api(catalogSchema, '/catalog', token)).types); }
    catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, [token]);

  function select(item?: Catalog['types'][number]) {
    setId(item?.id ?? ''); setLabel(item?.label ?? ''); setWeight(String(item?.weight ?? 1));
    setRate(item?.rateKopecks ? String(item.rateKopecks / 100) : ''); setNotice(''); setError('');
  }

  async function submit() {
    setBusy(true); setError(''); setNotice('');
    try {
      const item = await api(defectTypeSchema, `/admin/catalog/${encodeURIComponent(id.trim())}`, token, 'PUT', {
        label, weight: Number(weight), rateKopecks: Math.round(Number(rate.replace(',', '.')) * 100),
      });
      setItems(old => [...(old ?? []).filter(row => row.id !== item.id), item].sort((a, b) => a.label.localeCompare(b.label, 'ru')));
      setNotice(`Справочник обновлён: ${item.label}.`);
    } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }

  const valid = /^[a-z][a-z0-9-]{0,59}$/.test(id.trim()) && label.trim().length >= 2
    && /^\d{1,2}$/.test(weight) && Number(weight) >= 1 && Number(weight) <= 20
    && /^\d{1,7}([.,]\d{1,2})?$/.test(rate) && Number(rate.replace(',', '.')) > 0 && Number(rate.replace(',', '.')) <= 1_000_000;
  return <View style={ui.card}>
    <Text accessibilityRole="header" style={ui.heading}>Классификатор и расценки</Text>
    <Text style={ui.muted}>Изменения применяются к новым осмотрам и версиям нарядов. Сохранённые расчёты остаются в истории.</Text>
    <Disclosure label="Выбрать категорию" summary={items?.find(item => item.id === id)?.label}>
      <View style={ui.row}>{items?.map(item => <Choice key={item.id} label={item.label} selected={id === item.id} disabled={busy} onPress={() => select(item)} />)}</View>
    </Disclosure>
    <Button label="Новая категория" secondary disabled={busy} onPress={() => select()} />
    <Field label="Код категории" value={id} onChangeText={setId} maxLength={60} autoCapitalize="none" editable={!busy} />
    <Field label="Название категории" value={label} onChangeText={setLabel} maxLength={80} editable={!busy} />
    <Field label="Вес категории, 1–20" value={weight} onChangeText={setWeight} keyboardType="number-pad" maxLength={2} editable={!busy} />
    <Field label="Расценка, ₽ за м²" value={rate} onChangeText={setRate} keyboardType="decimal-pad" maxLength={10} editable={!busy} />
    {!!notice && <Text style={ui.body} accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    {busy && <Loading />}
    {!items && error && <Button label="Повторить загрузку" secondary onPress={() => void load()} />}
    <Button label="Сохранить категорию" disabled={!valid || busy} onPress={() => void submit()} />
  </View>;
}

export function Administrator({ session }: { session: Session }) {
  const [section, setSection] = useState<'accounts' | 'audit' | 'catalog'>('accounts');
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
    if (section === 'catalog') return;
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

  return <PageView key={section}>
    <View style={ui.row}>
      <Choice label="Аккаунты" selected={section === 'accounts'} disabled={busy} onPress={() => setSection('accounts')} />
      <Choice label="Журнал действий" selected={section === 'audit'} disabled={busy} onPress={() => setSection('audit')} />
      <Choice label="Справочник" selected={section === 'catalog'} disabled={busy} onPress={() => setSection('catalog')} />
    </View>
    {section === 'accounts' ? <>
      {creating ? <View style={[ui.card, { borderColor: color.accent }]}>
        <Text accessibilityRole="header" style={ui.heading}>Новый аккаунт</Text>
        <Field label="Имя" value={name} maxLength={100} onChangeText={setName} />
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none"
          autoComplete="off" importantForAutofill="no" />
        <Field label="Временный пароль" value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" importantForAutofill="no" />
        <Text style={ui.muted}>От 12 символов. Передайте пароль владельцу учётной записи по защищённому каналу.</Text>
        <Text accessibilityRole="header" style={ui.heading}>Роль</Text>
        <View style={ui.row}>{(Object.keys(roleLabels) as Role[]).filter(value => value !== 'ADMIN').map(value =>
          <Choice key={value} label={roleLabels[value]} selected={role === value} onPress={() => setRole(value)} disabled={busy} />)}</View>
        <Button label="Сохранить аккаунт" disabled={busy || name.trim().length < 2 || !email.includes('@') || password.length < 12}
          onPress={() => void saveAccount()} />
        <Button label="Закрыть создание" secondary disabled={busy} onPress={() => { setCreating(false); setPassword(''); setError(''); }} />
      </View> : <>
      <Button label="Создать аккаунт" disabled={busy} onPress={() => { setCreating(true); setError(''); }} />
      <Disclosure label="Поиск аккаунтов" summary={query || undefined}>
        <Field label="Имя или email" value={search} onChangeText={setSearch} maxLength={100} />
        <Button label="Найти" disabled={busy} secondary onPress={() => { setQuery(search.trim()); setRevision(value => value + 1); }} />
      </Disclosure>
      <Text accessibilityRole="header" style={ui.heading}>Учётные записи</Text>
      {!busy && !accounts.length && <Text style={ui.muted}>Аккаунты не найдены.</Text>}
      {accounts.map(account => <View key={account.id} style={ui.card}>
        <Text style={ui.heading}>{account.name}</Text>
        <Text style={ui.body}>{account.email}</Text>
        <View style={ui.row}>
          <Text style={ui.muted}>{roleLabels[account.role]}</Text>
          <View style={[ui.badge, { backgroundColor: account.blockedAt ? '#F9E8E3' : '#E6F1E9' }]}>
            <Text style={[ui.badgeText, { color: account.blockedAt ? '#A12D24' : '#285A47' }]}>{account.blockedAt ? 'Заблокирован' : 'Активен'}</Text>
          </View>
        </View>
        {account.role !== 'ADMIN' && target?.id !== account.id && <Button secondary disabled={busy} label={account.blockedAt ? 'Разблокировать' : 'Заблокировать'}
          onPress={() => { setTarget(account); setNote(''); }} />}
        {target?.id === account.id && <>
          <Field label="Основание" value={note} onChangeText={setNote} maxLength={300} multiline />
          <Button label="Подтвердить изменение" disabled={busy || note.trim().length < 3} onPress={() => Alert.alert('Изменить доступ?',
            account.name, [{ text: 'Отмена', style: 'cancel' }, { text: 'Подтвердить', onPress: () => void saveStatus(account) }])} />
          <Button label="Отмена" secondary disabled={busy} onPress={() => { setTarget(undefined); setNote(''); }} />
        </>}
      </View>)}
      </>}
    </> : section === 'audit' ? <>
      <Text accessibilityRole="header" style={ui.heading}>Последние действия</Text>
      {!busy && !audit.length && <Text style={ui.muted}>Действий в журнале пока нет.</Text>}
      {audit.map(entry => <View key={entry.id} style={ui.card}>
        <Text style={ui.heading}>{actions[entry.action] ?? entry.action}</Text>
        <Text style={ui.muted}>{localDate(entry.createdAt)} · {entry.actor.name}</Text>
        <Text style={ui.muted}>{entry.subject}</Text>
        {typeof entry.details.note === 'string' && <Text style={ui.body}>{entry.details.note}</Text>}
        {typeof entry.details.to === 'string' && <Text style={ui.body}>{entry.details.to}</Text>}
      </View>)}
    </> : <CatalogEditor token={session.token} />}
    {section !== 'catalog' && <>
      {(section === 'accounts' ? !creating && after : before) && <Button label="Показать ещё" secondary disabled={busy} onPress={() => void more()} />}
      {busy && <Loading />}
      {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    </>}
  </PageView>;
}
