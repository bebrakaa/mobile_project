import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { distanceMeters } from './workflow.ts';

const coordinate = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);
const line = z.array(coordinate).min(2).max(400);
const polygon = z.tuple([z.array(coordinate).min(4).max(400)]);
const common = { name: z.string().trim().min(2).max(120), category: z.string().trim().min(2).max(80), version: z.int().positive().optional() };
export const wearInput = z.object({
  installedYear: z.int().min(1950).refine(year => year <= new Date().getUTCFullYear(), 'Год установки не может быть будущим.'),
  material: z.enum(['STEEL', 'ALUMINUM', 'COMPOSITE']),
  freezeDays: z.int().min(0).max(366),
  dailyTraffic: z.int().min(0).max(1_000_000),
});
type Coordinate = z.output<typeof coordinate>;

function same(a: Coordinate, b: Coordinate) { return a[0] === b[0] && a[1] === b[1]; }
function cross(a: Coordinate, b: Coordinate, c: Coordinate) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function onSegment(a: Coordinate, b: Coordinate, p: Coordinate) {
  return Math.abs(cross(a, b, p)) < 1e-12 && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0])
    && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}
function intersects(a: Coordinate, b: Coordinate, c: Coordinate, d: Coordinate) {
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)
    || (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0);
}

export const geoInput = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('ROAD'), startMeter: z.int().min(0).max(10_000_000), roadWeight: z.int().min(1).max(5).default(1),
    traffic: z.int().min(0).max(1_000_000).nullable().default(null), geometry: z.object({ type: z.literal('LineString'), coordinates: line }) }),
  z.object({ ...common, kind: z.literal('ASSET'), wearFactors: wearInput.nullish(), geometry: z.object({ type: z.literal('Point'), coordinates: coordinate }) }),
  z.object({ ...common, kind: z.literal('ZONE'), contractorId: z.uuid().nullable(), geometry: z.object({ type: z.literal('Polygon'), coordinates: polygon }) }),
]).superRefine((feature, context) => {
  if (feature.kind === 'ASSET') return;
  const points = feature.kind === 'ROAD' ? feature.geometry.coordinates : feature.geometry.coordinates[0];
  function reject(message: string) { context.addIssue({ code: 'custom', path: ['geometry'], message }); }
  if (points.slice(1).some((p, i) => same(p, points[i]) || Math.abs(p[0] - points[i][0]) > 180)) {
    reject('Уберите соседние одинаковые вершины и пересечения линии смены дат.');
  }
  if (feature.kind === 'ZONE') {
    if (!same(points[0], points.at(-1)!)) reject('Первая и последняя вершины зоны должны совпадать.');
    let area = 0;
    for (let i = 0; i < points.length - 1; i++) {
      area += cross(points[0], points[i], points[i + 1]);
      for (let j = i + 2; j < points.length - 1; j++) {
        if (i === 0 && j === points.length - 2) continue;
        if (intersects(points[i], points[i + 1], points[j], points[j + 1])) {
          reject('Контур зоны не должен пересекать себя.');
          return;
        }
      }
    }
    if (Math.abs(area) < 1e-12) reject('Зона должна иметь ненулевую площадь.');
  }
});

export function bounds(geometry: z.output<typeof geoInput>['geometry']) {
  const points = geometry.type === 'Point' ? [geometry.coordinates] : geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates;
  return {
    west: Math.min(...points.map(point => point[0])), east: Math.max(...points.map(point => point[0])),
    south: Math.min(...points.map(point => point[1])), north: Math.max(...points.map(point => point[1])),
  };
}

