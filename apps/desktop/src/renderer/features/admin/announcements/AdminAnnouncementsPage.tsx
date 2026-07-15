import { useState, type FormEvent } from 'react';

import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { StatusBadge } from '../../../components/admin/StatusBadge';
import { Button } from '../../../components/ui/Button';
import { SelectField } from '../../../components/ui/SelectField';
import { TextareaField } from '../../../components/ui/TextareaField';

type AnnouncementLevel = 'info' | 'warning' | 'critical';

interface AnnouncementDraft {
  id: string;
  message: string;
  level: AnnouncementLevel;
  createdAt: string;
}

const LEVEL_OPTIONS: { value: AnnouncementLevel; label: string }[] = [
  { value: 'info', label: 'Informativo' },
  { value: 'warning', label: 'Aviso' },
  { value: 'critical', label: 'Crítico' }
];

const LEVEL_TONE: Record<AnnouncementLevel, 'neutral' | 'negative' | 'critical'> = {
  info: 'neutral',
  warning: 'negative',
  critical: 'critical'
};

const INITIAL_ANNOUNCEMENTS: AnnouncementDraft[] = [
  {
    id: '1',
    message: 'Nova campanha de apoio mútuo começa na segunda-feira.',
    level: 'info',
    createdAt: 'há 2h'
  }
];

export function AdminAnnouncementsPage(): JSX.Element {
  const [announcements, setAnnouncements] = useState(INITIAL_ANNOUNCEMENTS);
  const [message, setMessage] = useState('');
  const [level, setLevel] = useState<AnnouncementLevel>('info');

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (!message.trim()) return;

    setAnnouncements((current) => [
      { id: crypto.randomUUID(), message, level, createdAt: 'agora' },
      ...current
    ]);
    setMessage('');
    setLevel('info');
  };

  return (
    <div className="animate-fadeIn">
      <AdminPageHeader
        title="Avisos"
        description="Publique avisos para toda a comunidade (pré-visualização local, ainda sem backend)"
      />

      <div className="grid grid-cols-12 gap-4">
        <form
          onSubmit={handleSubmit}
          className="col-span-12 space-y-4 rounded-xl border border-border bg-surface p-5 lg:col-span-5"
        >
          <TextareaField
            label="Mensagem"
            rows={4}
            required
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <SelectField
            label="Nível"
            options={LEVEL_OPTIONS}
            value={level}
            onChange={(event) => setLevel(event.target.value as AnnouncementLevel)}
          />
          <Button type="submit">Publicar aviso</Button>
        </form>

        <div className="col-span-12 space-y-3 lg:col-span-7">
          {announcements.map((item) => (
            <div key={item.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-neutral-200">{item.message}</p>
                <StatusBadge
                  label={LEVEL_OPTIONS.find((option) => option.value === item.level)?.label ?? item.level}
                  tone={LEVEL_TONE[item.level]}
                />
              </div>
              <p className="mt-2 text-xs text-neutral-600">{item.createdAt}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}



