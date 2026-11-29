import { z } from 'zod';

const password = z.string().min(12).refine(value => Buffer.byteLength(value) <= 72, 'Пароль должен занимать не более 72 байт.');
const email = z.email().max(254).transform(value => value.toLowerCase());

export const loginInput = z.object({ email, password: z.string().min(1).max(256) });
export const registerInput = z.object({ email, password, name: z.string().trim().min(2).max(100) });

const photo = z.string().max(5_600_000).refine(value => /^[A-Za-z0-9+/]+={0,2}$/.test(value)).transform((value, context) => {
  const data = Buffer.from(value, 'base64');
  const jpeg = data.length > 4 && data[0] === 255 && data[1] === 216 && data[2] === 255
    && data.at(-2) === 255 && data.at(-1) === 217;
  const png = data.length > 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if ((!jpeg && !png) || data.length > 4 * 1024 * 1024) {
    context.addIssue({ code: 'custom', message: 'Приложите JPEG или PNG размером до 4 МБ.' });
    return z.NEVER;
  }
  return { data, mime: jpeg ? 'image/jpeg' : 'image/png' };
});

export const reportInput = z.object({
  requestKey: z.uuid(),
  typeId: z.string().min(1).max(60),
  districtId: z.string().min(1).max(60).optional(),
  description: z.string().trim().min(10).max(1500),
  address: z.string().trim().min(3).max(250),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  photo,
});

export const status = z.enum(['PENDING', 'ACCEPTED', 'INSPECTED', 'ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'REJECTED']);
export const transitionInput = z.object({
  status,
  version: z.number().int().positive(),
  confirmed: z.boolean().optional(),
  note: z.string().trim().min(3).max(1500).optional(),
  inspectorId: z.uuid().optional(),
  typeId: z.string().min(1).max(60).optional(),
  publish: z.boolean().optional(),
  photo: photo.optional(),
});

export const inspectionInput = z.object({
  version: z.number().int().positive(),
  severity: z.number().int().min(1).max(3),
  area: z.number().positive().max(100_000),
  note: z.string().trim().min(3).max(1500),
  typeId: z.string().min(1).max(60).optional(),
  photo,
});

export const workOrderInput = z.object({
  version: z.number().int().positive(),
  contractorId: z.uuid(),
  instruction: z.string().trim().min(3).max(1000),
  area: z.number().positive().max(100_000),
  deadline: z.iso.datetime().transform(value => new Date(value)),
});

export const workResultInput = z.object({
  version: z.number().int().positive(),
  area: z.number().positive().max(100_000),
  note: z.string().trim().min(3).max(1500),
  photo,
});
