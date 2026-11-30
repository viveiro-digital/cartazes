export const posterTestScript = String.raw`
(() => {
  const form = document.getElementById('poster-form');
  const flag = document.getElementById('poster-test');
  let edited = false;
  flag.addEventListener('change', () => { edited = true; });
  form.addEventListener('change', event => {
    const name = event.target.name;
    if (edited || !['image_url', 'image_source_name', 'image_source_url'].includes(name)) return;
    const tmdbUrl = field => /(?:^|\.)(?:tmdb|themoviedb)\.org$/.test(URL.parse(form.elements[field].value)?.hostname ?? '');
    if (tmdbUrl('image_url') || tmdbUrl('image_source_url') ||
        form.elements.image_source_name.value.trim().toLowerCase() === 'tmdb') flag.checked = true;
  });
})();
`;
