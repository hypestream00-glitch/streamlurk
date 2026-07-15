import type { LiveQuality } from '@streamlurk/shared';

import { AppIcon } from '../../components/ui/AppIcon';
import { Card } from '../../components/ui/Card';
import { useLivesStore } from '../../store/livesStore';
import { usePreferencesStore, type AppLanguage, type AppTheme } from '../../store/preferencesStore';
import { useUpdateStore } from '../../store/updateStore';


const THEME_OPTIONS: Array<{ value: AppTheme; label: string; description: string }> = [
  { value: 'neon-noir', label: 'Neon Noir', description: 'Glow verde com contraste alto.' },
  { value: 'carbon', label: 'Carbon', description: 'Tons grafite mais discretos.' },
  { value: 'midnight', label: 'Midnight', description: 'Base azulada com atmosfera fria.' }
];

const LANGUAGE_OPTIONS: Array<{ value: AppLanguage; label: string }> = [
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'en-US', label: 'English (US)' }
];

const QUALITY_OPTIONS: LiveQuality[] = ['160p', '360p', '480p', '720p', 'auto'];

export function SettingsPage(): JSX.Element {
  const theme = usePreferencesStore((state) => state.theme);
  const language = usePreferencesStore((state) => state.language);
  const defaultQuality = usePreferencesStore((state) => state.defaultQuality);
  const startMuted = usePreferencesStore((state) => state.startMuted);
  const autoRefresh = usePreferencesStore((state) => state.autoRefresh);
  const setTheme = usePreferencesStore((state) => state.setTheme);
  const setLanguage = usePreferencesStore((state) => state.setLanguage);
  const setDefaultQuality = usePreferencesStore((state) => state.setDefaultQuality);
  const setStartMuted = usePreferencesStore((state) => state.setStartMuted);
  const setAutoRefresh = usePreferencesStore((state) => state.setAutoRefresh);
  const applyQualityToOpenSlots = useLivesStore((state) => state.applyQualityToOpenSlots);
  const updateState = useUpdateStore((state) => state.state);
  const checkUpdates = useUpdateStore((state) => state.check);
  const checkedAt = updateState?.checkedAt ? new Date(updateState.checkedAt).toLocaleString('pt-BR') : 'Nunca';

  return (
    <div className="animate-fadeIn space-y-6">
      <section className="glass-panel overflow-hidden p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="action-chip mb-4">
              <AppIcon name="settings" className="h-4 w-4" />
              Configuração persistente
            </div>
            <h1 className="font-display text-3xl font-bold text-white">Preferências do aplicativo</h1>
            <p className="mt-3 max-w-2xl text-sm leading-7 text-slate-300">
              Controle tema, idioma, qualidade padrão, áudio inicial, refresh automático e o fluxo de atualização do desktop.
            </p>
          </div>
          <div className="rounded-3xl border border-white/10 bg-black/10 px-4 py-3 text-right">
            <p className="text-[10px] uppercase tracking-[0.22em] text-slate-500">Versão atual</p>
            <p className="mt-1 text-lg font-semibold text-white">{updateState?.currentVersion ?? '--'}</p>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1fr_0.95fr]">
        <Card title="Experiência visual">
          <div className="space-y-5">
            <div>
              <p className="mb-3 text-sm font-semibold text-white">Tema</p>
              <div className="grid gap-3 md:grid-cols-3">
                {THEME_OPTIONS.map((option) => {
                  const isActive = theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setTheme(option.value)}
                      className={`rounded-3xl border p-4 text-left transition-all duration-200 ${
                        isActive
                          ? 'border-primary/30 bg-primary/12 text-white shadow-glow shadow-primary/10'
                          : 'border-white/10 bg-black/10 text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <p className="font-semibold">{option.label}</p>
                      <p className="mt-2 text-xs leading-relaxed text-slate-400">{option.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-3 text-sm font-semibold text-white">Idioma</p>
              <div className="grid gap-3 md:grid-cols-2">
                {LANGUAGE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setLanguage(option.value)}
                    className={`rounded-3xl border px-4 py-3 text-left text-sm font-medium transition-all duration-200 ${
                      language === option.value
                        ? 'border-primary/30 bg-primary/12 text-white'
                        : 'border-white/10 bg-black/10 text-slate-300 hover:border-white/20'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-white">Qualidade padrão</p>
                <button
                  type="button"
                  onClick={() => void applyQualityToOpenSlots()}
                  className="action-chip"
                >
                  <AppIcon name="refresh" className="h-4 w-4" />
                  Aplicar em todos
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {QUALITY_OPTIONS.map((quality) => (
                  <button
                    key={quality}
                    type="button"
                    onClick={() => setDefaultQuality(quality)}
                    className={`rounded-full px-4 py-2 text-sm font-semibold transition-all duration-200 ${
                      defaultQuality === quality
                        ? 'bg-primary text-neutral-950 shadow-glow'
                        : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:border-primary/30 hover:text-primary'
                    }`}
                  >
                    {quality}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Card>

        <Card title="Comportamento e distribuição">
          <div className="space-y-5">
            <div className="rounded-3xl border border-white/10 bg-black/10 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">Iniciar mutado</p>
                  <p className="mt-1 text-xs text-slate-400">Define o estado de áudio preferido ao abrir novos slots.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setStartMuted(!startMuted)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${startMuted ? 'bg-primary text-neutral-950' : 'border border-white/10 bg-white/[0.04] text-slate-300'}`}
                >
                  {startMuted ? 'Ativo' : 'Desligado'}
                </button>
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-black/10 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white">Atualização automática</p>
                  <p className="mt-1 text-xs text-slate-400">Mantém o grid revisando status periodicamente.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setAutoRefresh(!autoRefresh)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ${autoRefresh ? 'bg-primary text-neutral-950' : 'border border-white/10 bg-white/[0.04] text-slate-300'}`}
                >
                  {autoRefresh ? 'Ativo' : 'Desligado'}
                </button>
              </div>
            </div>

            <div className="rounded-3xl border border-white/10 bg-black/10 p-4">
              <p className="text-sm font-semibold text-white">Auto update</p>
              <div className="mt-2 grid gap-2 text-sm text-slate-300">
                <p>Versão atual: <span className="font-semibold text-white">{updateState?.currentVersion ?? '--'}</span></p>
                <p>Última verificação: <span className="font-semibold text-white">{checkedAt}</span></p>
                <p>{updateState?.message ?? 'Canal oficial: GitHub Releases (electron-updater).'}</p>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => void checkUpdates()} className="action-chip">
                  <AppIcon name="update" className="h-4 w-4" />
                  Verificar atualizações
                </button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}



