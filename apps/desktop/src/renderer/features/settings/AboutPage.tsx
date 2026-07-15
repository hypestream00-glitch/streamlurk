import { useUpdateStore } from '../../store/updateStore';

export function AboutPage(): JSX.Element {
  const updateState = useUpdateStore((state) => state.state);

  return (
    <section className="animate-fadeIn space-y-4">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Sobre o StreamLurk</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-300">
          StreamLurk foi pensado para monitoramento de lives com foco total no player. A interface prioriza
          clareza visual, respostas em tempo real e controle rapido de audio, qualidade e favoritos.
        </p>
      </header>

      <div className="minimal-card p-5">
        <p className="text-sm text-slate-300">
          Esta tela e apenas informativa. Use a aba Lives para acompanhamento e controle dos players.
        </p>
        <p className="mt-3 text-sm font-semibold text-white">Versão instalada: {updateState?.currentVersion ?? '--'}</p>
      </div>
    </section>
  );
}
