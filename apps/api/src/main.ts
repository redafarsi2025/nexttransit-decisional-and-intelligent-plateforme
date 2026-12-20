import { createApp } from './app.js';
import { readConfig } from './config.js';

// 127.0.0.1 et non « localhost », qui peut désigner ::1 sous Windows.
const host = process.env['API_HOST'] ?? '127.0.0.1';
const port = Number(process.env['API_PORT'] ?? 3101);

const app = await createApp(readConfig(process.env));
await app.listen(port, host);
console.log(`API prête : http://${host}:${String(port)}/health`);
