import { APPLICATION_LOGO_MAX_BYTES } from '@server/constants/applicationLogo';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import request from 'supertest';

const webp = Buffer.from(
  'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
  'base64'
);
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1H0z"/></svg>'
);
const endpoint = '/api/v1/settings/application-logo';
const filename = 'logo_full.png';
const logoUrl = `${endpoint}/${filename}`;

test('validates, serves, replaces, and removes persisted PNG logos', async (t) => {
  const png = await readFile('public/favicon-32x32.png');
  const jpeg = await readFile('public/preview.jpg');
  const directory = await mkdtemp(join(tmpdir(), 'seerr-branding-'));
  const brandingDirectory = join(directory, 'branding');
  process.env.CONFIG_DIRECTORY = directory;
  t.after(() => rm(directory, { recursive: true, force: true }));

  const { default: routes, serveApplicationLogo } =
    await import('@server/routes/settings/applicationLogo');
  const { getSettings, default: Settings } =
    await import('@server/lib/settings');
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
  app.get(logoUrl, serveApplicationLogo);
  app.use(endpoint, routes);

  assert.equal(getSettings().fullPublicSettings.applicationLogo, '');
  await request(app).get(logoUrl).expect(404);

  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'test')
    .attach('logo', png, 'logo.svg')
    .expect(204);
  assert.equal(getSettings().fullPublicSettings.applicationLogo, logoUrl);
  assert.deepEqual(await readdir(brandingDirectory), [filename]);
  const persisted = JSON.parse(
    await readFile(join(directory, 'settings.json'), 'utf8')
  );
  assert.equal(new Settings(persisted).main.applicationLogo, filename);
  assert.equal(
    new Settings(persisted).fullPublicSettings.applicationLogo,
    logoUrl
  );
  const served = await request(app)
    .get(logoUrl)
    .expect(200)
    .expect('Content-Type', 'image/png')
    .expect('Cache-Control', 'no-store');
  assert.deepEqual(served.body, png);

  const tooWide = Buffer.from(png);
  tooWide.writeUInt32BE(4097, 16);
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'test')
    .attach('logo', tooWide, 'wide.png')
    .expect(400);
  for (const image of [jpeg, webp, svg, png.subarray(0, -12)]) {
    await request(app)
      .post(endpoint)
      .set('X-API-Key', 'test')
      .attach('logo', image, 'logo.png')
      .expect(400);
  }
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'test')
    .attach('logo', Buffer.alloc(APPLICATION_LOGO_MAX_BYTES + 1), 'large.png')
    .expect(413);
  assert.equal(getSettings().fullPublicSettings.applicationLogo, logoUrl);

  const replacementPng = await readFile('public/favicon-16x16.png');
  await request(app)
    .post(endpoint)
    .set('X-API-Key', 'test')
    .attach('logo', replacementPng, 'replacement.png')
    .expect(204);
  assert.equal(getSettings().fullPublicSettings.applicationLogo, logoUrl);
  const replaced = await request(app)
    .get(logoUrl)
    .expect(200)
    .expect('Content-Type', 'image/png');
  assert.deepEqual(replaced.body, replacementPng);
  assert.deepEqual(
    await readFile(join(brandingDirectory, filename)),
    replacementPng
  );
  assert.deepEqual(await readdir(brandingDirectory), [filename]);

  await request(app).delete(endpoint).set('X-API-Key', 'test').expect(204);
  assert.equal(getSettings().fullPublicSettings.applicationLogo, '');
  await request(app).get(logoUrl).expect(404);
  assert.deepEqual(await readdir(brandingDirectory), []);
});
