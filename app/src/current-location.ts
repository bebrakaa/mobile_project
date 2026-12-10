import * as Location from 'expo-location';

const fixTimeout = 8_000;

function freshPosition(signal: AbortSignal): Promise<Location.LocationObject> {
  return new Promise((resolve, reject) => {
    let subscription: Location.LocationSubscription | undefined;
    let finished = false;
    const finish = (point?: Location.LocationObject, failure?: unknown) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      subscription?.remove();
      if (point) resolve(point);
      else reject(failure);
    };
    const abort = () => finish(undefined, new Error('Определение местоположения отменено.'));
    const timer = setTimeout(() => finish(undefined,
      new Error('Не удалось определить местоположение. Попробуйте ещё раз.')), fixTimeout);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      abort();
      return;
    }
    void Location.watchPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }, point => finish(point), () => finish(undefined,
      new Error('Геолокация недоступна. Проверьте настройки устройства.')))
      .then(watcher => {
        if (finished) watcher.remove();
        else subscription = watcher;
      }, failure => finish(undefined, failure));
  });
}

export async function locateDevice(signal: AbortSignal, onCached: (point: Location.LocationObject) => void) {
  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && permission.canAskAgain && !signal.aborted) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (!permission.granted) throw new Error('Разрешите геолокацию в настройках Android.');
  const cached = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 200 }).catch(() => null);
  if (cached && !signal.aborted) onCached(cached);
  try {
    return { fix: await freshPosition(signal), cached: false };
  } catch (failure) {
    if (cached && !signal.aborted) return { fix: cached, cached: true };
    throw failure;
  }
}
