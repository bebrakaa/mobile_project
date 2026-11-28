import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

try {
  const types = [
    { id: 'pavement', label: 'Дорожное покрытие', weight: 2 },
    { id: 'marking', label: 'Дорожная разметка', weight: 1 },
    { id: 'sign', label: 'Дорожный знак', weight: 3 },
    { id: 'signal', label: 'Светофор', weight: 4 },
    { id: 'other', label: 'Другой дефект', weight: 1 },
  ];
  for (const type of types) {
    await db.defectType.upsert({ where: { id: type.id }, create: type, update: type });
  }
  for (const [id, name] of [['leninsky', 'Ленинский'], ['oktyabrsky', 'Октябрьский'], ['frunzensky', 'Фрунзенский']]) {
    await db.district.upsert({ where: { id }, create: { id, name }, update: { name } });
  }

  const { INSPECTOR_EMAIL, INSPECTOR_PASSWORD, INSPECTOR_NAME = 'Дежурный инспектор' } = process.env;
  if (INSPECTOR_EMAIL || INSPECTOR_PASSWORD) {
    if (!INSPECTOR_EMAIL?.includes('@') || !INSPECTOR_PASSWORD || INSPECTOR_PASSWORD.length < 12
      || Buffer.byteLength(INSPECTOR_PASSWORD) > 72) {
      throw new Error('Укажите email и пароль инспектора длиной от 12 символов и не более 72 байт.');
    }
    const email = INSPECTOR_EMAIL.trim().toLowerCase();
    const existing = await db.user.findUnique({ where: { email } });
    if (existing && existing.role !== 'INSPECTOR') throw new Error('Email уже занят обычным аккаунтом.');
    if (!existing) {
      await db.user.create({
        data: { email, name: INSPECTOR_NAME, passwordHash: await bcrypt.hash(INSPECTOR_PASSWORD, 12), role: 'INSPECTOR' },
      });
    }
  }
} finally {
  await db.$disconnect();
}
