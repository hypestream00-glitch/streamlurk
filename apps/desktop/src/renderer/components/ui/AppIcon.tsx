export type AppIconName =
  | 'dashboard'
  | 'live'
  | 'community'
  | 'announcement'
  | 'event'
  | 'stats'
  | 'settings'
  | 'admin'
  | 'refresh'
  | 'volume'
  | 'mute'
  | 'external'
  | 'star'
  | 'crown'
  | 'spark'
  | 'download'
  | 'update'
  | 'check';

interface AppIconProps {
  name: AppIconName;
  className?: string;
}

const PATHS: Record<AppIconName, JSX.Element> = {
  dashboard: <path d="M4 12.5h6.5V4H4zm9.5 7.5H20V4h-6.5zM4 20h6.5v-4.5H4zm9.5-7.5H20V9h-6.5z" fill="currentColor" />,
  live: <path d="M12 6.25a5.75 5.75 0 1 1 0 11.5a5.75 5.75 0 0 1 0-11.5Zm0 2.5a3.25 3.25 0 1 0 0 6.5a3.25 3.25 0 0 0 0-6.5ZM3.5 8.25a11.67 11.67 0 0 0 0 7.5m17-7.5a11.67 11.67 0 0 1 0 7.5M1 5a16 16 0 0 0 0 14m22-14a16 16 0 0 1 0 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  community: <path d="M7.5 12a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5Zm9 0a3.25 3.25 0 1 0 0-6.5a3.25 3.25 0 0 0 0 6.5ZM2.75 19a4.75 4.75 0 0 1 9.5 0m2.5 0a4.75 4.75 0 0 1 6.5-4.4A4.75 4.75 0 0 1 21.25 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  announcement: <path d="M4.5 13.5V8.75a2 2 0 0 1 2-2h2l7-2v14l-7-2h-2a2 2 0 0 1-2-2Zm11 1.75l1.75 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  event: <path d="M7 3.75v3m10-3v3M4.5 9.25h15M6.5 5.75h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2Zm2.75 6h2.5v2.5h-2.5Zm4.5 0h2.5v2.5h-2.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  stats: <path d="M5 19.5V12m7 7.5V4.5m7 15V9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  settings: <path d="M12 8.25A3.75 3.75 0 1 1 12 15.75A3.75 3.75 0 0 1 12 8.25Zm8 3.75l1.75 1l-1.75 3l-2-.25a7.8 7.8 0 0 1-1.5 1.5l.25 2h-3l-1-1.75a7.84 7.84 0 0 1-1.5 0l-1 1.75h-3l.25-2a7.8 7.8 0 0 1-1.5-1.5l-2 .25l-1.75-3l1.75-1a7.83 7.83 0 0 1 0-1.5l-1.75-1l1.75-3l2 .25a7.8 7.8 0 0 1 1.5-1.5l-.25-2h3l1 1.75a7.84 7.84 0 0 1 1.5 0l1-1.75h3l-.25 2a7.8 7.8 0 0 1 1.5 1.5l2-.25l1.75 3l-1.75 1c.1.49.1 1.01 0 1.5Z" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  admin: <path d="m12 3l7 3v5c0 4.25-2.88 8.18-7 9c-4.12-.82-7-4.75-7-9V6l7-3Zm0 6.25v5.5m-2.5-3l2.5-2.5l2.5 2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  refresh: <path d="M20 6.5v5h-5m5 0A8 8 0 1 0 20 17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  volume: <path d="M4.5 14H8l4 3.5V6.5L8 10H4.5Zm10-4.5a4.5 4.5 0 0 1 0 7m2.5-9.5a8 8 0 0 1 0 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  mute: <path d="M4.5 14H8l4 3.5V6.5L8 10H4.5Zm10-3.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  external: <path d="M14 5h5v5m-7 7l7-7M10 7H7.5a2.5 2.5 0 0 0-2.5 2.5v7A2.5 2.5 0 0 0 7.5 19h7a2.5 2.5 0 0 0 2.5-2.5V14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  star: <path d="m12 4.25l2.4 4.86l5.35.78l-3.88 3.78l.92 5.33L12 16.5l-4.79 2.5l.92-5.33l-3.88-3.78l5.35-.78Z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  crown: <path d="M3.5 7.25l4.35 4.15L12 5.5l4.15 5.9l4.35-4.15V18.5H3.5Zm2.5 8.75h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  spark: <path d="M12 2.75l1.8 4.7L18.5 9l-4.7 1.55L12 15.25l-1.8-4.7L5.5 9l4.7-1.55ZM5 16l.85 2.15L8 19l-2.15.85L5 22l-.85-2.15L2 19l2.15-.85ZM19 15l.85 2.15L22 18l-2.15.85L19 21l-.85-2.15L16 18l2.15-.85Z" fill="currentColor" />,
  download: <path d="M12 4.5v10m0 0l4-4m-4 4l-4-4M5 18.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  update: <path d="M11.25 4.5a7.5 7.5 0 1 1-6.1 11.85M4 9.25V4.5h4.75" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  check: <path d="m5.5 12l4 4L18.5 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
};

export function AppIcon({ name, className = 'h-4 w-4' }: AppIconProps): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
