import { APPLICATION_LOGO_MAX_BYTES } from '@server/constants/applicationLogo';
import { Permission } from '@server/lib/permissions';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import request from 'supertest';

const endpoint = '/api/v1/settings/application-logo';
const publicSettingsUrl = '/api/v1/settings/public';
const filename = 'logo_full.png';
const stackedFilename = 'logo_stacked.png';
const logoUrl = `/branding/${filename}`;
const stackedEndpoint = `${endpoint}/stacked`;
const stackedUrl = `/branding/${stackedFilename}`;

test('validates, serves, replaces, and removes independent PNG logos', async (t) => {
  const png = await readFile('public/favicon-32x32.png');
  const stackedPng = await readFile('public/favicon-16x16.png');
  const directory = await mkdtemp(join(tmpdir(), 'seerr-branding-'));
  const brandingDirectory = join(directory, 'branding');
  process.env.CONFIG_DIRECTORY = directory;
  t.after(() => rm(directory, { recursive: true, force: true }));

  const { default: routes } = await import('@server/routes');
  const { User } = await import('@server/entity/User');
  const { GET } = await import('../../../src/app/branding/[filename]/route');
  const app = express();
  app.use(
    OpenApiValidator.middleware({
      apiSpec: 'seerr-api.yml',
      fileUploader: {
        limits: {
          fileSize: APPLICATION_LOGO_MAX_BYTES + 1,
          files: 1,
          fields: 0,
        },
      },
    })
  );
  app.use((req, _res, next) => {
    const user = new User();
    user.permissions =
      req.get('X-API-Key') === 'admin' ? Permission.ADMIN : Permission.REQUEST;
    req.user = user;
    next();
  });
  app.use('/api/v1', routes);

  const getPublicSettings = async () =>
    (await request(app).get(publicSettingsUrl).expect(200)).body;
  const getLogo = (name: string) =>
    GET(new Request(`http://localhost/branding/${name}`), {
      params: Promise.resolve({ filename: name }),
    });

  assert.equal((await getPublicSettings()).applicationLogo, '');
  assert.equal((await getPublicSettings()).applicationLogoStacked, '');
  assert.equal((await getLogo(filename)).status, 404);
  assert.equal((await getLogo(stackedFilename)).status, 404);

  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'member')
    .attach('logo', png, 'logo.png')
    .expect(403);
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', png, 'logo.png')
    .expect(204);
  assert.equal((await getPublicSettings()).applicationLogo, logoUrl);
  assert.deepEqual(await readdir(brandingDirectory), [filename]);
  const served = await getLogo(filename);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('Content-Type'), 'image/png');
  assert.equal(served.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);

  const tooWide = Buffer.from(png);
  tooWide.writeUInt32BE(4097, 16);
  const badSignature = Buffer.from(png);
  badSignature[0] ^= 1;
  const badChecksum = Buffer.from(png);
  badChecksum[badChecksum.length - 1] ^= 1;
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', tooWide, 'wide.png')
    .expect(400);
  for (const image of [badSignature, png.subarray(0, -12), badChecksum]) {
    await request(app)
      .post(endpoint)
      .set('X-API-Key', 'admin')
      .attach('logo', image, 'logo.png')
      .expect(400);
  }
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', Buffer.alloc(APPLICATION_LOGO_MAX_BYTES + 1), 'large.png')
    .expect(413);
  assert.equal((await getPublicSettings()).applicationLogo, logoUrl);

  await request(app)
    .post(stackedEndpoint)
    .set('X-API-Key', 'member')
    .attach('logo', stackedPng, 'stacked.png')
    .expect(403);
  await request(app)
    .post(stackedEndpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', badChecksum, 'stacked.png')
    .expect(400);
  await request(app)
    .post(stackedEndpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', stackedPng, 'stacked.png')
    .expect(204);
  assert.equal((await getPublicSettings()).applicationLogoStacked, stackedUrl);
  const stacked = await getLogo(stackedFilename);
  assert.equal(stacked.status, 200);
  assert.deepEqual(Buffer.from(await stacked.arrayBuffer()), stackedPng);
  assert.deepEqual(await readFile(join(brandingDirectory, filename)), png);
  assert.equal((await getLogo(`${stackedFilename}.tmp`)).status, 404);

  await request(app)
    .post(stackedEndpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', png, 'stacked-replacement.png')
    .expect(204);
  assert.equal((await getPublicSettings()).applicationLogoStacked, stackedUrl);
  assert.deepEqual(
    await readFile(join(brandingDirectory, stackedFilename)),
    png
  );

  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'admin')
    .attach('logo', stackedPng, 'replacement.png')
    .expect(204);
  assert.equal((await getPublicSettings()).applicationLogo, logoUrl);
  const replaced = await getLogo(filename);
  assert.equal(replaced.status, 200);
  assert.deepEqual(Buffer.from(await replaced.arrayBuffer()), stackedPng);
  assert.deepEqual(
    await readFile(join(brandingDirectory, filename)),
    stackedPng
  );

  await request(app)
    .delete(stackedEndpoint)
    .set('X-API-Key', 'member')
    .expect(403);
  await request(app)
    .delete(stackedEndpoint)
    .set('X-API-Key', 'admin')
    .expect(204);
  assert.equal((await getPublicSettings()).applicationLogoStacked, '');
  assert.equal((await getLogo(stackedFilename)).status, 404);
  assert.equal((await getPublicSettings()).applicationLogo, logoUrl);
  assert.deepEqual(await readdir(brandingDirectory), [filename]);

  await request(app).delete(endpoint).set('X-API-Key', 'member').expect(403);
  await request(app).delete(endpoint).set('X-API-Key', 'admin').expect(204);
  assert.equal((await getPublicSettings()).applicationLogo, '');
  assert.equal((await getLogo(filename)).status, 404);
  assert.deepEqual(await readdir(brandingDirectory), []);
});
