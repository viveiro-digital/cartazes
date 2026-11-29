import { defaultRightsStatement, rightsStatement } from '@cartazes/publication/rights';
import type { PublishedFilm } from './archive.ts';

export const rightsContactPath = '/sobre/#correcao-ou-retirada';

type PosterMetadata = Pick<PublishedFilm, 'rights_statement' | 'rights_statement_uri' | 'rights_holder' | 'reproduction_credit' | 'alt_text'>
  & { poster: Pick<PublishedFilm['poster'], 'path'> };

const ccLicense = /^https?:\/\/creativecommons\.org\/licenses\/(?:by|by-sa|by-nd|by-nc|by-nc-sa|by-nc-nd)\/(?:[1-4]\.0|2\.5)(?:\/[a-z]{2})?\/?$/;
const ccPublicDomain = /^https?:\/\/creativecommons\.org\/publicdomain\/(?:zero|mark)\/1\.0\/?$/;

export function imageMetadata(film: PosterMetadata, site: URL) {
  const { code } = rightsStatement(film.rights_statement);
  const evaluated = code !== defaultRightsStatement;
  // The Acervo never offers licensing. Only explicit CC licenses or public-domain instruments qualify.
  const uri = film.rights_statement_uri;
  const license = evaluated && uri && (ccLicense.test(uri) || ccPublicDomain.test(uri)) ? uri : undefined;
  return {
    '@type': 'ImageObject',
    contentUrl: new URL(`/${film.poster.path}`, site).href,
    description: film.alt_text,
    creditText: film.reproduction_credit?.trim() || undefined,
    license,
    copyrightNotice: evaluated ? film.rights_holder?.trim() || undefined : undefined,
  };
}

// Google requires at least a credit, creator, copyright notice or license for Image Metadata.
export function creditedImages(films: PosterMetadata[], site?: URL) {
  return site ? films.map(film => imageMetadata(film, site))
    .filter(image => image.creditText || image.copyrightNotice || image.license) : [];
}
