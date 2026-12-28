'use strict';

const USER_AGENT = 'Mozilla/5.0 (compatible; NazkeehGuard/3.18)';
const MAX_PLAYLIST_TRACKS = 200;

function detectPlatform(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'music.youtube.com') return 'ytmusic';
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'm.youtube.com') return 'youtube';
  if (host === 'soundcloud.com' || host === 'on.soundcloud.com' || host === 'm.soundcloud.com') return 'soundcloud';
  if (host === 'open.spotify.com' || host === 'spotify.link' || host === 'spoti.fi') return 'spotify';
  if (host === 'music.apple.com') return 'apple';
  if (host === 'deezer.com' || host === 'www.deezer.com' || host === 'deezer.page.link') return 'deezer';
  if (host === 'joox.com' || host.endsWith('.joox.com')) return 'joox';
  return null;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function parseOgMeta(html) {
  const source = String(html || '');
  const pick = (prop) => {
    const m =
      source.match(new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')) ||
      source.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i'));
    return m ? decodeHtmlEntities(m[1]) : '';
  };
  return {
    title: pick('og:title'),
    description: pick('og:description'),
    image: pick('og:image'),
  };
}

async function expandShortUrl(rawUrl) {
  try {
    const res = await fetch(rawUrl, {
      method: 'HEAD',
      redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6_000),
    });
    return res.url || rawUrl;
  } catch {
    return rawUrl;
  }
}

async function resolveSpotify(rawUrl, requestedBy) {
  const finalUrl = /spotify\.link|spoti\.fi/i.test(rawUrl) ? await expandShortUrl(rawUrl) : rawUrl;
  const match = finalUrl.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]+)/i);
  if (!match) {
    throw new Error('Unsupported Spotify URL. Use a track, album, or playlist link.');
  }
  const [, type, id] = match;

  try {
    const embedRes = await fetch(`https://open.spotify.com/embed/${type}/${id}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(8_000),
    });
    if (embedRes.ok) {
      const html = await embedRes.text();
      const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (nextMatch) {
        const json = JSON.parse(nextMatch[1]);
        const entity = json?.props?.pageProps?.state?.data?.entity;
        const cover =
          entity?.visualIdentity?.image?.[0]?.url ||
          entity?.coverArt?.sources?.[0]?.url ||
          null;

        if (type === 'track' && entity?.name) {
          const artists = (entity.artists || []).map((a) => a.name).filter(Boolean).join(', ');
          const displayTitle = artists ? `${entity.name} - ${artists}` : entity.name;
          return {
            native: false,
            playlistName: null,
            tracks: [
              {
                title: displayTitle,
                webpageUrl: finalUrl,
                originalQuery: displayTitle,
                searchQuery: `${entity.name} ${artists}`.trim(),
                durationSec: Math.round((Number(entity.duration) || 0) / 1000),
                thumbnail: cover,
                uploader: artists || 'Spotify',
                requestedBy,
                source: 'Spotify',
                lazyResolve: true,
              },
            ],
          };
        }

        if ((type === 'album' || type === 'playlist') && Array.isArray(entity?.trackList) && entity.trackList.length > 0) {
          const tracks = entity.trackList.slice(0, MAX_PLAYLIST_TRACKS).map((item) => {
            const name = decodeHtmlEntities(item.title || 'Unknown Title');
            const artists = decodeHtmlEntities(item.subtitle || '');
            const displayTitle = artists ? `${name} - ${artists}` : name;
            return {
              title: displayTitle,
              webpageUrl: finalUrl,
              originalQuery: displayTitle,
              searchQuery: `${name} ${artists}`.trim(),
              durationSec: Math.round((Number(item.duration) || 0) / 1000),
              thumbnail: cover,
              uploader: artists || 'Spotify',
              requestedBy,
              source: 'Spotify',
              lazyResolve: true,
            };
          });
          return {
            native: false,
            playlistName: entity.name || 'Spotify Playlist',
            tracks,
          };
        }
      }
    }
  } catch {
    // Fallback to Spotify oEmbed below
  }

  const oembedRes = await fetch(
    `https://open.spotify.com/oembed?url=${encodeURIComponent(finalUrl)}`,
    { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(6_000) }
  );
  if (!oembedRes.ok) {
    throw new Error('Could not fetch Spotify track metadata.');
  }
  const oembed = await oembedRes.json();
  const title = decodeHtmlEntities(oembed.title || '');
  if (!title) throw new Error('Spotify track title not found.');

  return {
    native: false,
    playlistName: null,
    tracks: [
      {
        title,
        webpageUrl: finalUrl,
        originalQuery: title,
        searchQuery: title,
        durationSec: 0,
        thumbnail: oembed.thumbnail_url || null,
        uploader: 'Spotify',
        requestedBy,
        source: 'Spotify',
        lazyResolve: true,
      },
    ],
  };
}

