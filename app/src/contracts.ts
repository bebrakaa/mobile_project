import { z } from 'zod';

export const statusSchema = z.enum(['PENDING', 'ACCEPTED', 'INSPECTED', 'ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'REJECTED']);
const id = z.int().positive();
const count = z.int().nonnegative();
const date = z.iso.datetime();
const person = z.object({ id: z.string(), name: z.string() });
const district = z.object({ id: z.string(), name: z.string() });
export const roleSchema = z.enum(['RESIDENT', 'MODERATOR', 'INSPECTOR', 'ENGINEER', 'CONTRACTOR', 'ANALYST', 'ADMIN', 'GIS', 'ROAD_USER']);
export const userSchema = person.extend({ email: z.email(), role: roleSchema });
export const sessionSchema = z.object({ user: userSchema, token: z.string().min(1) });
export const defectTypeSchema = z.object({ id: z.string(), label: z.string(), weight: z.int(), rateKopecks: count.optional() });
export const catalogSchema = z.object({
  types: z.array(defectTypeSchema),
  districts: z.array(district),
});
const mapReport = z.object({
  id, status: statusSchema, type: z.object({ label: z.string(), id: z.string().optional() }),
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
});
const report = mapReport.extend({
  version: id, address: z.string(), createdAt: date, priority: z.number().nullable(),
  deadlineState: z.enum(['ON_TIME', 'DUE_SOON', 'OVERDUE', 'DONE', 'LATE']).nullable(),
  task: z.object({ deadline: date, completedAt: date.nullable(), instruction: z.string().optional() }).nullable(),
});
export const ratingSchema = z.object({ score: z.int().min(1).max(5), comment: z.string().nullable(), createdAt: date });
const revision = z.object({
  number: id, instruction: z.string(), area: z.number(), rateKopecks: count, costKopecks: count,
  deadline: date, issuedAt: date, acceptedAt: date.nullable(), contractor: person, issuer: z.object({ name: z.string() }),
  submissions: z.array(z.object({ area: z.number(), note: z.string(), photoId: z.string(), submittedAt: date })),
});
export const reportDetailSchema = report.extend({
  description: z.string(), severity: z.number().nullable(), area: z.number().nullable(), inspectionNote: z.string().nullable(),
  inspector: person.nullable(),
  photos: z.array(z.object({ id: z.string(), kind: z.enum(['BEFORE', 'AFTER', 'INSPECTION']) })),
  history: z.array(z.object({ status: statusSchema, note: z.string().nullable(), createdAt: date, actor: z.object({ name: z.string() }).optional() })),
  inspectedAt: date.nullable().optional(), isPublic: z.boolean().optional(),
  priorityFactors: z.object({ formula: id, typeWeight: count, severity: count, roadWeight: count, dailyTraffic: count.nullable(), trafficPoints: count, total: count }).nullable().optional(),
  rating: ratingSchema.nullable(),
  road: person.nullable().optional(), roadMeter: count.nullable().optional(), asset: person.nullable().optional(),
  zone: person.extend({ contractorId: z.string().nullable().optional() }).nullable().optional(),
  task: z.object({ deadline: date, completedAt: date.nullable(), instruction: z.string().optional(),
    contractor: person.nullable().optional(), revisions: z.array(revision).optional() }).nullable(),
});
export const pageSchema = z.object({ items: z.array(report), before: id.nullable() });
export const mapSchema = z.array(mapReport);
export const inspectorsSchema = z.array(person);
export const reportIdSchema = z.object({ id });
export const nearbySchema = z.array(z.object({ id, address: z.string(), distance: count }));
export const statsSchema = z.object({
  counts: z.partialRecord(statusSchema, count), overdue: count, districts: z.array(district),
});
export const updatesSchema = z.object({
  items: z.array(z.object({
    id, status: statusSchema, createdAt: date, readAt: date.nullable(), note: z.string().nullable(),
    defect: z.object({ id, address: z.string() }),
  })),
  unread: count, before: id.nullable(),
});
export const emptySchema = z.undefined();
const coordinate = z.tuple([z.number(), z.number()]);
const geometrySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('LineString'), coordinates: z.array(coordinate) }),
  z.object({ type: z.literal('Point'), coordinates: coordinate }),
  z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(coordinate)) }),
]);
const wearFactors = z.object({ installedYear: count, material: z.enum(['STEEL', 'ALUMINUM', 'COMPOSITE']), freezeDays: count, dailyTraffic: count });
export const geoFeatureSchema = z.object({ id: z.string(), version: id, kind: z.enum(['ROAD', 'ASSET', 'ZONE']),
  name: z.string(), category: z.string(), geometry: geometrySchema, startMeter: count.nullable(),
  roadWeight: count.nullable().optional(), traffic: count.nullable().optional(), wearFactors: wearFactors.nullable().optional(),
  contractorId: z.string().nullable(), updatedAt: date });
