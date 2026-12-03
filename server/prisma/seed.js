import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { readRetention } from '../src/retention.ts';

const { closesAt } = readRetention(process.env);
if (closesAt !== undefined && Date.now() >= closesAt) {
  console.log('Учебный стенд закрыт. Начальные данные не создаются.');
  process.exit(0);
}
const db = new PrismaClient();

try {
  const types = [
    { id: 'pavement', label: 'Дорожное покрытие', weight: 2, rateKopecks: 145_000 },
    { id: 'marking', label: 'Дорожная разметка', weight: 1, rateKopecks: 110_000 },
    { id: 'sign', label: 'Дорожный знак', weight: 3, rateKopecks: 290_000 },
    { id: 'signal', label: 'Светофор', weight: 4, rateKopecks: 370_000 },
    { id: 'other', label: 'Другой дефект', weight: 1, rateKopecks: 120_000 },
    // ГОСТ Р 50597-2017, п. 5.2.4 и приложение А. Расценки учебные.
    { id: 'pothole', label: 'Выбоина', weight: 2, rateKopecks: 145_000 },
    { id: 'subsidence', label: 'Просадка покрытия', weight: 2, rateKopecks: 145_000 },
    { id: 'rutting', label: 'Колея', weight: 2, rateKopecks: 145_000 },
  ];
  for (const type of types) {
    await db.defectType.upsert({ where: { id: type.id }, create: type, update: {} });
    await db.defectType.updateMany({ where: { id: type.id, rateKopecks: 0 }, data: { rateKopecks: type.rateKopecks } });
  }
  for (const [id, name] of [['leninsky', 'Ленинский'], ['oktyabrsky', 'Октябрьский'], ['frunzensky', 'Фрунзенский']]) {
    await db.district.upsert({ where: { id }, create: { id, name }, update: { name } });
  }

  const { INSPECTOR_EMAIL, INSPECTOR_PASSWORD, INSPECTOR_NAME = 'Дежурный инспектор',
    CONTRACTOR_EMAIL, CONTRACTOR_PASSWORD, CONTRACTOR_NAME = 'Дорожная служба',
    GIS_EMAIL, GIS_PASSWORD, GIS_NAME = 'ГИС-специалист',
    ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME = 'Администратор',
    MODERATOR_EMAIL, MODERATOR_PASSWORD, MODERATOR_NAME = 'Модератор',
    ENGINEER_EMAIL, ENGINEER_PASSWORD, ENGINEER_NAME = 'Инженер',
    ANALYST_EMAIL, ANALYST_PASSWORD, ANALYST_NAME = 'Аналитик' } = process.env;
  for (const account of [
    { email: INSPECTOR_EMAIL, password: INSPECTOR_PASSWORD, name: INSPECTOR_NAME, role: 'INSPECTOR' },
    { email: CONTRACTOR_EMAIL, password: CONTRACTOR_PASSWORD, name: CONTRACTOR_NAME, role: 'CONTRACTOR' },
    { email: GIS_EMAIL, password: GIS_PASSWORD, name: GIS_NAME, role: 'GIS' },
    { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: ADMIN_NAME, role: 'ADMIN' },
    { email: MODERATOR_EMAIL, password: MODERATOR_PASSWORD, name: MODERATOR_NAME, role: 'MODERATOR' },
    { email: ENGINEER_EMAIL, password: ENGINEER_PASSWORD, name: ENGINEER_NAME, role: 'ENGINEER' },
    { email: ANALYST_EMAIL, password: ANALYST_PASSWORD, name: ANALYST_NAME, role: 'ANALYST' },
  ]) {
    if (!account.email && !account.password) continue;
    if (!account.email?.includes('@') || !account.password || account.password.length < 12
      || Buffer.byteLength(account.password) > 72) {
      throw new Error(`Укажите email и пароль для ${account.role} длиной от 12 символов и не более 72 байт.`);
    }
    const email = account.email.trim().toLowerCase();
    const existing = await db.user.findUnique({ where: { email } });
    if (existing && existing.role !== account.role) throw new Error('Email уже занят аккаунтом с другой ролью.');
    if (!existing) {
      await db.user.create({
        data: { email, name: account.name, passwordHash: await bcrypt.hash(account.password, 12), role: account.role },
      });
    }
  }
} finally {
  await db.$disconnect();
}
