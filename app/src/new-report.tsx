import { catalogSchema, reportDetailSchema, reportIdSchema } from './contracts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, message, type Catalog, type Point, type ReportDetail, type Session } from './api';
import { ReportMap } from './map';
import { selectPhoto } from './photo';
import { deliverDraft } from './draft-delivery';
import { formatAddressSuggestion } from './address-suggestion';
import { Button, Choice, color, Field, Loading, PageView, ui } from './ui';

type Draft = { requestKey: string; description: string; address: string; typeId: string; districtId?: string; latitude: string; longitude: string; photo: string; pending?: boolean };
const emptyDraft = (): Draft => ({ requestKey: randomUUID(), description: '', address: '', typeId: '', latitude: '', longitude: '', photo: '' });
const coordinate = (value: string) => value.trim() ? Number(value.replace(',', '.')) : NaN;
const draftKey = (userId: string) => `report-draft-${userId}`;

export async function removeResidentDraft(userId: string) {
  const key = draftKey(userId);
  const raw = await AsyncStorage.getItem(key);
  try {
    if (!raw) return;
    const { photo } = JSON.parse(raw) as Partial<Draft>;
    const directory = Paths.document.uri.replace(/\/?$/, '/');
    if (typeof photo === 'string' && photo.startsWith(directory) &&
      /^report-[0-9a-f-]+\.jpg$/i.test(photo.slice(directory.length))) {
      const file = new File(photo);
      if (file.exists) file.delete();
    }
  } finally {
    await AsyncStorage.removeItem(key);
  }
}

