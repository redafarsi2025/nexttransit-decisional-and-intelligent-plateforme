// Faute : un module ouvre lui-même la base. kysely est absent d'ici, donc aussi signalé introuvable.
import { Kysely } from 'kysely';
import pg from 'pg';
export const connections = [pg.Client, Kysely];
