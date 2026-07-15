import { useEffect, useMemo, useState } from 'react';

import { AutoSlotManagerPanel } from '../../lives/AutoSlotManagerPanel';
import { useAutoSlotManagerStore } from '../../../store/autoSlotManagerStore';
import { useLivesStore } from '../../../store/livesStore';

import { AdminSlotEditor } from './AdminSlotEditor';

const TOTAL_SLOTS = 15;
const SLOT_NUMBERS = Array.from({ length: TOTAL_SLOTS }, (_, index) => index + 1);

export function AdminLivesPage(): JSX.Element {
  const lives = useLivesStore((state) => state.lives);
  const isLoading = useLivesStore((state) => state.isLoading);
  const bootstrap = useLivesStore((state) => state.bootstrap);
  const updateConfig = useLivesStore((state) => state.updateConfig);
  const bootstrapAutoManager = useAutoSlotManagerStore((state) => state.bootstrap);
  const [bulkDraft, setBulkDraft] = useState<Record<number, string>>({});
  const [bulkSaveState, setBulkSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [selectedDetailSlot, setSelectedDetailSlot] = useState(1);
  const [showDetailEditor, setShowDetailEditor] = useState(false);
  const [detailTab, setDetailTab] = useState<'channel' | 'queue'>('channel');
  const [detailTabBySlot, setDetailTabBySlot] = useState<Record<number, 'channel' | 'queue'>>({});

  useEffect(() => {
    void bootstrap();
    bootstrapAutoManager();
  }, [bootstrap, bootstrapAutoManager]);

  const liveList = useMemo(
    () =>
      SLOT_NUMBERS.map((slot) => ({
        slot,
        channel: lives[slot]?.channel ?? ''
      })),
    [lives]
  );

  useEffect(() => {
    setBulkDraft((current) => {
      const next: Record<number, string> = {};

      for (const slot of SLOT_NUMBERS) {
        next[slot] = current[slot] ?? (lives[slot]?.channel ?? '');
      }

      return next;
    });
  }, [lives]);

  useEffect(() => {
    if (!showDetailEditor) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setShowDetailEditor(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showDetailEditor]);

  useEffect(() => {
    if (!showDetailEditor) return;
    const remembered = detailTabBySlot[selectedDetailSlot] ?? 'channel';
    setDetailTab(remembered);
  }, [detailTabBySlot, selectedDetailSlot, showDetailEditor]);

  const setDraftChannel = (slot: number, value: string): void => {
    setBulkDraft((current) => ({ ...current, [slot]: value }));
    setBulkSaveState('idle');
  };

  const saveAllSlots = async (): Promise<void> => {
    setBulkSaveState('saving');

    try {
      const pendingUpdates = SLOT_NUMBERS.flatMap((slot) => {
        const nextChannel = (bulkDraft[slot] ?? '').trim();
        const currentChannel = (lives[slot]?.channel ?? '').trim();

        if (nextChannel === currentChannel) return [];
        return [updateConfig(slot, { channel: nextChannel || null })];
      });

      const results = await Promise.allSettled(pendingUpdates);
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error('Falha ao salvar um ou mais slots.');
      }

      setBulkSaveState('saved');
    } catch {
      setBulkSaveState('error');
    }
  };

  const clearAllSlots = (): void => {
    const cleared: Record<number, string> = {};
    for (const slot of SLOT_NUMBERS) {
      cleared[slot] = '';
    }
    setBulkDraft(cleared);
    setBulkSaveState('idle');
  };

  const openDetailEditor = (slot: number): void => {
    setSelectedDetailSlot(slot);
    setDetailTab(detailTabBySlot[slot] ?? 'channel');
    setShowDetailEditor(true);
  };

  const changeDetailTab = (tab: 'channel' | 'queue'): void => {
    setDetailTab(tab);
    setDetailTabBySlot((current) => ({ ...current, [selectedDetailSlot]: tab }));
  };

  return (
    <section className="animate-fadeIn space-y-3">
      <h1 className="text-sm font-semibold uppercase tracking-[0.24em] text-white">ADMIN SLOTS</h1>

      <div className="minimal-panel space-y-3 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400">Edicao rapida</p>
            <p className="text-sm font-semibold text-white">Edite todos os slots em lote</p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={clearAllSlots}
              className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition-colors duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
            >
              Limpar grade
            </button>
            <button
              type="button"
              onClick={() => void saveAllSlots()}
              disabled={bulkSaveState === 'saving'}
              className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2.5 py-1 text-[11px] font-semibold text-[#ccff9e] transition-colors duration-150 hover:border-[#70ff00]/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {bulkSaveState === 'saving' ? 'Salvando...' : 'Salvar todos'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          {liveList.map((item) => (
            <div key={item.slot} className="space-y-1 rounded-xl border border-white/10 bg-black/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Slot {item.slot}</span>
                <button
                  type="button"
                  onClick={() => openDetailEditor(item.slot)}
                  className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] font-semibold text-slate-300 transition-colors duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
                >
                  Detalhes
                </button>
              </div>
              <input
                type="text"
                value={bulkDraft[item.slot] ?? ''}
                onChange={(event) => setDraftChannel(item.slot, event.target.value)}
                className="w-full rounded-lg border border-white/10 bg-black/20 px-2 py-1.5 text-sm text-white outline-none transition-colors duration-150 placeholder:text-slate-500 focus:border-[#70ff00]/35"
                placeholder="kick.com/canal"
              />
            </div>
          ))}
        </div>

        <p className="text-xs text-slate-400">
          {bulkSaveState === 'saving'
            ? 'Salvando alteracoes...'
            : bulkSaveState === 'saved'
              ? 'Slots atualizados com sucesso.'
              : bulkSaveState === 'error'
                ? 'Erro ao salvar todos os slots.'
                : 'Edite os campos e clique em Salvar todos.'}
        </p>
      </div>

      <details className="minimal-panel p-3">
        <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
          Gerenciamento automatico (opcional)
        </summary>
        <div className="mt-3">
          <AutoSlotManagerPanel />
        </div>
      </details>

      {isLoading ? <p className="text-xs text-slate-500">Carregando slots...</p> : null}

      {showDetailEditor && (
        <>
          <button
            type="button"
            aria-label="Fechar painel de detalhes"
            onClick={() => setShowDetailEditor(false)}
            className="fixed inset-0 z-40 bg-black/60"
          />

          <aside className="fixed right-0 top-0 z-50 h-screen w-full max-w-[640px] overflow-y-auto border-l border-white/10 bg-[#0b1015] p-3 shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400">Editor detalhado</p>
                <p className="text-sm font-semibold text-white">Slot {selectedDetailSlot}</p>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-300">
                  Slot
                  <select
                    value={selectedDetailSlot}
                    onChange={(event) => setSelectedDetailSlot(Number.parseInt(event.target.value, 10) || 1)}
                    className="ml-2 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                  >
                    {SLOT_NUMBERS.map((slot) => (
                      <option key={slot} value={slot}>
                        Slot {slot}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => setShowDetailEditor(false)}
                  className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition-colors duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
                >
                  Fechar
                </button>
              </div>
            </div>

            <div className="mb-3 inline-flex rounded-lg border border-white/10 bg-black/20 p-1">
              <button
                type="button"
                onClick={() => changeDetailTab('channel')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors duration-150 ${
                  detailTab === 'channel'
                    ? 'border border-[#70ff00]/35 bg-[#70ff00]/14 text-[#ccff9e]'
                    : 'text-slate-300 hover:text-[#c9ff93]'
                }`}
              >
                Canal
              </button>
              <button
                type="button"
                onClick={() => changeDetailTab('queue')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors duration-150 ${
                  detailTab === 'queue'
                    ? 'border border-[#70ff00]/35 bg-[#70ff00]/14 text-[#ccff9e]'
                    : 'text-slate-300 hover:text-[#c9ff93]'
                }`}
              >
                Fila
              </button>
            </div>

            <AdminSlotEditor slot={selectedDetailSlot} view={detailTab} />
          </aside>
        </>
      )}
    </section>
  );
}