async function resolveAppleMusic(rawUrl, requestedBy) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid Apple Music URL.');
  }

  const trackId = parsed.searchParams.get('i');
  const albumMatch = parsed.pathname.match(/\/(\d+)(?:$|\?)/);
  const lookupId = trackId || (albumMatch ? albumMatch[1] : null);

  if (lookupId) {
    try {
      const res = await fetch(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(lookupId)}&entity=song&limit=${MAX_PLAYLIST_TRACKS}`,
        { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8_000) }
      );
      if (res.ok) {
        const data = await res.json();
        const results = Array.isArray(data.results) ? data.results : [];
        const collection = results.find((r) => r.wrapperType === 'collection');
        const songs = results.filter((r) => r.wrapperType === 'track' && r.trackName);

        if (songs.length > 0) {
          const picked = trackId ? songs.slice(0, 1) : songs.slice(0, MAX_PLAYLIST_TRACKS);
          const tracks = picked.map((song) => {
            const artist = song.artistName || '';
            const displayTitle = artist ? `${song.trackName} - ${artist}` : song.trackName;
            const thumb = song.artworkUrl100
              ? song.artworkUrl100.replace('100x100bb', '600x600bb')
              : null;
            return {
              title: displayTitle,
              webpageUrl: song.trackViewUrl || rawUrl,
              originalQuery: displayTitle,
              searchQuery: `${song.trackName} ${artist}`.trim(),
              durationSec: Math.round((Number(song.trackTimeMillis) || 0) / 1000),
              thumbnail: thumb,
              uploader: artist || 'Apple Music',
              requestedBy,
              source: 'Apple Music',
              lazyResolve: true,
            };
          });
          return {
            native: false,
            playlistName: tracks.length > 1 ? (collection?.collectionName || 'Apple Music Album') : null,
            tracks,
          };
        }
      }
    } catch {
      // Fallback to OG tags
    }
  }

  const htmlRes = await fetch(rawUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(8_000),
  });
  if (!htmlRes.ok) throw new Error('Could not fetch Apple Music metadata.');
  const og = parseOgMeta(await htmlRes.text());
  const title = og.title.replace(/\s+on\s+Apple\s+Music$/i, '').replace(/\s+by\s+/i, ' - ').trim();
  if (!title) throw new Error('Apple Music track title not found.');

  return {
    native: false,
    playlistName: null,
    tracks: [
      {
        title,
        webpageUrl: rawUrl,
        originalQuery: title,
        searchQuery: title,
        durationSec: 0,
        thumbnail: og.image || null,
        uploader: 'Apple Music',
        requestedBy,
        source: 'Apple Music',
        lazyResolve: true,
      },
    ],
  };
}

async function resolveDeezer(rawUrl, requestedBy) {
  const finalUrl = /deezer\.page\.link/i.test(rawUrl) ? await expandShortUrl(rawUrl) : rawUrl;
  const match = finalUrl.match(/deezer\.com\/(?:[a-z]{2}\/)?(track|album|playlist)\/(\d+)/i);
  if (!match) throw new Error('Unsupported Deezer URL.');

  const [, type, id] = match;
  const res = await fetch(`https://api.deezer.com/${type}/${id}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error('Could not fetch Deezer metadata.');
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'Deezer lookup failed.');

  if (type === 'track') {
    const artist = data.artist?.name || '';
    const displayTitle = artist ? `${data.title} - ${artist}` : data.title;
    return {
      native: false,
      playlistName: null,
      tracks: [
        {
          title: displayTitle,
          webpageUrl: data.link || finalUrl,
          originalQuery: displayTitle,
          searchQuery: `${data.title} ${artist}`.trim(),
          durationSec: Number(data.duration) || 0,
          thumbnail: data.album?.cover_big || data.album?.cover_medium || null,
          uploader: artist || 'Deezer',
          requestedBy,
          source: 'Deezer',
          lazyResolve: true,
        },
      ],
    };
  }

  let list = Array.isArray(data.tracks?.data) ? data.tracks.data : [];
  if (Number(data.nb_tracks) > list.length && list.length < MAX_PLAYLIST_TRACKS) {
    try {
      const moreRes = await fetch(
        `https://api.deezer.com/${type}/${id}/tracks?limit=${MAX_PLAYLIST_TRACKS}`,
        { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8_000) }
      );
      if (moreRes.ok) {
        const moreData = await moreRes.json();
        if (Array.isArray(moreData?.data) && moreData.data.length > list.length) {
          list = moreData.data;
        }
      }
    } catch {
      // Fallback to initial track list
    }
  }
  if (list.length === 0) throw new Error('No tracks found in that Deezer collection.');
  const cover = data.cover_big || data.picture_big || null;
  const tracks = list.slice(0, MAX_PLAYLIST_TRACKS).map((item) => {
    const artist = item.artist?.name || '';
    const displayTitle = artist ? `${item.title} - ${artist}` : item.title;
    return {
      title: displayTitle,
      webpageUrl: item.link || finalUrl,
      originalQuery: displayTitle,
      searchQuery: `${item.title} ${artist}`.trim(),
      durationSec: Number(item.duration) || 0,
      thumbnail: item.album?.cover_big || cover,
      uploader: artist || 'Deezer',
      requestedBy,
      source: 'Deezer',
      lazyResolve: true,
    };
  });
  return {
    native: false,
    playlistName: data.title || 'Deezer Playlist',
    tracks,
  };
}