export function NewReport({ session, onCreated }: { session: Session; onCreated: (id: number) => void }) {
  const key = draftKey(session.user.id);
  const [draft, setDraft] = useState(emptyDraft);
  const [catalog, setCatalog] = useState<Catalog>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [auxBusy, setAuxBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<string[]>([]);
  const [showLocationDetails, setShowLocationDetails] = useState(false);
  const [center, setCenter] = useState<Point | null>(null);
  const [addressLookup, setAddressLookup] = useState<{ point: Point; value?: string }>();
  const [lookingUp, setLookingUp] = useState(false);
  const lookupInProgress = useRef(false);
  const submitting = useRef(false);

  function set<K extends keyof Draft>(field: K, value: Draft[K]) {
    setDraft(old => ({ ...old, [field]: value }));
    setFields(old => old.filter(name => name !== field));
  }
  function setPoint(point: Point) {
    set('latitude', point.latitude.toFixed(6));
    set('longitude', point.longitude.toFixed(6));
  }
  async function suggestAddress(point: Point, permissionGranted = false) {
    if (lookupInProgress.current) return;
    lookupInProgress.current = true;
    setLookingUp(true);
    setAddressLookup(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!permissionGranted && !(await Location.requestForegroundPermissionsAsync()).granted) {
        setAddressLookup({ point });
        return;
      }
      const [address] = await Promise.race([
        Location.reverseGeocodeAsync(point),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Address lookup timed out')), 8_000); }),
      ]);
      setAddressLookup({ point, value: formatAddressSuggestion(address) });
    } catch {
      setAddressLookup({ point });
    } finally {
      clearTimeout(timer);
      lookupInProgress.current = false;
      setLookingUp(false);
    }
  }
  async function loadCatalog() {
    try { setCatalog(await api(catalogSchema, '/catalog', session.token)); }
    catch (failure) { setError(message(failure)); }
  }
  useEffect(() => {
    void AsyncStorage.getItem(key).then(value => {
      if (!value) return;
      const stored = JSON.parse(value) as Draft;
      setDraft(stored);
      const latitude = coordinate(stored.latitude);
      const longitude = coordinate(stored.longitude);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) setCenter({ latitude, longitude });
    }).catch(failure => setError(message(failure))).finally(() => setReady(true));
    void loadCatalog();
  }, [key, session.token]);
  useEffect(() => {
    if (ready && !draft.pending) void AsyncStorage.setItem(key, JSON.stringify(draft)).catch(failure => setError(message(failure)));
  }, [draft, key, ready]);

  async function locate() {
    setAuxBusy(true);
    setError('');
    try {
      if (!(await Location.requestForegroundPermissionsAsync()).granted) throw new Error('Доступ к GPS закрыт. Выберите точку на карте или введите координаты.');
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setPoint(coords);
      setCenter({ latitude: coords.latitude, longitude: coords.longitude });
      void suggestAddress({ latitude: Number(coords.latitude.toFixed(6)), longitude: Number(coords.longitude.toFixed(6)) }, true);
    } catch (failure) { setError(message(failure)); }
    finally { setAuxBusy(false); }
  }

  async function addPhoto(camera: boolean) {
    setAuxBusy(true);
    setError('');
    try {
      const image = await selectPhoto(camera);
      if (!image) return;
      const file = new File(Paths.document, `report-${draft.requestKey}-${randomUUID()}.jpg`);
      new File(image.uri).copy(file);
      try { await AsyncStorage.setItem(key, JSON.stringify({ ...draft, photo: file.uri })); }
      catch (failure) {
        try { file.delete(); } catch { /* The previous photo is still attached. */ }
        throw failure;
      }
      set('photo', file.uri);
      if (draft.photo) {
        try { const previous = new File(draft.photo); if (previous.exists) previous.delete(); }
        catch { /* The replacement is saved. */ }
      }
    } catch (failure) { setError(message(failure)); }
    finally { setAuxBusy(false); }
  }

  async function submit() {
    if (submitting.current || auxBusy) return;
    const latitude = coordinate(draft.latitude);
    const longitude = coordinate(draft.longitude);
    const invalid = [
      !draft.typeId && 'typeId', draft.description.trim().length < 10 && 'description',
      draft.address.trim().length < 3 && 'address', !(Math.abs(latitude) <= 90) && 'latitude',
      !(Math.abs(longitude) <= 180) && 'longitude', !draft.photo && 'photo',
    ].filter((field): field is string => typeof field === 'string');
    setFields(invalid);
    if (invalid.includes('latitude') || invalid.includes('longitude')) setShowLocationDetails(true);
    if (invalid.length) { setError('Проверьте отмеченные поля.'); return; }
    submitting.current = true;
    setBusy(true);
    setError('');
    async function finish(id: number, file: File) {
      setReady(false);
      const removed = await AsyncStorage.removeItem(key).then(() => true, () => false);
      if (removed && file.exists) {
        try { file.delete(); } catch { /* The submitted report is already stored on the server. */ }
      }
      onCreated(id);
    }
    try {
      const file = new File(draft.photo);
      const id = await deliverDraft(Boolean(draft.pending), async () => {
        try { return (await api(reportIdSchema, `/reports/request/${draft.requestKey}`, session.token)).id; }
        catch (failure) {
          if (failure instanceof ApiError && failure.status === 404) return undefined;
          throw failure;
        }
      }, async () => {
        if (!file.exists) {
          setDraft(old => ({ ...old, pending: false, photo: '' }));
          setFields(['photo']);
          throw new Error('Файл фотографии недоступен. Приложите фото снова.');
        }
        const photo = await file.base64();
        // Keep the original payload when retrying a submission made by an older client.
        const pending = { ...draft, districtId: draft.pending ? draft.districtId : undefined, pending: true };
        await AsyncStorage.setItem(key, JSON.stringify(pending));
        setDraft(pending);
        const created = await api(reportDetailSchema, '/reports', session.token, 'POST', {
          requestKey: draft.requestKey, typeId: draft.typeId, districtId: pending.districtId || undefined,
          description: draft.description, address: draft.address, latitude, longitude, photo,
        });
        return created.id;
      });
      await finish(id, file);
    } catch (failure) {
      setError(message(failure));
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 409) {
        setFields(failure.fields);
        if (failure.fields.includes('latitude') || failure.fields.includes('longitude')) setShowLocationDetails(true);
        setDraft(old => ({ ...old, pending: false }));
      }
    } finally { submitting.current = false; setBusy(false); }
  }

  if (!ready) return <PageView><Loading /></PageView>;
  const locked = busy || auxBusy || draft.pending;
  const point = { latitude: coordinate(draft.latitude), longitude: coordinate(draft.longitude) };
  const validPoint = Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
  const suggested = addressLookup?.point.latitude === point.latitude && addressLookup.point.longitude === point.longitude ? addressLookup : undefined;
  const errorFor = (field: string, hint: string) => fields.includes(field) ? hint : undefined;
  const steps = [
    { label: 'Дефект', done: !!draft.typeId && draft.description.trim().length >= 10 },
    { label: 'Место', done: validPoint && draft.address.trim().length >= 3 },
    { label: 'Фото', done: !!draft.photo },
  ];
  return <PageView>
    <View style={styles.draftStatus}>
      <Text style={ui.eyebrow}>{draft.pending ? 'Ожидает отправки' : 'Черновик на устройстве'}</Text>
      <View style={styles.progress}>
        {steps.map(({ label, done }) => <View key={label} style={styles.step} accessible
          accessibilityLabel={`${label} · ${done ? 'заполнено' : 'требуется заполнить'}`}>
          <View style={[styles.stepLine, done && styles.stepComplete]} />
          <Text style={[ui.muted, done && styles.stepLabel]}>{label}</Text>
        </View>)}
      </View>
    </View>
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.heading}>Что случилось?</Text>
      <View style={ui.row}>{catalog?.types.map(type => <Choice key={type.id} label={type.label} disabled={locked} selected={draft.typeId === type.id} onPress={() => set('typeId', type.id)} />)}</View>
      {!catalog && <Button label="Загрузить категории" secondary onPress={() => void loadCatalog()} />}
      {fields.includes('typeId') && <Text style={ui.error}>Выберите тип дефекта.</Text>}
      <Field label="Описание" multiline maxLength={1500} value={draft.description} editable={!locked} onChangeText={value => set('description', value)}
        error={errorFor('description', 'Добавьте хотя бы 10 символов.')} />
    </View>
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.heading}>Где находится дефект?</Text>
      <Field label="Адрес или ориентир" maxLength={250} value={draft.address} editable={!locked} onChangeText={value => set('address', value)}
        error={errorFor('address', 'Укажите адрес или ориентир.')}/>
      <Button label="Определить моё местоположение" secondary disabled={Boolean(locked || auxBusy)} onPress={() => void locate()} />
      {!locked && <Text style={ui.muted}>{validPoint ? 'Точка выбрана. Нажмите на карту, чтобы изменить её.' : 'Нажмите на карту, чтобы отметить дефект.'}</Text>}
      {!locked && <ReportMap initial={center} selected={validPoint ? point : null} onPick={setPoint} />}
      {validPoint && !draft.pending && <Button label={lookingUp ? 'Ищем адрес…' : 'Найти адрес по координатам'} secondary
        disabled={Boolean(locked || lookingUp)} onPress={() => void suggestAddress(point)} />}
      {suggested?.value ? <View style={ui.card}>
        <Text style={ui.body}>{suggested.value}</Text>
        <Button label="Подставить адрес" secondary disabled={Boolean(locked)} onPress={() => { set('address', suggested.value!); setAddressLookup(undefined); }} />
      </View> : suggested && <Text style={ui.muted} accessibilityLiveRegion="polite">Адрес не найден. Введите адрес или ориентир вручную.</Text>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: showLocationDetails }}
        onPress={() => setShowLocationDetails(value => !value)} style={({ pressed }) => [styles.detailsToggle, pressed && ui.pressed]}>
        <Text style={[ui.body, styles.detailsLabel]}>Координаты вручную</Text>
        <Text style={ui.eyebrow} importantForAccessibility="no">{showLocationDetails ? '⌃' : '⌄'}</Text>
      </Pressable>
      {showLocationDetails && <View style={styles.detailsFields}>
        <Field label="Широта" value={draft.latitude} editable={!locked} onChangeText={value => set('latitude', value)} error={errorFor('latitude', 'Укажите широту от −90 до 90.')} />
        <Field label="Долгота" value={draft.longitude} editable={!locked} onChangeText={value => set('longitude', value)} error={errorFor('longitude', 'Укажите долготу от −180 до 180.')} />
      </View>}
    </View>
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.heading}>Фотография</Text>
      {!draft.photo && <Text style={ui.muted}>Снимите дефект так, чтобы было видно его состояние и место.</Text>}
      {draft.photo ? <Image source={{ uri: draft.photo }} style={{ width: '100%', height: 185, borderRadius: 10 }} accessibilityLabel="Фото дефекта" /> : null}
      <View style={ui.row}>
        <Button label="Снять фото" secondary disabled={Boolean(locked || auxBusy)} onPress={() => void addPhoto(true)} />
        <Button label="Из галереи" secondary disabled={Boolean(locked || auxBusy)} onPress={() => void addPhoto(false)} />
      </View>
      {fields.includes('photo') && <Text style={ui.error}>Приложите фото дефекта.</Text>}
    </View>
    {draft.pending && <Text style={ui.muted}>Если отправка прервалась, повторите её. При сохранённой заявке откроется её карточка.</Text>}
    {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
    <Button label={busy ? 'Отправка…' : draft.pending ? 'Повторить отправку' : 'Отправить заявку'} disabled={busy || auxBusy} onPress={() => void submit()} />
  </PageView>;
}

const styles = StyleSheet.create({
  draftStatus: { padding: 13, borderRadius: 16, backgroundColor: color.tint, gap: 8 },
  progress: { flexDirection: 'row', gap: 8 },
  step: { flex: 1, gap: 4 },
  stepLine: { height: 3, borderRadius: 2, backgroundColor: '#DFC7B6' },
  stepComplete: { backgroundColor: color.accent },
  stepLabel: { color: color.darkAccent, fontWeight: '700' },
  detailsToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
    borderTopWidth: 1, borderColor: color.line },
  detailsLabel: { flex: 1, fontWeight: '600', fontSize: 14 },
  detailsFields: { gap: 10 },
});
