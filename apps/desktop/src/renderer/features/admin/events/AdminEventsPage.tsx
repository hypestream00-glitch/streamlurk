import { useState, type FormEvent } from 'react';

import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Button } from '../../../components/ui/Button';
import { FormField } from '../../../components/ui/FormField';
import { TextareaField } from '../../../components/ui/TextareaField';

interface EventDraft {
  id: string;
  title: string;
  date: string;
  description: string;
}

const INITIAL_EVENTS: EventDraft[] = [
  {
    id: '1',
    title: 'Reunião mensal de streamers',
    date: '18 JUL',
    description: 'Alinhamento geral da comunidade.'
  }
];

export function AdminEventsPage(): JSX.Element {
  const [events, setEvents] = useState(INITIAL_EVENTS);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [description, setDescription] = useState('');

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (!title.trim() || !date.trim()) return;

    setEvents((current) => [{ id: crypto.randomUUID(), title, date, description }, ...current]);
    setTitle('');
    setDate('');
    setDescription('');
  };

  return (
    <div className="animate-fadeIn">
      <AdminPageHeader title="Eventos" description="Crie eventos da comunidade" />

      <div className="grid grid-cols-12 gap-4">
        <form
          onSubmit={handleSubmit}
          className="col-span-12 space-y-4 rounded-xl border border-border bg-surface p-5 lg:col-span-5"
        >
          <FormField label="Título" required value={title} onChange={(event) => setTitle(event.target.value)} />
          <FormField
            label="Data"
            placeholder="Ex: 18 JUL"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <TextareaField
            label="Descrição"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Button type="submit">Criar evento</Button>
        </form>

        <div className="col-span-12 space-y-3 lg:col-span-7">
          {events.map((item) => (
            <div key={item.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface p-4">
              <span className="shrink-0 rounded-md bg-elevated px-2 py-1 text-[10px] font-medium tracking-wide text-primary">
                {item.date}
              </span>
              <div>
                <p className="text-sm font-medium text-neutral-100">{item.title}</p>
                <p className="mt-1 text-xs text-neutral-500">{item.description || 'Sem descrição'}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}



