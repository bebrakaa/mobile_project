import Map from 'ol/Map.js';
import View from 'ol/View.js';
import Feature from 'ol/Feature.js';
import GeoJSON from 'ol/format/GeoJSON.js';
import PointGeometry from 'ol/geom/Point.js';
import LineString from 'ol/geom/LineString.js';
import { circular } from 'ol/geom/Polygon.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import XYZ from 'ol/source/XYZ.js';
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js';
import { fromLonLat, toLonLat } from 'ol/proj.js';
import { boundingExtent } from 'ol/extent.js';
import { defaults as defaultControls } from 'ol/control/defaults.js';
import type { MapReport, Point } from './api';
import type { GeoFeature, HeatCell, InspectionRoute } from './contracts';

export type MapConfig = {
  center: Point; points: MapReport[]; picking: boolean; selected: Point | null;
  tileUrl: string; tileAttribution: string; layers: GeoFeature[]; heat: HeatCell[];
  route?: InspectionRoute; location?: Point;
};

const bridge = window as unknown as { ReactNativeWebView: { postMessage: (value: string) => void } };
const send = (value: unknown) => bridge.ReactNativeWebView.postMessage(JSON.stringify(value));
const data: MapConfig = JSON.parse(document.getElementById('map-config')!.textContent!);
const xy = (point: Point) => fromLonLat([point.longitude, point.latitude]);
const source = new VectorSource();
const view = new View({ center: xy(data.center), zoom: 14, maxZoom: 19 });
const attribution = document.createElement('span');
attribution.textContent = data.tileAttribution;
const map = new Map({ target: 'map', view,
  controls: defaultControls({ attributionOptions: { collapsible: false } }), layers: [
  new TileLayer({ source: new XYZ({ url: data.tileUrl, attributions: attribution.innerHTML, maxZoom: 19 }) }),
  new VectorLayer({ source }),
] });
const hint = document.getElementById('map-hint')!;
map.getViewport()?.setAttribute('aria-label', 'Карта дорожных дефектов');
const fit = (points: Point[], maxZoom = 15) => {
  if (points.length) view.fit(boundingExtent(points.map(xy)), { padding: [24, 24, 24, 24], maxZoom });
};
const marker = (point: Point, color: string, id?: number, label?: string) => {
  const feature = new Feature({ geometry: new PointGeometry(xy(point)), reportId: id });
  feature.setStyle(new Style({
    image: new Circle({ radius: 9, fill: new Fill({ color }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    text: label ? new Text({ text: label, offsetY: -19, font: 'bold 14px sans-serif',
      fill: new Fill({ color: '#163c4b' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) : undefined,
  }));
  source.addFeature(feature);
  return feature;
};
const colors = { ROAD: '#28496e', ASSET: '#684389', ZONE: '#30785b' };
for (const item of data.layers) {
  const feature = new GeoJSON().readFeatures({ type: 'Feature', geometry: item.geometry, properties: {} },
    { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' })[0];
  feature.set('title', item.name + ' · ' + item.category);
  feature.setStyle(new Style({ stroke: new Stroke({ color: colors[item.kind], width: item.kind === 'ZONE' ? 2 : 4 }),
    fill: new Fill({ color: colors[item.kind] + '29' }),
    image: new Circle({ radius: 6, fill: new Fill({ color: colors[item.kind] }) }) }));
  source.addFeature(feature);
}
for (const cell of data.heat) {
  const color = cell.count >= 10 ? '166,39,29' : cell.count >= 4 ? '191,89,20' : '201,134,37';
  const feature = new Feature({ geometry: circular([cell.longitude, cell.latitude], 220).transform('EPSG:4326', 'EPSG:3857'), title: cell.count + ' деф.' });
  feature.setStyle(new Style({ stroke: new Stroke({ color: 'rgb(' + color + ')', width: 1 }),
    fill: new Fill({ color: 'rgba(' + color + ',' + Math.min(.76, .22 + .06 * cell.count) + ')' }) }));
  source.addFeature(feature);
}
if (data.heat.length > 1) fit(data.heat);
data.points.forEach(point => marker(point, '#a34311', point.id));
const extent = data.location ? [...data.points, data.location] : data.points;
if (extent.length > 1) fit(extent);
if (data.route?.points.length) {
  const coordinates = [data.route.start, ...data.route.points];
  const line = new Feature(new LineString(coordinates.map(xy)));
  line.setStyle(new Style({ stroke: new Stroke({ color: '#166a82', width: 4, lineDash: [7, 6] }) }));
  source.addFeature(line);
  data.route.points.forEach((point, i) => marker(point, '#166a82', point.id, String(i + 1)));
  fit(coordinates, 16);
}
if (data.location) marker(data.location, '#145f9f').set('title', 'Моё местоположение');
let pin = data.selected ? marker(data.selected, '#a34311') : undefined;
map.on('singleclick', event => {
  if (data.picking) {
    const [longitude, latitude] = toLonLat(event.coordinate);
    const point = { latitude, longitude: ((longitude + 540) % 360) - 180 };
    if (pin) (pin.getGeometry() as PointGeometry).setCoordinates(xy(point));
    else pin = marker(point, '#a34311');
    send(point);
    return;
  }
  const hits = map.getFeaturesAtPixel(event.pixel, { hitTolerance: 10 });
  const report = hits.find(feature => Number.isInteger(feature.get('reportId')));
  if (report) send({ id: report.get('reportId') });
  else {
    const title = hits.find(feature => feature.get('title'))?.get('title');
    hint.textContent = title || '';
    hint.hidden = !title;
  }
});
send({ ready: true });
