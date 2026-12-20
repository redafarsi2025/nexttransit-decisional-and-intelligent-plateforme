// Applique les migrations en attente sur la base locale.
import { join } from 'node:path';
import { migrate, root } from './database.ts';

process.loadEnvFile(join(root, '.env'));
const url = process.env['DATABASE_URL_OWNER'];
if (!url) throw new Error('DATABASE_URL_OWNER est absente : lancer « pnpm db:init »');
migrate(url);
