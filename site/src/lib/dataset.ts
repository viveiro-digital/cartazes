import metadata from '../../../config/dataset.json' with { type: 'json' };

function publishedUrl(value: string, field: string) {
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`Dataset aberto habilitado: preencha dataset.${field} com uma URL HTTPS pública em config/site.json.`);
  }
  return url.href;
}

export function describeDataset(config: { enabled: boolean; releaseUrl: string; downloadUrl?: string }) {
  if (!config.enabled) return undefined;
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: metadata.title,
    description: metadata.description,
    url: publishedUrl(config.releaseUrl, 'releaseUrl'),
    license: metadata.license,
    citation: [metadata.ancineCredit, 'Wikidata'],
    creator: { '@type': 'Organization', name: 'Acervo de Cartazes' },
    distribution: config.downloadUrl ? {
      '@type': 'DataDownload',
      contentUrl: publishedUrl(config.downloadUrl, 'downloadUrl'),
      encodingFormat: 'application/zip',
    } : undefined,
  };
}
