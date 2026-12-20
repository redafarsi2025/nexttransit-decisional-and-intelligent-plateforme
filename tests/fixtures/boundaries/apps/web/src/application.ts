// Faute : une application importe une autre application, même pour un type.
import type { asset } from '../../api/src/allowed.js';
export type Copy = typeof asset;