export const geoPageSchema = z.object({ features: z.array(geoFeatureSchema), limited: z.boolean() });
const point = z.object({ latitude: z.number(), longitude: z.number() });
export const inspectionRouteSchema = z.object({ start: point, points: z.array(point.extend({ id, address: z.string(), legMeters: count })), limited: z.boolean() });
const voteSchema = z.object({ votes: count, voted: z.boolean() });
const complaintStatus = z.enum(['PENDING', 'KEPT', 'HIDDEN']);
export const mapComplaintSchema = z.object({ status: complaintStatus });
export const mapComplaintReason = z.enum(['WRONG_LOCATION', 'PERSONAL_DATA', 'ABUSE', 'OTHER']);
export type MapComplaintReason = z.infer<typeof mapComplaintReason>;
export const mapComplaintQueueSchema = z.array(z.object({
  id, defectId: id, reason: mapComplaintReason, note: z.string().nullable(), createdAt: date,
  defect: point.extend({ isPublic: z.boolean(), type: z.object({ label: z.string() }) }),
}));
export const publicMapSchema = z.object({ points: z.array(mapReport.extend({
  ...voteSchema.shape, complaintStatus: complaintStatus.optional(),
})), limited: z.boolean() });
export const publicVoteSchema = voteSchema;
export const analyticsSchema = z.object({
  reports: count, meanDecisionMinutes: z.number().nullable(), scheduled: count, closed: count, onTime: count, overdue: count,
  plannedKopecks: z.string().regex(/^\d+$/), acceptedKopecks: z.string().regex(/^\d+$/), districts: z.array(district),
  ranking: z.array(z.object({ name: z.string(), closed: count, rated: count, onTime: count,
    quality: z.number().nullable(), plannedKopecks: z.string().regex(/^\d+$/), score: count.nullable() })),
  heat: z.array(point.extend({ count })), heatLimited: z.boolean(),
});
export const registryPageSchema = z.object({ before: id.nullable(), rows: z.array(z.object({ id, status: statusSchema, priority: z.number().nullable(),
  createdAt: date, type: z.object({ label: z.string() }), district: z.object({ name: z.string() }).nullable(),
  deadlineState: z.enum(['ON_TIME', 'DUE_SOON', 'OVERDUE', 'DONE', 'LATE']).nullable(),
})) });
export const wearReportSchema = z.object({ items: z.array(z.object({ id: z.string(), name: z.string(), factors: wearFactors,
  age: count, score: count })), limited: z.boolean() });
export const accountSchema = userSchema.extend({ blockedAt: date.nullable() });
export const accountPageSchema = z.object({ accounts: z.array(accountSchema), after: z.string().nullable() });
export const auditPageSchema = z.object({ rows: z.array(z.object({ id, action: z.string(), subject: z.string(),
  details: z.record(z.string(), z.unknown()), createdAt: date, actor: z.object({ name: z.string() }) })), before: id.nullable() });
export const apiErrorSchema = z.object({
  message: z.string(),
  fields: z.array(z.object({ field: z.string() })).optional(),
});

export type Status = z.infer<typeof statusSchema>;
export type User = z.infer<typeof userSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export type MapReport = z.infer<typeof mapReport>;
export type Report = z.infer<typeof report>;
export type ReportDetail = z.infer<typeof reportDetailSchema>;
export type Rating = z.infer<typeof ratingSchema>;
export type Page = z.infer<typeof pageSchema>;
export type UpdatesPage = z.infer<typeof updatesSchema>;
export type ReportUpdate = UpdatesPage['items'][number];
export type NearbyReport = z.infer<typeof nearbySchema>[number];
export type GeoFeature = z.infer<typeof geoFeatureSchema>;
export type InspectionRoute = z.infer<typeof inspectionRouteSchema>;
export type WearFactors = z.infer<typeof wearFactors>;
export type PublicMapData = z.infer<typeof publicMapSchema>;
export type AnalyticsData = z.infer<typeof analyticsSchema>;
export type HeatCell = AnalyticsData['heat'][number];
export type WearData = z.infer<typeof wearReportSchema>;
export type RegistryPage = z.infer<typeof registryPageSchema>;
export type Stats = z.infer<typeof statsSchema>;
