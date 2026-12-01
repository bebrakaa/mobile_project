import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { useEffect, useMemo, useRef, useState } from 'react';
import { message } from './api';
import { createWorkingDraftStore, workingDraftSchema, type WorkingDraft as Draft } from './working-draft-store';
type Photo = NonNullable<Draft['photo']>;

export function useWorkingDraft(key: string, initial: Partial<Draft>) {
  const [draft, setDraft] = useState(() => workingDraftSchema.parse(initial));
  const current = useRef(draft);
  const store = useMemo(() => createWorkingDraftStore(AsyncStorage, key), [key]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const photoPath = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void store.load().then(async restored => {
      if (!restored) return;
      if (restored.photo) {
        try {
          const file = new File(restored.photo.uri);
          if (!file.exists) throw new Error('missing attachment');
          restored.photo = { uri: file.uri, base64: await file.base64() };
        } catch {
          restored.photo = undefined;
          if (active) setError('Файл фотографии черновика недоступен. Приложите фото снова.');
        }
      }
      if (active) {
        photoPath.current = restored.photo?.uri;
        current.current = restored;
        setDraft(restored);
      }
    }).catch(failure => { if (active) setError('Не удалось восстановить черновик. ' + message(failure)); })
      .finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [store]);

  function update<K extends keyof Draft>(field: K, value: Draft[K]) {
    const next = { ...current.current, [field]: value };
    current.current = next;
    setDraft(next);
    void store.save(next).then(() => {
      setError('');
    }).catch(failure => {
      setError('Черновик не сохранён на устройстве. ' + message(failure));
    });
  }

  async function attach(photo: Photo) {
    const file = new File(Paths.document, 'work-' + randomUUID() + '.jpg');
    new File(photo.uri).copy(file);
    const previous = photoPath.current;
    update('photo', { uri: file.uri, base64: photo.base64 });
    await store.flush();
    photoPath.current = file.uri;
    if (previous && previous !== file.uri) {
      try { new File(previous).delete(); } catch { /* The current attachment is already saved. */ }
    }
  }

  async function clear() {
    try { await store.clear(); }
    catch {
      // The server acknowledged the action. Its next version uses a different draft key.
      return;
    }
    if (photoPath.current) {
      try { new File(photoPath.current).delete(); } catch { /* The saved action remains available on the server. */ }
    }
  }
  return { draft, update, attach, ready, error, flush: store.flush, clear };
}
