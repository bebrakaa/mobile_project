import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { type MapReport, type Point } from './api';
import { ui } from './ui';

const city = { latitude: 56.129, longitude: 40.407 };
const tileUrl = process.env.EXPO_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileAttribution = process.env.EXPO_PUBLIC_TILE_ATTRIBUTION || '© OpenStreetMap contributors';

function mapHtml(center: Point, points: MapReport[], picking: boolean, selected: Point | null) {
  const config = JSON.stringify({ center, points, picking, selected, tileUrl, tileAttribution }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
  <style>html,body,#map{height:100%;margin:0}body{font:15px system-ui;background:#ede9df}#map{display:grid;place-items:center}</style>
  <div id="map">Загрузка карты…</div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
  <script>
    const data = ${config};
    if (!window.L) {
      document.getElementById('map').textContent = 'Картографический слой недоступен';
    } else {
      document.getElementById('map').textContent = '';
      const map = L.map('map').setView([data.center.latitude, data.center.longitude], 14);
      const attribution = document.createElement('span');
      attribution.textContent = data.tileAttribution;
      L.tileLayer(data.tileUrl, { attribution: attribution.innerHTML, maxZoom: 19 }).addTo(map);
      const send = value => window.ReactNativeWebView.postMessage(JSON.stringify(value));
      const marker = (point, color) => L.circleMarker([point.latitude, point.longitude], {
        radius: 9, color: 'white', weight: 2, fillColor: color, fillOpacity: 1,
      }).addTo(map);
      data.points.forEach(point => marker(point, '#a34311').on('click', () => send({ id: point.id })));
      if (data.points.length > 1) map.fitBounds(data.points.map(point => [point.latitude, point.longitude]), { padding: [24,24], maxZoom: 15 });
      let pin = data.selected ? marker(data.selected, '#a34311') : null;
      if (data.picking) map.on('click', ({latlng}) => {
        const point = { latitude: latlng.lat, longitude: ((latlng.lng + 540) % 360) - 180 };
        if (pin) pin.setLatLng([point.latitude, point.longitude]);
        else pin = marker(point, '#a34311');
        send(point);
      });
    }
  </script></html>`;
}

export function ReportMap({ initial, reports, onPick, onOpen }: {
  initial?: Point | null; reports?: MapReport[]; onPick?: (point: Point) => void; onOpen?: (id: number) => void;
}) {
  const [failed, setFailed] = useState(false);
  const picking = Boolean(onPick);
  const source = useMemo(() => ({
    html: mapHtml(initial ?? reports?.[0] ?? city, reports ?? [], picking, initial ?? null),
    baseUrl: 'https://bebrakaa.github.io/mobile_project/',
  }), [initial, reports, picking]);
  return <View style={[ui.card, { padding: 0, overflow: 'hidden', height: picking ? 230 : 370 }]}>
    {failed ? <Text style={[ui.muted, { padding: 12 }]}>Карта недоступна. Проверьте подключение.</Text> :
      <WebView source={source} applicationNameForUserAgent="RoadMonitor/1.0 (+https://bebrakaa.github.io/mobile_project/)"
        originWhitelist={['https://bebrakaa.github.io', 'about:blank']}
        onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url === source.baseUrl}
        onError={() => setFailed(true)} onHttpError={event => {
          if (event.nativeEvent.url === source.baseUrl) setFailed(true);
        }}
        onMessage={({ nativeEvent }) => {
          try {
            const value = JSON.parse(nativeEvent.data);
            if (onPick && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90
              && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180) {
              onPick({ latitude: value.latitude, longitude: value.longitude });
            }
            if (onOpen && reports?.some(report => report.id === value.id)) onOpen(value.id);
          } catch {
            // A page message that does not match the map events can be ignored.
          }
        }} />}
  </View>;
}
