import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { type MapReport, type Point } from './api';
import type { GeoFeature, HeatCell, InspectionRoute } from './contracts';
import { Button, ui } from './ui';

const city = { latitude: 56.129, longitude: 40.407 };
const tileUrl = process.env.EXPO_PUBLIC_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileAttribution = process.env.EXPO_PUBLIC_TILE_ATTRIBUTION || '© OpenStreetMap contributors';

function mapHtml(center: Point, points: MapReport[], picking: boolean, selected: Point | null, layers: GeoFeature[], heat: HeatCell[], route?: InspectionRoute, location?: Point) {
  const config = JSON.stringify({ center, points, picking, selected, tileUrl, tileAttribution, layers, heat, route, location }).replace(/</g, '\\u003c');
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
      const layerColors = { ROAD: '#28496e', ASSET: '#684389', ZONE: '#30785b' };
      data.layers.forEach(feature => {
        const style = { color: layerColors[feature.kind], weight: feature.kind === 'ZONE' ? 2 : 4, fillOpacity: .16 };
        const layer = L.geoJSON(feature.geometry, { style, pointToLayer: (_feature, position) => L.circleMarker(position, { ...style, radius: 6, fillOpacity: .85 }) });
        const title = document.createElement('span');
        title.textContent = feature.name + ' · ' + feature.category;
        layer.bindTooltip(title).addTo(map);
      });
      data.heat.forEach(cell => {
        const color = cell.count >= 10 ? '#a6271d' : cell.count >= 4 ? '#bf5914' : '#c98625';
        const circle = L.circle([cell.latitude, cell.longitude], { radius: 220, color, weight: 1, fillOpacity: Math.min(.76, .22 + .06 * cell.count) }).addTo(map);
        circle.bindTooltip(cell.count + ' деф.');
      });
      if (data.heat.length > 1) map.fitBounds(data.heat.map(cell => [cell.latitude, cell.longitude]), { padding: [24,24], maxZoom: 15 });
      const marker = (point, color) => L.circleMarker([point.latitude, point.longitude], {
        radius: 9, color: 'white', weight: 2, fillColor: color, fillOpacity: 1,
      }).addTo(map);
      data.points.forEach(point => marker(point, '#a34311').on('click', () => send({ id: point.id })));
      const extent = data.location ? [...data.points, data.location] : data.points;
      if (extent.length > 1) map.fitBounds(extent.map(point => [point.latitude, point.longitude]), { padding: [24,24], maxZoom: 15 });
      if (data.route?.points.length) {
        const coordinates = [data.route.start, ...data.route.points].map(point => [point.latitude, point.longitude]);
        L.polyline(coordinates, { color: '#166a82', weight: 4, dashArray: '7 6', interactive: false }).addTo(map);
        data.route.points.forEach((point, i) => {
          const label = document.createElement('span');
          label.textContent = String(i + 1);
          marker(point, '#166a82').bindTooltip(label, { permanent: true, direction: 'top' }).on('click', () => send({ id: point.id }));
        });
        map.fitBounds(coordinates, { padding: [24, 24], maxZoom: 16 });
      }
      if (data.location) marker(data.location, '#145f9f').bindTooltip('Моё местоположение');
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

export function ReportMap({ initial, reports, onPick, onOpen, layers, route, location, heat }: {
  initial?: Point | null; reports?: MapReport[]; onPick?: (point: Point) => void; onOpen?: (id: number) => void;
  layers?: GeoFeature[]; route?: InspectionRoute; location?: Point; heat?: HeatCell[];
}) {
  const [failed, setFailed] = useState(false);
  const picking = Boolean(onPick);
  const source = useMemo(() => ({
    html: mapHtml(initial ?? location ?? route?.start ?? reports?.[0] ?? heat?.[0] ?? city, reports ?? [], picking, picking ? initial ?? null : null, layers ?? [], heat ?? [], route, location),
    baseUrl: 'https://bebrakaa.github.io/mobile_project/',
  }), [initial, reports, picking, layers, route, location, heat]);
  return <View style={[ui.card, { padding: 0, overflow: 'hidden', height: picking ? 230 : 370 }]}>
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
