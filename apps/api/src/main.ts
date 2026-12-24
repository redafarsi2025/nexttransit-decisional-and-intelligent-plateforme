import { settingsFile } from '@nexttransit/settings';
import { createApp } from './app.js';
import { readConfig, readListenAddress } from './config.js';

const { host, port } = readListenAddress(process.env);
const app = await createApp(readConfig(process.env));
await app.listen(port, host);
console.log(`Réglages de la plateforme : ${settingsFile}`);
console.log(`API prête : http://${host}:${String(port)}/health`);
