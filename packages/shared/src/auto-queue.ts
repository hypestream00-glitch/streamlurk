export function normalizeKickChannelName(value: unknown): string {
  if (!value) return '';

  return String(value)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?kick\.com\//, '')
    .replace(/^@/, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .split('/')[0] ?? '';
}

export function parseAutomaticQueue(rawValue: unknown): string[] {
  return String(rawValue || '')
    .replace(/\\n/g, '\n')
    .split(/[\r\n,;]+/)
    .map(normalizeKickChannelName)
    .filter(Boolean)
    .filter((channel, index, channels) => channels.indexOf(channel) === index);
}