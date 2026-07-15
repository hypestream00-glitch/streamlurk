/* global fetch */

const channels = ['lets_playgamr', 'man0coxa', 'grandeegg', 'mugao12', 'gerefps'];
const channelUrl = 'https://kick.com/api/v2/channels';

function summarize(values) {
  if (values.length === 0) {
    return { avg: null, min: null, max: null };
  }

  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    avg: Math.round(total / values.length),
    min: Math.min(...values),
    max: Math.max(...values)
  };
}

async function measureChannel(slug) {
  const statusStartedAt = Date.now();
  let statusCode = null;
  let isLive = false;
  let playbackUrl = null;
  let statusOk = false;

  try {
    const response = await fetch(`${channelUrl}/${encodeURIComponent(slug)}`, {
      headers: {
        accept: 'application/json',
        'accept-language': 'en-US,en;q=0.9,pt-BR;q=0.8',
        referer: 'https://kick.com/'
      }
    });

    statusCode = response.status;
    if (response.ok) {
      const raw = await response.json();
      const livestream = raw?.livestream ?? null;
      isLive = livestream?.is_live === true || raw?.is_live === true;
      const maybePlayback = livestream?.playback_url ?? raw?.playback_url ?? null;
      playbackUrl = typeof maybePlayback === 'string' && maybePlayback.trim() ? maybePlayback.trim() : null;
      statusOk = true;
    }
  } catch {
    statusOk = false;
  }

  const statusMs = Date.now() - statusStartedAt;

  let playbackMs = null;
  let playbackOk = null;
  if (playbackUrl) {
    const playbackStartedAt = Date.now();
    try {
      const response = await fetch(playbackUrl, {
        headers: {
          accept: 'application/x-mpegURL,application/vnd.apple.mpegurl,text/plain,*/*',
          'cache-control': 'no-cache',
          pragma: 'no-cache',
          'accept-language': 'en-US,en;q=0.9,pt-BR;q=0.8',
          referer: 'https://kick.com/'
        }
      });

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      const bodyText = await response.text();
      playbackOk =
        response.ok &&
        !contentType.includes('text/html') &&
        (bodyText.includes('#EXTM3U') ||
          contentType.includes('mpegurl') ||
          contentType.includes('application/octet-stream') ||
          contentType.includes('video/'));
    } catch {
      playbackOk = false;
    }
    playbackMs = Date.now() - playbackStartedAt;
  }

  return {
    slug,
    statusCode,
    statusOk,
    isLive,
    hasPlaybackUrl: Boolean(playbackUrl),
    statusMs,
    playbackMs,
    playbackOk
  };
}

const samples = [];
for (const slug of channels) {
  samples.push(await measureChannel(slug));
}

const statusSummary = summarize(samples.map((sample) => sample.statusMs));
const playbackSummary = summarize(samples.flatMap((sample) => (typeof sample.playbackMs === 'number' ? [sample.playbackMs] : [])));

console.log(
  JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      samples,
      summary: {
        statusMs: statusSummary,
        playbackMs: playbackSummary
      }
    },
    null,
    2
  )
);