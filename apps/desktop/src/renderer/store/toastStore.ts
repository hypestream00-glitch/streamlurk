import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: string;
  title: string;
  description: string;
  tone: ToastTone;
}

interface ToastStore {
  toasts: ToastItem[];
  push: (toast: Omit<ToastItem, 'id'>) => string;
  remove: (id: string) => void;
  success: (title: string, description: string) => string;
  error: (title: string, description: string) => string;
  info: (title: string, description: string) => string;
  warning: (title: string, description: string) => string;
}

function buildId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useToastStore = create<ToastStore>((set, get) => ({
  toasts: [],
  push: (toast) => {
    const id = buildId();
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }].slice(-4) }));
    return id;
  },
  remove: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
  success: (title, description) => get().push({ title, description, tone: 'success' }),
  error: (title, description) => get().push({ title, description, tone: 'error' }),
  info: (title, description) => get().push({ title, description, tone: 'info' }),
  warning: (title, description) => get().push({ title, description, tone: 'warning' })
}));
