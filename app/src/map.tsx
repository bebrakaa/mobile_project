import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { type MapReport, type Point } from './api';
import type { GeoFeature, HeatCell, InspectionRoute } from './contracts';
import { Button, ui } from './ui';
import { mapCss, mapScript } from './generated/map-assets';
import type { MapConfig } from './map-browser';
import { mapGlHtml } from './mapgl-html';
import { MapGlPlaceCard, mapPlaceSchema, type MapPlace } from './mapgl-place';

const city = { latitude: 56.129, longitude: 40.407 };
const tileUrl = process.env.EXPO_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileAttribution = process.env.EXPO_PUBLIC_TILE_ATTRIBUTION || '© OpenStreetMap contributors';
const mapGlKey = process.env.EXPO_PUBLIC_2GIS_MAP_KEY?.trim();

function mapHtml(data: MapConfig) {
  const config = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <style>${mapCss}html,body,#map{width:100%;height:100%;margin:0;overflow:hidden}#map,#map .ol-viewport{touch-action:none}body{font:15px system-ui;background:#ede9df}.ol-control button{width:40px;height:40px}.ol-attribution{font-size:10px}#map-status,#map-hint{position:absolute;right:6px;top:6px;padding:4px 7px;background:#ffffffed;border-radius:5px;font-size:11px;pointer-events:none}#map-hint{top:auto;bottom:30px;max-width:75%}</style>
  <div id="map"></div><div id="map-status" role="status">Карта дорожных дефектов</div><div id="map-hint" hidden></div>
  <script id="map-config" type="application/json">${config}</script>
  <script>window.addEventListener('error',function(){window.ReactNativeWebView.postMessage('{"mapError":true}');});</script>
  <script>${mapScript.replace(/<\/script/gi, '<\\/script')}</script></html>`;
}
export function ReportMap({ initial, selected, reports, onPick, onOpen, layers, route, location, locationFocus, heading, onLocate, locating, heat }: {
  initial?: Point | null; selected?: Point | null; reports?: MapReport[]; onPick?: (point: Point) => void; onOpen?: (id: number) => void;
  layers?: GeoFeature[]; route?: InspectionRoute; location?: Point; locationFocus?: number; heat?: HeatCell[];
  heading?: number; onLocate?: () => void; locating?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [place, setPlace] = useState<MapPlace>();
  const [locationMode, setLocationMode] = useState<'free' | 'centered' | 'heading'>('free');
  const [mapHeight, setMapHeight] = useState(0);
  const useMapGl = Boolean(mapGlKey && !fallback);
  const { height } = useWindowDimensions();
  const picking = Boolean(onPick);
  const webView = useRef<WebView>(null);
  const viewport = useRef<MapConfig['viewport']>(undefined);
  const lastPick = useRef<Point>(undefined);
  const controlledSelection = selected !== undefined;
  const selectedLatitude = selected?.latitude;
  const selectedLongitude = selected?.longitude;
  const config = useMemo<MapConfig>(() => ({
    center: initial ?? location ?? route?.start ?? reports?.[0] ?? heat?.[0] ?? city,
    points: reports ?? [], picking,
    selected: !picking ? null : controlledSelection
      ? selectedLatitude !== undefined && selectedLongitude !== undefined ? { latitude: selectedLatitude, longitude: selectedLongitude } : null
      : initial ?? null,
    tileUrl, tileAttribution, layers: layers ?? [], heat: heat ?? [], route, location, locationFocus,
    places: !picking,
  }), [initial, controlledSelection, selectedLatitude, selectedLongitude, reports, picking, layers, route, location, locationFocus, heat]);
  const [source, setSource] = useState(() => makeSource(config, useMapGl));
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!useMapGl || ready || failed) return;
    const timeout = setTimeout(() => setFailed(true), 15_000);
    return () => clearTimeout(timeout);
  }, [useMapGl, ready, failed, generation]);
  useEffect(() => {
    const pin = controlledSelection ? config.selected : lastPick.current ?? config.selected;
    if (ready) webView.current?.injectJavaScript(`window.updateRoadMap(${JSON.stringify({ ...config, selected: pin })}); true;`);
  }, [config, ready, controlledSelection]);

  useEffect(() => {
    if (ready && useMapGl) webView.current?.injectJavaScript(
      `window.updateRoadHeading?.(${JSON.stringify(heading ?? null)}, ${locationMode === 'heading'}); true;`);
  }, [heading, ready, useMapGl, locationMode]);

  function pressLocation() {
    if (!useMapGl || !location || locationMode === 'free') {
      setLocationMode('centered');
      onLocate?.();
    } else if (locationMode === 'centered') {
      setLocationMode('heading');
    } else {
      setLocationMode('centered');
      webView.current?.injectJavaScript('window.resetRoadRotation?.(); true;');
    }
  }

  function reopen(nextExpanded: boolean, nextFallback = fallback) {
    setReady(false);
    setFailed(false);
    setFallback(nextFallback);
    if (nextFallback !== fallback) setLocationMode('free');
    setPlace(undefined);
    const pin = controlledSelection ? config.selected : lastPick.current ?? config.selected;
    setSource(makeSource({ ...config, selected: pin, viewport: viewport.current }, Boolean(mapGlKey && !nextFallback)));
    setGeneration(value => value + 1);
    setExpanded(nextExpanded);
  }

  const map = <View onLayout={event => setMapHeight(event.nativeEvent.layout.height)}
    style={[ui.card, { padding: 0, overflow: 'hidden' },
    expanded ? { flex: 1 } : { height: picking ? 260 : Math.max(240, Math.min(430, height * .52)) }]}>
    {failed ? <View style={{ padding: 12, gap: 12 }}>
      <Text style={ui.muted}>{useMapGl ? 'Карта 2ГИС недоступна. Проверьте подключение.' : 'Карта недоступна. Проверьте подключение.'}</Text>
      <Button label="Повторить загрузку карты" secondary onPress={() => reopen(expanded)} />
      {useMapGl && <Button label="Открыть резервную карту" secondary onPress={() => reopen(expanded, true)} />}
    </View> :
      <WebView key={generation} ref={webView} source={source} nestedScrollEnabled
        showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false}
        applicationNameForUserAgent="RoadMonitor/1.0 (+https://bebrakaa.github.io/mobile_project/)"
        originWhitelist={['https://bebrakaa.github.io', 'about:blank']}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url === source.baseUrl}
        onError={() => setFailed(true)} onHttpError={event => {
          if (event.nativeEvent.url === source.baseUrl) setFailed(true);
        }}
        onMessage={({ nativeEvent }) => {
          try {
            const value = JSON.parse(nativeEvent.data);
            if (value.mapError) { setFailed(true); return; }
            if (value.ready) { setReady(true); return; }
            if (value.manualMapGesture) { setLocationMode('free'); return; }
            if (useMapGl && !picking && value.placeId) {
              const result = mapPlaceSchema.safeParse(value);
              if (result.success) setPlace(result.data);
              return;
            }
            if (value.viewport && Number.isFinite(value.viewport.zoom)
              && (value.viewport.rotation === undefined || Number.isFinite(value.viewport.rotation))
              && value.viewport.center?.length === 2 && value.viewport.center.every(Number.isFinite)) {
              viewport.current = value.viewport;
              return;
            }
            if (onPick && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90
              && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180) {
              const point = { latitude: value.latitude, longitude: value.longitude };
              lastPick.current = point;
              onPick(point);
            }
            if (onOpen && (reports?.some(report => report.id === value.id) || route?.points.some(report => report.id === value.id))) {
              if (expanded) reopen(false);
              onOpen(value.id);
            }
          } catch {
            // A page message that does not match the map events can be ignored.
          }
        }} />}
    {!failed && onLocate && <Pressable accessibilityRole="button" accessibilityLabel={useMapGl && location && locationMode === 'centered'
      ? 'Ориентировать карту по телефону' : locationMode === 'heading' ? 'Выключить поворот по телефону' : 'Моё местоположение'}
      accessibilityState={{ busy: locating, selected: locationMode === 'heading' }} onPress={pressLocation}
      style={{ position: 'absolute', ...(useMapGl ? { left: 10 } : { right: 10 }), top: 10,
        width: 48, height: 48, borderRadius: 24,
        backgroundColor: locationMode === 'heading' ? '#145f9f' : '#fff', borderColor: '#d8d8d8',
        borderWidth: 1, elevation: 3, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: locationMode === 'heading' ? '#fff' : '#145f9f', fontSize: 24 }}>
        ➤
      </Text>
    </Pressable>}
    {!failed && locationMode === 'heading' && heading === undefined &&
      <Text accessibilityLiveRegion="polite" style={[ui.muted, { position: 'absolute', top: 12, left: 66,
        right: 55, padding: 5, borderRadius: 6, backgroundColor: '#fff' }]}>Определяем направление телефона…</Text>}
    {place && mapGlKey && <View style={{ position: 'absolute', bottom: 25, left: 8, right: 8, elevation: 4 }}>
      <MapGlPlaceCard key={place.placeId} selected={place} apiKey={mapGlKey}
        maxHeight={Math.min(220, Math.floor((mapHeight || 240) * .42))}
        onClose={() => {
          setPlace(undefined);
          webView.current?.injectJavaScript('window.clearRoadPlace?.(); true;');
        }} />
    </View>}
  </View>;
  return expanded ? <Modal visible onRequestClose={() => reopen(false)}>
    <SafeAreaView style={ui.page}>
      <View style={{ flex: 1, padding: 12, gap: 10 }}>
        <Button label={picking ? 'Готово' : 'Свернуть карту'} secondary onPress={() => reopen(false)} />
        {map}
      </View>
    </SafeAreaView>
  </Modal> : <>
    {map}
    <Button label="Карта на весь экран" secondary onPress={() => reopen(true)} />
    {fallback && mapGlKey && <Button label="Вернуться к карте 2ГИС" secondary onPress={() => reopen(false, false)} />}
  </>;
}

function makeSource(config: MapConfig, useMapGl: boolean) {
  return { html: useMapGl && mapGlKey ? mapGlHtml(config, mapGlKey) : mapHtml(config),
    baseUrl: 'https://bebrakaa.github.io/mobile_project/' };
}
