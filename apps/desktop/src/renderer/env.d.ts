/// <reference types="vite/client" />

import type { StreamLurkApi, StreamLurkUpdaterApi } from '../preload';

declare global {
  interface Window {
    streamlurk: StreamLurkApi;
    api: StreamLurkApi;
    streamlurkUpdater: StreamLurkUpdaterApi;
  }
}

export {};



