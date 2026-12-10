import type { MapConfig } from './map-browser';

export function mapGlHtml(data: MapConfig, key: string) {
  const config = JSON.stringify({ data, key }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="ru"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>html,body,#map{width:100%;height:100%;margin:0;overflow:hidden}#map{touch-action:none;background:#ebeff0}
  #hint{position:absolute;left:8px;bottom:34px;max-width:75%;padding:6px 8px;background:#fff;border-radius:6px;font:13px system-ui;pointer-events:none}</style>
  <div id="map" aria-label="Карта дорожных дефектов"></div><div id="hint" role="status" hidden></div>
  <script id="config" type="application/json">${config}</script>
  <script src="https://mapgl.2gis.com/api/js/v1"></script>
  <script>
  const send = value => window.ReactNativeWebView.postMessage(JSON.stringify(value));
  try {
    const config = JSON.parse(document.getElementById('config').textContent);
    let data = config.data;
    const container = document.getElementById('map');
    const hint = document.getElementById('hint');
    const xy = point => [point.longitude, Math.max(-85, Math.min(85, point.latitude))];
    const map = new mapgl.Map(container, {
      key: config.key, center: data.viewport?.center ?? xy(data.center), zoom: data.viewport?.zoom ?? 14,
      rotation: data.viewport?.rotation ?? 0, enableTrackResize: true, disablePitchByUserInteraction: true,
    });
    const notice = new MutationObserver(() => {
      if (!container.innerText.includes('Your MapGL key is invalid')) return;
      notice.disconnect();
      send({ mapError: true });
    });
    notice.observe(container, { childList: true, subtree: true, characterData: true });
    const overlays = [];
    let pin;
    let locationMarker;
    let heading = null;
    let targetHeading;
    let headingFrame;
    let lastHeadingFrame;
    let gestureStart;
    let northAngle = 0;
    const updateBearing = () => {
      const [longitude, latitude] = map.getCenter();
      const [x, y] = map.project([longitude, latitude]);
      const [northX, northY] = map.project([longitude, latitude + .0001]);
      northAngle = Math.atan2(northX - x, y - northY) * 180 / Math.PI;
      if (heading !== null) locationMarker?.setRotation(heading + northAngle);
    };
    const locationIcon = direction => 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><circle cx="15" cy="15" r="12" fill="#145f9f" stroke="white" stroke-width="2"/>' +
      (direction === null ? '' : '<path d="M15 6l6 14-6-3-6 3z" fill="white"/>') + '</svg>');
    let handledEvent;
    const selectedPoint = event => {
      const [longitude, latitude] = event.lngLat;
      const point = { latitude, longitude: ((longitude + 540) % 360) - 180 };
      data = { ...data, selected: point };
      if (pin) pin.setCoordinates(xy(point));
      else pin = marker(point, '#a34311', 5);
      send(point);
    };
    const handled = (object, handler) => {
      object.on('click', event => {
        handledEvent = event.originalEvent;
        if (data.picking) selectedPoint(event);
        else handler(event);
      });
    };
    const add = object => { overlays.push(object); return object; };
    const marker = (point, color, zIndex, label) => add(new mapgl.Marker(map, {
      coordinates: xy(point), zIndex,
      icon: 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><circle cx="11" cy="11" r="9" fill="' +
        color + '" stroke="white" stroke-width="2"/></svg>'),
      size: [22, 22], anchor: [11, 11],
      label: label ? { text: label, offset: [0, -19], fontSize: 13, color: '#174150', haloColor: '#ffffff', haloRadius: 2 } : undefined,
    }));
    const fit = (points, maxZoom = 15) => {
      if (!points.length) return;
      const coords = points.map(xy);
      const longitudes = coords.map(point => point[0]);
      const latitudes = coords.map(point => point[1]);
      const west = Math.min(...longitudes), east = Math.max(...longitudes);
      const south = Math.min(...latitudes), north = Math.max(...latitudes);
      if (west === east && south === north) { map.setCenter(coords[0]); return; }
      map.fitBounds({ southWest: [west, south], northEast: [east, north] }, {
        padding: { top: 32, right: 42, bottom: 32, left: 32 }, maxZoom,
      });
    };
    const showHint = text => { hint.textContent = text; hint.hidden = !text; };
    function draw() {
      for (const item of overlays.splice(0)) item.destroy();
      const colors = { ROAD: '#28496e', ASSET: '#684389', ZONE: '#30785b' };
      for (const layer of data.layers) {
        const geometry = layer.geometry;
        const color = colors[layer.kind];
        let object;
        if (geometry.type === 'LineString') {
          object = add(new mapgl.Polyline(map, { coordinates: geometry.coordinates, color, width: 3, dashLength: 6, gapLength: 4, zIndex: 2 }));
        } else if (geometry.type === 'Polygon') {
          object = add(new mapgl.Polygon(map, { coordinates: geometry.coordinates, color: color + '30', strokeColor: color, strokeWidth: 2, zIndex: 1 }));
        } else if (geometry.type === 'Point') {
          object = marker({ longitude: geometry.coordinates[0], latitude: geometry.coordinates[1] }, color, 3);
        }
        if (object) handled(object, () => showHint(layer.name + ' · ' + layer.category));
      }
      for (const cell of data.heat) {
        const color = cell.count >= 10 ? '#a6271d' : cell.count >= 4 ? '#bf5914' : '#c98625';
        const area = add(new mapgl.Circle(map, { coordinates: xy(cell), radius: 220, color: color + '55', strokeColor: color, strokeWidth: 1, zIndex: 1 }));
        handled(area, () => showHint(cell.count + ' деф.'));
      }
      for (const point of data.points) handled(marker(point, '#a34311', 4), () => send({ id: point.id }));
      if (data.route?.points.length) {
        const coordinates = [data.route.start, ...data.route.points].map(xy);
        add(new mapgl.Polyline(map, { coordinates, color: '#166a82', width: 4, dashLength: 7, gapLength: 6, interactive: false, zIndex: 3 }));
        data.route.points.forEach((point, index) =>
          handled(marker(point, '#166a82', 6, String(index + 1)), () => send({ id: point.id })));
      }
      locationMarker = data.location ? add(new mapgl.Marker(map, {
        coordinates: xy(data.location), zIndex: 5, size: [30, 30], anchor: [15, 15],
        icon: locationIcon(heading),
        rotation: heading === null ? 0 : heading + northAngle,
      })) : undefined;
      if (locationMarker) handled(locationMarker, () => showHint('Моё местоположение'));
      pin = data.selected ? marker(data.selected, '#a34311', 5) : undefined;
      if (pin) handled(pin, () => {});
    }
    function fitContent() {
      if (data.route?.points.length) fit([data.route.start, ...data.route.points], 16);
      else if (data.points.length > 1) fit(data.points);
      else if (data.heat.length > 1) fit(data.heat);
    }
    const same = (a, b) => !a || !b ? !a && !b :
      Math.abs(a.latitude - b.latitude) < 1e-6 && Math.abs(a.longitude - b.longitude) < 1e-6;
    window.updateRoadMap = next => {
      const moved = next.location && (data.locationFocus !== next.locationFocus || !same(data.location, next.location));
      const routeChanged = JSON.stringify(data.route) !== JSON.stringify(next.route);
      const selected = next.picking && next.selected && !same(data.selected, next.selected);
      const newPoints = !data.points.length && next.points.length;
      data = next;
      draw();
      if (routeChanged && data.route?.points.length) fitContent();
      else if (moved) { map.setCenter(xy(data.location)); if (map.getZoom() < 15) map.setZoom(15); }
      else if (selected) map.setCenter(xy(data.selected));
      else if (newPoints) { if (data.points.length > 1) fitContent(); else map.setCenter(xy(data.points[0])); }
    };
    const angleDifference = (target, current) => ((target - current + 540) % 360 + 360) % 360 - 180;
    function stopHeadingRotation() {
      targetHeading = undefined;
      lastHeadingFrame = undefined;
      if (headingFrame !== undefined) cancelAnimationFrame(headingFrame);
      headingFrame = undefined;
    }
    function rotateTowardsHeading(now) {
      headingFrame = undefined;
      const rotation = map.getRotation();
      const delta = angleDifference(targetHeading, rotation);
      const elapsed = Math.min(now - (lastHeadingFrame ?? now - 16), 32);
      if (Math.abs(delta) < .4) {
        lastHeadingFrame = undefined;
        return;
      }
      lastHeadingFrame = now;
      const step = Math.max(-elapsed * .22, Math.min(elapsed * .22, delta * (1 - Math.exp(-elapsed / 185))));
      map.setRotation(rotation + step, { duration: 0 });
      headingFrame = requestAnimationFrame(rotateTowardsHeading);
    }
    window.updateRoadHeading = (next, follow) => {
      const iconChanged = (heading === null) !== (next === null);
      heading = next;
      if (iconChanged) locationMarker?.setIcon({ icon: locationIcon(heading), size: [30, 30], anchor: [15, 15] });
      if (!follow || heading === null) stopHeadingRotation();
      else {
        if (targetHeading === undefined || Math.abs(angleDifference(heading, targetHeading)) >= 3) {
          targetHeading = heading;
          if (headingFrame === undefined) headingFrame = requestAnimationFrame(rotateTowardsHeading);
        }
      }
      updateBearing();
    };
    window.resetRoadRotation = () => {
      stopHeadingRotation();
      map.setRotation(0);
    };
    container.addEventListener('touchstart', event => {
      const touch = event.touches[0];
      gestureStart = touch ? [touch.clientX, touch.clientY] : undefined;
    }, { passive: true });
    container.addEventListener('touchmove', event => {
      const touch = event.touches[0];
      if (!touch || !gestureStart) return;
      if (event.touches.length < 2 && Math.hypot(touch.clientX - gestureStart[0], touch.clientY - gestureStart[1]) < 10) return;
      gestureStart = undefined;
      stopHeadingRotation();
      send({ manualMapGesture: true });
    }, { passive: true });
    window.clearRoadPlace = () => map.setSelectedObjects([]);
    map.on('click', event => {
      if (handledEvent && event.originalEvent === handledEvent) return;
      if (event.targetData && event.targetData.type !== 'default') return;
      if (data.picking) { selectedPoint(event); return; }
      showHint('');
      const id = event.targetData?.id ?? event.target?.id;
      if (data.places && typeof id === 'string' && /^\\d{1,24}(?:_[0-9a-f]{1,64})?$/i.test(id)) {
        map.setSelectedObjects([id]);
        send({ placeId: id, coordinates: event.lngLat });
      }
    });
    map.on('move', updateBearing);
    map.on('moveend', () => send({ viewport: { center: map.getCenter(), zoom: map.getZoom(), rotation: map.getRotation() } }));
    map.once('styleloaderror', () => send({ mapError: true }));
    map.once('idle', () => send({ ready: true }));
    draw();
    updateBearing();
    if (!data.viewport) fitContent();
  } catch { send({ mapError: true }); }
  </script></html>`;
}
