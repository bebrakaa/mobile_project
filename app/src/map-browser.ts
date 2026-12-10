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
  route?: InspectionRoute; location?: Point; locationFocus?: number; places?: boolean;
  viewport?: { center: number[]; zoom: number; rotation?: number };
};

const bridge = window as unknown as {
  ReactNativeWebView: { postMessage: (value: string) => void };
  updateRoadMap: (config: MapConfig) => void;
};
const send = (value: unknown) => bridge.ReactNativeWebView.postMessage(JSON.stringify(value));
let data: MapConfig = JSON.parse(document.getElementById('map-config')!.textContent!);
const xy = (point: Point) => fromLonLat([point.longitude, point.latitude]);
const source = new VectorSource();
const view = new View({ center: data.viewport ? fromLonLat(data.viewport.center) : xy(data.center), zoom: data.viewport?.zoom ?? 14, maxZoom: 19 });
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
    zIndex: id === undefined ? 3 : 4,
    image: new Circle({ radius: 9, fill: new Fill({ color }), stroke: new Stroke({ color: '#fff', width: 2 }) }),
    text: label ? new Text({ text: label, offsetY: -19, font: 'bold 14px sans-serif',
      fill: new Fill({ color: '#163c4b' }), stroke: new Stroke({ color: '#fff', width: 3 }) }) : undefined,
  }));
  source.addFeature(feature);
  return feature;
};
const colors = { ROAD: '#28496e', ASSET: '#684389', ZONE: '#30785b' };
const geoJson = new GeoJSON();
let pin: Feature<PointGeometry> | undefined;

function render(config: MapConfig) {
  source.clear();
  for (const item of config.layers) {
    const [feature] = geoJson.readFeatures({ type: 'Feature', geometry: item.geometry, properties: {} },
      { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' });
    feature.set('title', item.name + ' · ' + item.category);
    feature.setStyle(new Style({
      zIndex: item.kind === 'ZONE' ? 0 : 1,
      stroke: new Stroke({ color: colors[item.kind], width: item.kind === 'ROAD' ? 3 : 2,
        lineDash: item.kind === 'ROAD' ? [6, 4] : undefined }),
      fill: new Fill({ color: colors[item.kind] + '20' }),
      image: new Circle({ radius: 6, fill: new Fill({ color: colors[item.kind] }), stroke: new Stroke({ color: '#fff', width: 1 }) }),
    }));
    source.addFeature(feature);
  }
  for (const cell of config.heat) {
    const color = cell.count >= 10 ? '166,39,29' : cell.count >= 4 ? '191,89,20' : '201,134,37';
    const feature = new Feature({ geometry: circular([cell.longitude, cell.latitude], 220).transform('EPSG:4326', 'EPSG:3857'), title: cell.count + ' деф.' });
    feature.setStyle(new Style({ stroke: new Stroke({ color: 'rgb(' + color + ')', width: 1 }),
      fill: new Fill({ color: 'rgba(' + color + ',' + Math.min(.76, .22 + .06 * cell.count) + ')' }) }));
    source.addFeature(feature);
  }
  config.points.forEach(point => marker(point, '#a34311', point.id));
  if (config.route?.points.length) {
    const coordinates = [config.route.start, ...config.route.points];
    const line = new Feature(new LineString(coordinates.map(xy)));
    line.setStyle(new Style({ zIndex: 2, stroke: new Stroke({ color: '#166a82', width: 4, lineDash: [7, 6] }) }));
    source.addFeature(line);
    config.route.points.forEach((point, i) => {
      const feature = marker(point, '#166a82', point.id, String(i + 1));
      (feature.getStyle() as Style).setZIndex(5);
    });
  }
  if (config.location) marker(config.location, '#145f9f').set('title', 'Моё местоположение');
  pin = config.selected ? marker(config.selected, '#a34311') : undefined;
}

function samePoint(a?: Point | null, b?: Point | null) {
  if (!a || !b) return !a && !b;
  // Draft coordinates are stored to six decimal places.
  return Math.abs(a.latitude - b.latitude) < 1e-6 && Math.abs(a.longitude - b.longitude) < 1e-6;
}

render(data);
if (!data.viewport) {
  if (data.route?.points.length) fit([data.route.start, ...data.route.points], 16);
  else if (data.points.length > 1) fit(data.points);
  else if (data.heat.length > 1) fit(data.heat);
}
map.on('moveend', () => {
  const center = view.getCenter();
  if (center) send({ viewport: { center: toLonLat(center), zoom: view.getZoom() } });
});

bridge.updateRoadMap = next => {
  const locationChanged = next.location &&
    (data.locationFocus !== next.locationFocus || !samePoint(data.location, next.location));
  const routeChanged = JSON.stringify(data.route) !== JSON.stringify(next.route);
  const pickedExternally = next.picking && next.selected && !samePoint(data.selected, next.selected);
  const receivedFirstPoints = data.points.length === 0 && next.points.length > 0;
  data = next;
  render(data);
  hint.hidden = true;
  if (routeChanged && data.route?.points.length) fit([data.route.start, ...data.route.points], 16);
  else if (locationChanged && data.location) {
    view.setCenter(xy(data.location));
    if ((view.getZoom() ?? 0) < 15) view.setZoom(15);
  }
  else if (pickedExternally && data.selected) view.setCenter(xy(data.selected));
  else if (receivedFirstPoints) {
    if (data.points.length > 1) fit(data.points);
    else view.setCenter(xy(data.points[0]));
  }
};
map.on('singleclick', event => {
  if (data.picking) {
    const [longitude, latitude] = toLonLat(event.coordinate);
    const point = { latitude, longitude: ((longitude + 540) % 360) - 180 };
    if (pin) (pin.getGeometry() as PointGeometry).setCoordinates(xy(point));
    else pin = marker(point, '#a34311');
    data = { ...data, selected: point };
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
