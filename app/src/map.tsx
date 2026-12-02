import { useMemo, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { type MapReport, type Point } from './api';
import type { GeoFeature, HeatCell, InspectionRoute } from './contracts';
import { Button, ui } from './ui';
import { mapCss, mapScript } from './generated/map-assets';

const city = { latitude: 56.129, longitude: 40.407 };
const tileUrl = process.env.EXPO_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileAttribution = process.env.EXPO_PUBLIC_TILE_ATTRIBUTION || '© OpenStreetMap contributors';

function mapHtml(center: Point, points: MapReport[], picking: boolean, selected: Point | null, layers: GeoFeature[], heat: HeatCell[], route?: InspectionRoute, location?: Point) {
  const config = JSON.stringify({ center, points, picking, selected, tileUrl, tileAttribution, layers, heat, route, location }).replace(/</g, '\u003c');
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <style>${mapCss}html,body,#map{height:100%;margin:0}body{font:15px system-ui;background:#ede9df}.ol-control button{width:32px;height:32px}.ol-attribution{font-size:10px}#map-status,#map-hint{position:absolute;right:6px;top:6px;padding:4px 7px;background:#ffffffed;border-radius:5px;font-size:11px;pointer-events:none}#map-hint{top:auto;bottom:30px;max-width:75%}</style>
  <div id="map"></div><div id="map-status" role="status">Карта дорожных дефектов</div><div id="map-hint" hidden></div>
  <script id="map-config" type="application/json">${config}</script>
  <script>window.addEventListener('error',function(){window.ReactNativeWebView.postMessage('{"mapError":true}');});</script>
  <script>${mapScript.replace(/<\/script/gi, '<\\/script')}</script></html>`;
}
export function ReportMap({ initial, reports, onPick, onOpen, layers, route, location, heat }: {
  initial?: Point | null; reports?: MapReport[]; onPick?: (point: Point) => void; onOpen?: (id: number) => void;
  layers?: GeoFeature[]; route?: InspectionRoute; location?: Point; heat?: HeatCell[];
}) {
  const [failed, setFailed] = useState(false);
  const { height } = useWindowDimensions();
  const picking = Boolean(onPick);
  const source = useMemo(() => ({
    html: mapHtml(initial ?? location ?? route?.start ?? reports?.[0] ?? heat?.[0] ?? city, reports ?? [], picking, picking ? initial ?? null : null, layers ?? [], heat ?? [], route, location),
    baseUrl: 'https://bebrakaa.github.io/mobile_project/',
  }), [initial, reports, picking, layers, route, location, heat]);
  return <View style={[ui.card, { padding: 0, overflow: 'hidden', height: picking ? 230 : Math.max(240, Math.min(370, height * .47)) }]}>
    {failed ? <View style={{ padding: 12, gap: 12 }}>
      <Text style={ui.muted}>Карта недоступна. Проверьте подключение.</Text>
      <Button label="Повторить загрузку карты" secondary onPress={() => setFailed(false)} />
    </View> :
      <WebView source={source} applicationNameForUserAgent="RoadMonitor/1.0 (+https://bebrakaa.github.io/mobile_project/)"
        originWhitelist={['https://bebrakaa.github.io', 'about:blank']}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url === source.baseUrl}
        onError={() => setFailed(true)} onHttpError={event => {
          if (event.nativeEvent.url === source.baseUrl) setFailed(true);
        }}
        onMessage={({ nativeEvent }) => {
          try {
            const value = JSON.parse(nativeEvent.data);
            if (value.mapError) { setFailed(true); return; }
            if (onPick && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90
              && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180) {
              onPick({ latitude: value.latitude, longitude: value.longitude });
            }
            if (onOpen && (reports?.some(report => report.id === value.id) || route?.points.some(report => report.id === value.id))) onOpen(value.id);
          } catch {
            // A page message that does not match the map events can be ignored.
          }
        }} />}
  </View>;
}
