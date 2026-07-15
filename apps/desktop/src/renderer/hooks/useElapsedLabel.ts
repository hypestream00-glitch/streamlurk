import { useEffect, useState } from 'react';

export function useElapsedLabel(loadedAt: string | null): string | null {
  const [, forceTick] = useState(0);

  useEffect(() => {
    if (!loadedAt) return undefined;
    const intervalId = setInterval(() => forceTick((tick) => tick + 1), 1000);
    return () => clearInterval(intervalId);
  }, [loadedAt]);

  if (!loadedAt) return null;

  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(loadedAt).getTime()) / 1000));
  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`;
}



