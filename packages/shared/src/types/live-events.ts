import type { Live } from './live.js';
import type { SerializedError } from './live.js';

export type LiveEvent =
  | { type: 'live:updated'; live: Live }
  | { type: 'live:error'; slot: number; error: SerializedError };







