import { readFileSync } from 'node:fs';
import { passwordHash, toHex } from '../src/auth.ts';

const input = readFileSync(0, 'utf8');
const password = input.replace(/\r?\n$/, '');
if (process.stdin.isTTY || password.length < 16 || password.length > 256) {
  throw new Error('Forneça uma senha de 16 a 256 caracteres pela entrada padrão.');
}
const salt = crypto.getRandomValues(new Uint8Array(16));
console.log(`${toHex(salt)}.${toHex(await passwordHash(password, salt))}`);