function projectToRoad(point: Coordinate, coordinates: Coordinate[], start: number) {
  let best = { distance: Infinity, meter: start };
  let traveled = start;
  const longitudeScale = Math.cos(point[1] * Math.PI / 180);
  for (let i = 1; i < coordinates.length; i++) {
    const [a, b] = [coordinates[i - 1], coordinates[i]];
    const dx = (b[0] - a[0]) * longitudeScale;
    const dy = b[1] - a[1];
    const fraction = Math.max(0, Math.min(1, ((point[0] - a[0]) * longitudeScale * dx + (point[1] - a[1]) * dy) / (dx ** 2 + dy ** 2)));
    const length = distanceMeters(a[1], a[0], b[1], b[0]);
    const distance = distanceMeters(point[1], point[0], a[1] + dy * fraction, a[0] + (b[0] - a[0]) * fraction);
    if (distance < best.distance) best = { distance, meter: Math.round(traveled + fraction * length) };
    traveled += length;
  }
  return best;
}

function contains(point: Coordinate, ring: Coordinate[]) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = [ring[i - 1], ring[i]];
    if (onSegment(a, b, point)) return true;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export const geoSelect = { id: true, version: true, kind: true, name: true, category: true, geometry: true, startMeter: true,
  roadWeight: true, traffic: true, wearFactors: true, contractorId: true, updatedAt: true } satisfies Prisma.GeoFeatureSelect;

export async function matchGeo(db: Prisma.TransactionClient, latitude: number, longitude: number, previous = -1) {
  const dataset = await db.geoDataset.findUnique({ where: { id: 1 } });
  const geoRevision = dataset?.revision ?? 0;
  if (previous >= geoRevision) return;
  const window = .00055;
  const horizontal = window / Math.max(.08, Math.cos(latitude * Math.PI / 180));
  const candidates = await db.geoFeature.findMany({
    where: { west: { lte: longitude + horizontal }, east: { gte: longitude - horizontal },
      south: { lte: latitude + window }, north: { gte: latitude - window } },
    select: geoSelect, orderBy: { id: 'asc' },
  });
  let road: { id: string; distance: number; meter: number } | undefined;
  let asset: { id: string; distance: number } | undefined;
  let zoneId: string | null = null;
  for (const candidate of candidates) {
    const geometry = candidate.geometry as z.output<typeof geoInput>['geometry'];
    if (geometry.type === 'LineString') {
      const projected = projectToRoad([longitude, latitude], geometry.coordinates, candidate.startMeter ?? 0);
      if (projected.distance <= 50 && (!road || projected.distance < road.distance)) road = { id: candidate.id, ...projected };
    } else if (geometry.type === 'Point') {
      const [lon, lat] = geometry.coordinates;
      const distance = distanceMeters(latitude, longitude, lat, lon);
      if (distance <= 25 && (!asset || distance < asset.distance)) asset = { id: candidate.id, distance };
    } else if (!zoneId && contains([longitude, latitude], geometry.coordinates[0])) zoneId = candidate.id;
  }
  return { geoRevision, roadId: road?.id ?? null, roadMeter: road?.meter ?? null, assetId: asset?.id ?? null, zoneId };
}

export async function refreshGeo(db: PrismaClient, report: { id: number; latitude: number; longitude: number; geoRevision: number }) {
  const updated = await matchGeo(db, report.latitude, report.longitude, report.geoRevision);
  if (!updated) return false;
  await db.defect.updateMany({ where: { id: report.id, geoRevision: { lt: updated.geoRevision } }, data: updated });
  return true;
}

export function inspectionRoute<T extends { id: number; latitude: number; longitude: number }>(points: T[], start: { latitude: number; longitude: number }) {
  const remaining = [...points].sort((a, b) => a.id - b.id);
  const ordered: (T & { legMeters: number })[] = [];
  let current = start;
  while (remaining.length) {
    let nearest = 0;
    let length = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const point = remaining[i];
      const distance = distanceMeters(current.latitude, current.longitude, point.latitude, point.longitude);
      if (distance < length) { nearest = i; length = distance; }
    }
    const [point] = remaining.splice(nearest, 1);
    ordered.push({ ...point, legMeters: Math.round(length) });
    current = point;
  }
  return ordered;
}
