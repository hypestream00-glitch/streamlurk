import { useState, type FormEvent } from 'react';

const TOTAL_SLOTS = 15;
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Button } from '../../../components/ui/Button';
import { FormField } from '../../../components/ui/FormField';
import { TextareaField } from '../../../components/ui/TextareaField';
import { Toggle } from '../../../components/ui/Toggle';

interface Campaign {
  id: string;
  name: string;
  description: string;
  schedule: string;
  slots: number[];
  isActive: boolean;
}

const SLOT_NUMBERS = Array.from({ length: TOTAL_SLOTS }, (_, index) => index + 1);

const INITIAL_CAMPAIGNS: Campaign[] = [
  {
    id: '1',
    name: 'Maratona da comunidade',
    description: 'Apoio mútuo entre streamers durante o fim de semana.',
    schedule: 'Sáb-Dom, 18h-23h',
    slots: [1, 2, 3],
    isActive: true
  }
];

export function AdminCampaignsPage(): JSX.Element {
  const [campaigns, setCampaigns] = useState(INITIAL_CAMPAIGNS);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [schedule, setSchedule] = useState('');
  const [selectedSlots, setSelectedSlots] = useState<number[]>([]);
  const [isActive, setIsActive] = useState(true);

  const toggleSlot = (slot: number): void => {
    setSelectedSlots((current) =>
      current.includes(slot) ? current.filter((item) => item !== slot) : [...current, slot]
    );
  };

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (!name.trim()) return;

    setCampaigns((current) => [
      { id: crypto.randomUUID(), name, description, schedule, slots: selectedSlots, isActive },
      ...current
    ]);

    setName('');
    setDescription('');
    setSchedule('');
    setSelectedSlots([]);
    setIsActive(true);
  };

  return (
    <div className="animate-fadeIn">
      <AdminPageHeader title="Campanhas" description="Organize campanhas de apoio mútuo entre os slots" />

      <div className="grid grid-cols-12 gap-4">
        <form
          onSubmit={handleSubmit}
          className="col-span-12 space-y-4 rounded-xl border border-border bg-surface p-5 lg:col-span-5"
        >
          <FormField label="Nome" required value={name} onChange={(event) => setName(event.target.value)} />
          <TextareaField
            label="Descrição"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <FormField
            label="Horário"
            placeholder="Ex: Sáb-Dom, 18h-23h"
            value={schedule}
            onChange={(event) => setSchedule(event.target.value)}
          />

          <div>
            <p className="mb-2 text-xs font-medium text-neutral-400">Lista de lives</p>
            <div className="grid grid-cols-5 gap-1.5">
              {SLOT_NUMBERS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => toggleSlot(slot)}
                  className={`rounded-md border py-1.5 text-xs transition-colors duration-150 ${
                    selectedSlots.includes(slot)
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-neutral-500 hover:border-neutral-600'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          </div>

          <Toggle label="Campanha ativa" checked={isActive} onChange={setIsActive} />

          <Button type="submit">Criar campanha</Button>
        </form>

        <div className="col-span-12 space-y-3 lg:col-span-7">
          {campaigns.map((campaign) => (
            <div key={campaign.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-neutral-100">{campaign.name}</p>
                  <p className="mt-1 text-xs text-neutral-500">{campaign.description || 'Sem descrição'}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    campaign.isActive ? 'bg-primary/10 text-primary' : 'bg-neutral-500/15 text-neutral-400'
                  }`}
                >
                  {campaign.isActive ? 'Ativa' : 'Inativa'}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                <span>{campaign.schedule || 'Sem horário definido'}</span>
                <span>·</span>
                <span>{campaign.slots.length} slots vinculados</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}



