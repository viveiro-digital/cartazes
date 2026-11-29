import { maxImageBytes } from './input.ts';

export const directUploadScript = `
{
const form = document.querySelector('#poster-form');
const fileInput = form.elements.image_file;
const receipt = form.elements.upload_receipt;
const submit = form.querySelector('button[type=submit]');
const status = document.querySelector('#upload-status');
let busy = false;

form.addEventListener('formdata', event => event.formData.delete('image_file'));
form.addEventListener('submit', async event => {
  if (busy) { event.preventDefault(); return; }
  const file = fileInput.files[0];
  if (!file || receipt.value) return;
  event.preventDefault();
  if (form.elements.image_url.value.trim()) {
    status.textContent = 'Escolha um arquivo ou informe um link, preenchendo apenas uma opção.';
    fileInput.focus();
    return;
  }
  if (!form.elements.image_source_name.value.trim()) {
    status.textContent = 'Informe a procedência do arquivo.';
    form.elements.image_source_name.focus();
    return;
  }
  if (!file.size || file.size > ${maxImageBytes}) {
    status.textContent = 'Escolha uma imagem de até 10 MiB.';
    fileInput.focus();
    return;
  }
  busy = true;
  fileInput.disabled = true;
  submit.disabled = true;
  status.textContent = 'Enviando imagem…';
  try {
    const authorization = await fetch(form.action + '/upload', {
      method: 'POST',
      body: new URLSearchParams({ size: String(file.size) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!authorization.ok) throw new Error('Upload authorization failed');
    const { url, contentType, receipt: proof } = await authorization.json();
    const upload = await fetch(url, {
      method: 'PUT', body: file, headers: { 'Content-Type': contentType },
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000),
    });
    if (!upload.ok) throw new Error('Upload failed');
    receipt.value = proof;
  } catch {
    status.textContent = 'O envio não terminou. Seus dados continuam no formulário. Tente novamente.';
  } finally {
    busy = false;
    fileInput.disabled = false;
    submit.disabled = false;
  }
  if (receipt.value) {
    status.textContent = 'Salvando cartaz…';
    form.requestSubmit();
    receipt.value = '';
  }
});
}
`;
