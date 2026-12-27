import { APPLICATION_LOGOS } from '@server/constants/applicationLogo';
import { getApplicationLogoPath } from '@server/lib/applicationLogoFiles';
import { readFile } from 'node:fs/promises';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ filename: string }> }
) {
  const { filename } = await params;
  const logo = Object.values(APPLICATION_LOGOS).find(
    (logo) => logo.filename === filename
  );
  const headers = { 'Cache-Control': 'no-store' };
  if (!logo) return new Response(null, { status: 404, headers });

  try {
    const image = await readFile(getApplicationLogoPath(logo.filename));
    return new Response(new Uint8Array(image), {
      headers: {
        ...headers,
        'Content-Type': 'image/png',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'EISDIR') {
      return new Response(null, { status: 404, headers });
    }
    throw error;
  }
}
