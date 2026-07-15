import { useEffect } from 'react';

import { PlayerGrid } from '../../components/player/PlayerGrid';
import { useAutoSlotManagerStore } from '../../store/autoSlotManagerStore';
import { useLicenseStore } from '../../store/licenseStore';
import { useLivesStore } from '../../store/livesStore';
import { useSlotQueueStore } from '../../store/slotQueueStore';

export function LivesPage(): JSX.Element {
  const bootstrap = useLivesStore((state) => state.bootstrap);
  const bootstrapLicense = useLicenseStore((state) => state.bootstrap);
  const bootstrapAutoManager = useAutoSlotManagerStore((state) => state.bootstrap);
  const bootstrapSlotQueue = useSlotQueueStore((state) => state.bootstrap);

  useEffect(() => {
    void bootstrap();
    void bootstrapLicense();
    bootstrapAutoManager();
    void bootstrapSlotQueue();
  }, [bootstrap, bootstrapLicense, bootstrapAutoManager, bootstrapSlotQueue]);

  return (
    <section className="animate-fadeIn space-y-1.5">
      <h1 className="text-xs font-semibold uppercase tracking-[0.24em] text-white">LIVES</h1>
      <PlayerGrid />
    </section>
  );
}



