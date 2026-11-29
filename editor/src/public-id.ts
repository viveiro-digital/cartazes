export function newPublicId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(7)),
    value => '0123456789abcdefghjkmnpqrstvwxyz'[value & 31]).join('');
}
