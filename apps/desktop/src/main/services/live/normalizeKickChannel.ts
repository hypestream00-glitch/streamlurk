export function normalizeKickChannel(value: string | null | undefined): string | null {
  if (!value) return null;

  let candidate = value.trim();
  if (!candidate) return null;

  if (candidate.includes('kick.com')) {
    const parsedUrl = candidate.includes('://') ? candidate : `https://${candidate}`;

    try {
      const url = new URL(parsedUrl);
      if (url.hostname.endsWith('kick.com')) {
        const pathSegments = url.pathname.split('/').filter(Boolean);
        candidate = pathSegments[0] ?? '';
      }
    } catch {
      // Se a URL for inválida, segue para a normalização textual simples.
    }
  }

  const withoutAt = candidate.replace(/^@+/, '');
  const withoutHashAndQuery = withoutAt.split('#')[0]?.split('?')[0] ?? withoutAt;
  const firstSegment = withoutHashAndQuery.split('/').filter(Boolean)[0] ?? withoutHashAndQuery;
  const noWhitespace = firstSegment.replace(/\s+/g, '');
  const normalized = noWhitespace.toLowerCase().trim();
  return normalized.length > 0 ? normalized : null;
}
