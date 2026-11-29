import { defaultRightsStatement, rightsStatement } from '@cartazes/publication/rights';
import type { PublishedFilm } from './archive.ts';

export const rightsContactPath = '/sobre/#correcao-ou-retirada';

type PosterMetadata = Pick<PublishedFilm, 'rights_statement' | 'rights_holder' | 'reproduction_credit' | 'alt_text'>
  & { poster: Pick<PublishedFilm['poster'], 'path'> };

export function imageMetadata(film: PosterMetadata, site: URL) {
  const { code, uri } = rightsStatement(film.rights_statement);
  const evaluated = code !== defaultRightsStatement;
  return {
    '@type': 'ImageObject',
    contentUrl: new URL(`/${film.poster.path}`, site).href,
    description: film.alt_text,
    creditText: film.reproduction_credit?.trim() || undefined,
    acquireLicensePage: new URL(rightsContactPath, site).href,
    // A rights statement describes the status of the Cartaz and grants no license.
    usageInfo: evaluated ? uri.replace(/^http:/, 'https:') : undefined,
    copyrightNotice: evaluated ? film.rights_holder?.trim() || undefined : undefined,
  };
}

// Google requires at least a credit, creator, copyright notice or license for Image Metadata.
export function creditedImages(films: PosterMetadata[], site?: URL) {
  return site ? films.map(film => imageMetadata(film, site))
    .filter(image => image.creditText || image.copyrightNotice) : [];
}
