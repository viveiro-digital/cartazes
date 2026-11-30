import { launchState } from '../lib/archive.ts';

export function GET() {
  const launch = launchState();
  return new Response(launch
    ? `User-agent: *\nAllow: /\nSitemap: ${launch.origin}/sitemap.xml\n`
    : 'User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
