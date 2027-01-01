import { Permission } from '@server/lib/permissions';
import { defaultPointsSettings } from '@server/lib/points/config';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import pointsSettingsRoutes from '@server/routes/settings/points';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import session from 'express-session';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import userRoutes from '.';

const app = express();
app.use(express.json());
app.use(
  session({ secret: 'test-secret', resave: false, saveUninitialized: false })
);
app.use(checkUser);
app.use('/auth', authRoutes);
app.use('/user', isAuthenticated(), userRoutes);
app.use(
  '/settings/points',
  isAuthenticated(Permission.ADMIN),
  pointsSettingsRoutes
);
app.use(
  (
    err: { status?: number; message?: string },
    _req: express.Request,
    res: express.Response,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _next: express.NextFunction
  ) => {
    res.status(err.status ?? 500).json({ message: err.message });
  }
);

setupTestDb();
beforeEach(() => {
  getSettings().main.points = { ...defaultPointsSettings };
});
afterEach(() => {
  getSettings().main.points = { ...defaultPointsSettings };
});

async function loginAs(email: string) {
  const agent = request.agent(app);
  await agent
    .post('/auth/local')
    .send({ email, password: 'test1234' })
    .expect(200);
  return agent;
}

describe('points API', () => {
  it('permits user overdrafts and protects adjustment and transaction endpoints', async () => {
    const admin = await loginAs('admin@seerr.dev');
    const user = await loginAs('demo@seerr.dev');
    const own = await user.get('/user/2/points').expect(200);
    assert.equal(own.body.balance, 0);
    await user.post('/user/2/points/adjust').send({ amount: 10 }).expect(403);
    await user.get('/user/1/points/transactions').expect(403);
    await user.get('/settings/points').expect(403);
    const adjustment = await admin
      .post('/user/2/points/adjust')
      .send({ amount: -20, description: 'Test adjustment' })
      .expect(201);
    assert.equal(adjustment.body.balance, -20);
    const history = await user.get('/user/2/points/transactions').expect(200);
    assert.deepEqual(history.body.pageInfo, {
      results: 1,
      page: 1,
      pages: 1,
      pageSize: 25,
    });
    assert.equal(history.body.results[0].sourceAttemptId, undefined);
    await user.get('/user/2/points/transactions?take=0').expect(400);
    await user.get('/user/2/points/transactions?skip=-1').expect(400);
    assert.equal(history.body.results[0].amount, -20);
    assert.equal(history.body.results[0].createdBy, 1);
    await admin.post('/user/2/points/adjust').send({ amount: 0 }).expect(400);
    await admin.post('/user/2/points/adjust').send({ amount: 1.5 }).expect(400);
    await admin
      .post('/user/999/points/adjust')
      .send({ amount: 10 })
      .expect(404);
  });

  it('allows adjustments and updates prices regardless of a legacy feature flag', async (t) => {
    const admin = await loginAs('admin@seerr.dev');
    await admin.post('/user/2/points/adjust').send({ amount: 10 }).expect(201);
    Object.assign(getSettings().main.points, { enabled: false });
    await admin.post('/user/2/points/adjust').send({ amount: 10 }).expect(201);
    const balance = await admin.get('/user/2/points').expect(200);
    assert.deepEqual(balance.body, { ...defaultPointsSettings, balance: 20 });
    t.mock.method(getSettings(), 'save', async () => undefined);
    const prices = { ...defaultPointsSettings, boostCost: 8 };
    const saved = await admin
      .post('/settings/points')
      .send({ ...prices, enabled: false })
      .expect(200);
    assert.deepEqual(saved.body, prices);
    assert.deepEqual(getSettings().main.points, prices);
    await admin
      .post('/settings/points')
      .send({ ...defaultPointsSettings, boostCost: -1 })
      .expect(400);
  });
});
