// Copies prisma/sql/constraints.sql into a migration ordered after "init".
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';

const root = 'prisma/migrations';
const names = existsSync(root) ? readdirSync(root) : [];

if (!names.some((name) => name.endsWith('_init'))) {
  console.error('No init migration found. Run "npm run db:init".');
  process.exit(1);
}
if (!names.some((name) => name.endsWith('_constraints'))) {
  // One second ahead, so it always sorts after an init created this same second.
  const stamp = new Date(Date.now() + 1000).toISOString().replace(/\D/g, '').slice(0, 14);
  mkdirSync(`${root}/${stamp}_constraints`);
  copyFileSync('prisma/sql/constraints.sql', `${root}/${stamp}_constraints/migration.sql`);
}
