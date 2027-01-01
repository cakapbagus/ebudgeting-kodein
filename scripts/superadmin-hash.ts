import { hashPassword, MIN_PASSWORD_LENGTH } from '../src/server/access/crypto';

const password = process.argv[2];

if (!password) {
  console.error(`Penggunaan: bun run superadmin:hash "<password-minimal-${MIN_PASSWORD_LENGTH}-karakter>"`);
  process.exit(1);
}

if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Password minimal ${MIN_PASSWORD_LENGTH} karakter.`);
  process.exit(1);
}

const hashed = hashPassword(password);
console.log('# Untuk file .env lokal (Bun melakukan ekspansi $ kecuali di-escape):');
console.log(`SUPERADMIN_PASSWORD_HASH=${hashed.replaceAll('$', '\\$')}`);
console.log('\n# Untuk Vercel / Environment Variables dashboard (tanpa escape):');
console.log(`SUPERADMIN_PASSWORD_HASH=${hashed}`);
