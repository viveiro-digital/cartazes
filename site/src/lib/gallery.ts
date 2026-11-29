export const galleryPageSize = 12;
export const galleryPath = (page: number) => page === 1 ? '/' : `/pagina/${page}/`;
export const galleryPageNumber = (index: number) => Math.floor(index / galleryPageSize) + 1;
export const posterAnchor = (publicId: string) => `cartaz-${publicId}`;