async function resolveJoox(rawUrl, requestedBy) {
  const htmlRes = await fetch(rawUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(8_000),
  });
  if (!htmlRes.ok) throw new Error('Could not fetch JOOX metadata.');
  const og = parseOgMeta(await htmlRes.text());
  const title = og.title
    .replace(/\s*[-|–]\s*JOOX.*$/i, '')
    .replace(/\s+Listen\s+online.*$/i, '')
    .trim();
  if (!title) throw new Error('JOOX track title not found.');

  return {
    native: false,
    playlistName: null,
    tracks: [
      {
        title,
        webpageUrl: rawUrl,
        originalQuery: title,
        searchQuery: title,
        durationSec: 0,
        thumbnail: og.image || null,
        uploader: 'JOOX',
        requestedBy,
        source: 'JOOX',
        lazyResolve: true,
      },
    ],
  };
}

async function resolvePlatformUrl(rawUrl, requestedBy) {
  const platform = detectPlatform(rawUrl);
  if (platform === 'spotify') return resolveSpotify(rawUrl, requestedBy);
  if (platform === 'apple') return resolveAppleMusic(rawUrl, requestedBy);
  if (platform === 'deezer') return resolveDeezer(rawUrl, requestedBy);
  if (platform === 'joox') return resolveJoox(rawUrl, requestedBy);
  return {
    native: true,
    source: platform === 'ytmusic' ? 'YT Music' : platform === 'soundcloud' ? 'SoundCloud' : platform === 'youtube' ? 'YouTube' : 'direct',
    url: rawUrl,
  };
}

module.exports = {
  MAX_PLAYLIST_TRACKS,
  detectPlatform,
  parseOgMeta,
  resolvePlatformUrl,
};
