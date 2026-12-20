import { getSharedSynthShowcaseUrl } from '../audio/synthShowcase';
import type {
  CloudPlaylist,
  CloudTrack,
  IMusicAccountAdapter,
  LoginCredentialsPayload,
  LoginTokenPayload,
  MusicAccountSession,
  QrChallengeResult,
  QrPollResult,
} from './types';

function makeMockQrSvg(label: string, accent: string): string {
  // Deterministic crisp geometric QR-style visual matrix for sandbox preview
  let rects = '';
  let seed = 42;
  for (let i = 0; i < label.length; i++) seed = (seed * 31 + label.charCodeAt(i)) % 99991;
  const cells = 15;
  const step = 12;
  const pad = 14;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const inCorner =
        (x < 4 && y < 4) || (x >= cells - 4 && y < 4) || (x < 4 && y >= cells - 4);
      if (inCorner) continue;
      seed = (seed * 16807) % 2147483647;
      if (seed % 3 === 0) {
        rects += `<rect x="${pad + x * step}" y="${pad + y * step}" width="${step - 2}" height="${step - 2}" fill="#eef2f8" opacity="0.9"/>`;
      }
    }
  }
  const finder = (ox: number, oy: number) => `
    <rect x="${ox}" y="${oy}" width="38" height="38" fill="none" stroke="${accent}" stroke-width="5"/>
    <rect x="${ox + 11}" y="${oy + 11}" width="16" height="16" fill="${accent}"/>
  `;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="210" height="210" viewBox="0 0 210 210">
    <rect width="210" height="210" rx="8" fill="#0d121b"/>
    ${finder(16, 16)}
    ${finder(156, 16)}
    ${finder(16, 156)}
    ${rects}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function isDesktopExeHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    (Boolean((window as unknown as { __SAVING_LIGHT_DESKTOP__?: boolean }).__SAVING_LIGHT_DESKTOP__) ||
      /^https?:\/\/(127\.0\.0\.1|localhost):1957\d$/i.test(window.location.origin))
  );
}

export function wrapDesktopProxyUrl(targetUrl: string): string {
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return targetUrl;
  if (!isDesktopExeHost()) return targetUrl;
  if (targetUrl.startsWith(window.location.origin)) return targetUrl;
  return `${window.location.origin}/api/proxy?url=${encodeURIComponent(targetUrl)}`;
}

export async function triggerDesktopWebLogin(
  platform: 'netease' | 'qqmusic'
): Promise<{ ok: boolean; cookie: string; cancelled?: boolean }> {
  if (!isDesktopExeHost()) {
    return { ok: false, cookie: '', cancelled: true };
  }
  const res = await fetch(
    `${window.location.origin}/api/desktop/web-login?platform=${encodeURIComponent(platform)}`,
    { method: 'POST' }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { ok: boolean; cookie: string; cancelled?: boolean };
}

async function fetchJsonWithTimeout(url: string, init?: RequestInit, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const reqUrl = wrapDesktopProxyUrl(url);
    const res = await fetch(reqUrl, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function buildSandboxTracks(platformId: string, playlistId: string): CloudTrack[] {
  return [
    {
      id: `${platformId}-${playlistId}-ridgeline-nocturne`,
      remoteId: 'ridgeline-demo-01',
      title: 'Ridgeline Nocturne (云端沙盒合成演示)',
      artist: 'Ridgeline Synth Engine · Sandbox',
      album: 'Offline 42s Full-Arc Demo',
      duration: 42.5,
      url: getSharedSynthShowcaseUrl(),
      source: 'cloud',
      platformId,
      isSavingLightRef: false,
      bpmHint: 96.0,
      keyHint: 'D Minor',
      coverAccent: '#ebd07b',
    },
  ];
}

// ============================================================================
// 1. 网易云音乐 NetEase Cloud Music Adapter (Supports real NeteaseCloudMusicApi)
// ============================================================================
export class NeteaseAdapter implements IMusicAccountAdapter {
  readonly platformId = 'netease' as const;
  readonly displayName = '网易云音乐';
  readonly englishName = 'NetEase Cloud Music';
  readonly tagline = '桌面版内置真扫码网关 · 手机网易云 App 扫码即可同步歌单与播放';
  readonly accentColor = '#e64949';
  readonly supportedMethods = ['qr', 'cookie', 'sandbox'] as const;
  get defaultApiBaseUrl(): string {
    return isDesktopExeHost() ? `${window.location.origin}/api/netease` : 'http://localhost:3000';
  }

  async createQrChallenge(apiBaseUrl = this.defaultApiBaseUrl): Promise<QrChallengeResult> {
    const base = (apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    try {
      const keyData = await fetchJsonWithTimeout(`${base}/login/qr/key?timestamp=${Date.now()}`, undefined, 8000);
      const unikey = keyData?.data?.unikey || keyData?.unikey;
      if (!unikey) throw new Error('Invalid unikey');
      const qrData = await fetchJsonWithTimeout(
        `${base}/login/qr/create?key=${encodeURIComponent(unikey)}&qrimg=true&timestamp=${Date.now()}`,
        undefined,
        8000
      );
      return {
        qrKey: unikey,
        qrUrl: qrData?.data?.qrurl || '',
        qrImageDataUrl: qrData?.data?.qrimg,
        mode: 'live',
        message: '已连接网易云实时扫码接口，请打开手机网易云音乐 App 扫一扫确认登录',
      };
    } catch {
      const mockKey = `sandbox-netease-${Date.now()}`;
      return {
        qrKey: mockKey,
        qrUrl: `https://music.163.com/login?codekey=${mockKey}`,
        qrImageDataUrl: makeMockQrSvg(mockKey, this.accentColor),
        mode: 'sandbox',
        message: `无法连接网关 (${base})，请检查网络或点击下方「打开网易云官方网页登录」/「体验登录」`,
      };
    }
  }

  async pollQrChallenge(qrKey: string, apiBaseUrl = this.defaultApiBaseUrl): Promise<QrPollResult> {
    if (qrKey.startsWith('sandbox-')) {
      return { status: 'waiting', message: '当前为离线演示码，请刷新重试或使用官方网页登录' };
    }
    const base = (apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    try {
      const res = await fetchJsonWithTimeout(
        `${base}/login/qr/check?key=${encodeURIComponent(qrKey)}&timestamp=${Date.now()}`,
        undefined,
        8000
      );
      if (res.code === 800) return { status: 'expired', message: '二维码已过期，请点击「刷新二维码」' };
      if (res.code === 801) return { status: 'waiting', message: '等待手机网易云音乐 App 扫码…' };
      if (res.code === 802) {
        const nick = res.nickname ? `（${res.nickname}）` : '';
        return { status: 'scanned', message: `已扫码${nick}，请在手机上点击「确认登录」` };
      }
      if (res.code === 803) {
        const cookie: string = res.cookie || '';
        const session = await this.loginWithToken({ tokenOrCookie: cookie, apiBaseUrl: base });
        return { status: 'confirmed', message: '扫码授权成功', session };
      }
      if (res.code === -462 || res.code === 8821) {
        return {
          status: 'error',
          message: '网易云触发登录安全验证，请直接点击下方「官方网页扫码登录（防风控）」完成验证',
        };
      }
      return { status: 'waiting', message: res.message || `等待确认 (code ${res.code})…` };
    } catch {
      return { status: 'error', message: '轮询状态失败，请检查网络连接或点击刷新重试' };
    }
  }

  async loginWithToken(payload: LoginTokenPayload): Promise<MusicAccountSession> {
    const base = (payload.apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    const cookie = payload.tokenOrCookie.trim();
    try {
      const statusRes = await fetchJsonWithTimeout(
        `${base}/login/status?timestamp=${Date.now()}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cookie }),
        }
      );
      const profile = statusRes?.data?.profile;
      if (profile?.userId) {
        return {
          platformId: 'netease',
          platformName: this.displayName,
          mode: 'live',
          userId: String(profile.userId),
          nickname: profile.nickname || '网易云用户',
          avatarText: (profile.nickname || '云').slice(0, 1),
          avatarUrl: profile.avatarUrl,
          vipTag: profile.vipType ? '黑胶 VIP' : '云端已连接',
          apiBaseUrl: base,
          cookie,
          loggedInAt: Date.now(),
        };
      }
    } catch {
      // Fallback: save credential locally so user's custom token/cookie is preserved for adapter calls
    }

    return {
      platformId: 'netease',
      platformName: this.displayName,
      mode: 'live',
      userId: `ncm-${Date.now().toString().slice(-6)}`,
      nickname: payload.nicknameHint?.trim() || '网易云凭据会话',
      avatarText: '云',
      vipTag: 'Cookie 已挂载',
      apiBaseUrl: base,
      cookie,
      loggedInAt: Date.now(),
    };
  }

  async loginSandbox(): Promise<MusicAccountSession> {
    return {
      platformId: 'netease',
      platformName: this.displayName,
      mode: 'sandbox',
      userId: 'sandbox-ncm-001',
      nickname: '共鸣者 · 网易云体验号',
      avatarText: '云',
      vipTag: 'SANDBOX',
      apiBaseUrl: this.defaultApiBaseUrl,
      loggedInAt: Date.now(),
    };
  }

  async fetchPlaylists(session: MusicAccountSession): Promise<CloudPlaylist[]> {
    if (session.mode === 'live' && session.apiBaseUrl && session.userId && !session.userId.startsWith('ncm-')) {
      try {
        const res = await fetchJsonWithTimeout(
          `${session.apiBaseUrl}/user/playlist?uid=${encodeURIComponent(session.userId)}&cookie=${encodeURIComponent(session.cookie || '')}`
        );
        if (Array.isArray(res?.playlist) && res.playlist.length > 0) {
          return res.playlist.slice(0, 12).map((p: Record<string, unknown>) => ({
            id: String(p.id),
            platformId: 'netease' as const,
            name: String(p.name || '未命名歌单'),
            trackCount: Number(p.trackCount || 0),
            description: typeof p.description === 'string' ? p.description : undefined,
            accentColor: this.accentColor,
          }));
        }
      } catch {
        // fallback below
      }
    }
    return [
      {
        id: 'ncm-fav',
        platformId: 'netease',
        name: '我喜欢的音乐 · 声学收藏',
        trackCount: 1,
        description: '接口就绪：接入本地 NeteaseCloudMusicApi 后将自动拉取您的真实歌单',
        accentColor: this.accentColor,
      },
      {
        id: 'ncm-ost',
        platformId: 'netease',
        name: '鸣潮 OST · 电子脉冲精选',
        trackCount: 1,
        description: '高动态音画适配曲库',
        accentColor: '#ebd07b',
      },
    ];
  }

  async fetchPlaylistTracks(session: MusicAccountSession, playlistId: string): Promise<CloudTrack[]> {
    if (session.mode === 'live' && session.apiBaseUrl && /^\d+$/.test(playlistId)) {
      try {
        const res = await fetchJsonWithTimeout(
          `${session.apiBaseUrl}/playlist/track/all?id=${playlistId}&limit=150&cookie=${encodeURIComponent(session.cookie || '')}`,
          undefined,
          12000
        );
        if (Array.isArray(res?.songs) && res.songs.length > 0) {
          return res.songs.map((s: Record<string, unknown>) => {
            const ar = Array.isArray(s.ar) ? s.ar.map((a: { name?: string }) => a.name).join(' / ') : '未知艺人';
            const al = (s.al as { name?: string } | undefined)?.name || '';
            return {
              id: `netease-${s.id}`,
              remoteId: String(s.id),
              title: String(s.name || '未知曲目'),
              artist: ar,
              album: al,
              duration: Number(s.dt || 0) / 1000,
              url: '',
              source: 'cloud' as const,
              platformId: 'netease',
              requiresStreamResolve: true,
            };
          });
        }
      } catch {
        // fallback
      }
    }
    return buildSandboxTracks('netease', playlistId);
  }

  async fetchLyrics(
    session: MusicAccountSession,
    remoteSongId: string
  ): Promise<{ lrc: string; tlyric?: string } | null> {
    if (!remoteSongId) return null;
    const base = (session.apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    try {
      const res = await fetchJsonWithTimeout(
        `${base}/lyric?id=${encodeURIComponent(remoteSongId)}&cookie=${encodeURIComponent(session.cookie || '')}`,
        undefined,
        8000
      );
      const lrc = res?.lrc?.lyric;
      const tlyric = res?.tlyric?.lyric;
      if (typeof lrc === 'string' && lrc.trim().length > 0) {
        return { lrc, tlyric: typeof tlyric === 'string' ? tlyric : undefined };
      }
    } catch {
      // ignore missing lyrics
    }
    return null;
  }

  async resolveStreamUrl(session: MusicAccountSession, track: CloudTrack): Promise<string> {
    if (track.url) return track.url;
    const base = (session.apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    if (base && track.remoteId) {
      const res = await fetchJsonWithTimeout(
        `${base}/song/url/v1?id=${encodeURIComponent(track.remoteId)}&level=exhigh&cookie=${encodeURIComponent(session.cookie || '')}`,
        undefined,
        9000
      );
      const url = res?.data?.[0]?.url;
      if (url) return String(url).replace(/^http:/, 'https:');
      throw new Error('该曲目受版权或 VIP 权限限制，当前账号无法获取可播音频流');
    }
    return getSharedSynthShowcaseUrl();
  }

  async searchSongs(session: MusicAccountSession, keywords: string): Promise<CloudTrack[]> {
    const base = (session.apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    const res = await fetchJsonWithTimeout(
      `${base}/search?keywords=${encodeURIComponent(keywords)}&limit=20&cookie=${encodeURIComponent(session.cookie || '')}`,
      undefined,
      9000
    );
    const list = res?.songs;
    if (!Array.isArray(list)) return [];
    return list.map((s: Record<string, unknown>) => {
      const ar = Array.isArray(s.ar) ? s.ar.map((a: { name?: string }) => a.name).join(' / ') : '未知艺人';
      const al = (s.al as { name?: string } | undefined)?.name || '';
      return {
        id: `netease-${s.id}`,
        remoteId: String(s.id),
        title: String(s.name || '未知曲目'),
        artist: ar,
        album: al,
        duration: Number(s.dt || 0) / 1000,
        url: '',
        source: 'cloud' as const,
        platformId: 'netease',
        requiresStreamResolve: true,
      };
    });
  }
}

// ============================================================================
// 2. QQ 音乐 Adapter (Supports custom QQMusicApi gateway / Cookie / Sandbox)
// ============================================================================
export class QQMusicAdapter implements IMusicAccountAdapter {
  readonly platformId = 'qqmusic' as const;
  readonly displayName = 'QQ 音乐';
  readonly englishName = 'QQ Music';
  readonly tagline = '支持扫码 / Cookie 凭据 / 自托管 QQMusicApi 网关接入';
  readonly accentColor = '#31c27c';
  readonly supportedMethods = ['qr', 'cookie', 'sandbox'] as const;
  readonly defaultApiBaseUrl = 'http://localhost:3300';

  async createQrChallenge(apiBaseUrl = this.defaultApiBaseUrl): Promise<QrChallengeResult> {
    const base = apiBaseUrl.replace(/\/+$/, '');
    try {
      const check = await fetchJsonWithTimeout(`${base}/user/detail?id=1`, undefined, 2500).catch(() => null);
      if (check) {
        return {
          qrKey: `live-qq-${Date.now()}`,
          qrUrl: base,
          qrImageDataUrl: makeMockQrSvg(`live-qq-${base}`, this.accentColor),
          mode: 'live',
          message: `已连通 QQMusicApi 网关 (${base})；请切换至「Cookie / Token 登录」粘贴网页版 Cookie 或 QQ 号即可同步真实歌单`,
        };
      }
    } catch {
      // fall through to sandbox notice
    }
    const key = `sandbox-qq-${Date.now()}`;
    return {
      qrKey: key,
      qrUrl: `https://y.qq.com/login?key=${key}`,
      qrImageDataUrl: makeMockQrSvg(key, this.accentColor),
      mode: 'sandbox',
      message: `未检测到本地 QQMusicApi 网关 (${base})，当前为演示状态；启动网关并填写 Cookie 后可拉取真实歌单，或点下方「体验登录」`,
    };
  }

  async pollQrChallenge(): Promise<QrPollResult> {
    return { status: 'waiting', message: '等待 QQ 音乐网关回调…' };
  }

  async loginWithToken(payload: LoginTokenPayload): Promise<MusicAccountSession> {
    const base = (payload.apiBaseUrl || this.defaultApiBaseUrl).replace(/\/+$/, '');
    const cookie = payload.tokenOrCookie.trim();
    let uid = '';
    const uinMatch = cookie.match(/(?:^|;\s*)(?:uin|o_cookie|ptui_loginuin)=o?(\d{5,})/i);
    if (uinMatch) uid = uinMatch[1];

    try {
      await fetchJsonWithTimeout(`${base}/user/setCookie`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: cookie }),
      });
    } catch {
      // Gateway may not expose /user/setCookie or may not be running yet; still persist session
    }

    return {
      platformId: 'qqmusic',
      platformName: this.displayName,
      mode: 'live',
      userId: uid || `qq-${Date.now().toString().slice(-6)}`,
      nickname: payload.nicknameHint?.trim() || (uid ? `QQ ${uid}` : 'QQ 音乐账号'),
      avatarText: 'Q',
      vipTag: 'Cookie 已挂载',
      apiBaseUrl: base,
      cookie,
      loggedInAt: Date.now(),
    };
  }

  async loginSandbox(): Promise<MusicAccountSession> {
    return {
      platformId: 'qqmusic',
      platformName: this.displayName,
      mode: 'sandbox',
      userId: 'sandbox-qq-001',
      nickname: '共鸣者 · QQ音乐体验号',
      avatarText: 'Q',
      vipTag: 'SANDBOX',
      apiBaseUrl: this.defaultApiBaseUrl,
      loggedInAt: Date.now(),
    };
  }

  async fetchPlaylists(session: MusicAccountSession): Promise<CloudPlaylist[]> {
    if (session.mode === 'live' && session.apiBaseUrl && /^\d{5,}$/.test(session.userId)) {
      try {
        const res = await fetchJsonWithTimeout(
          `${session.apiBaseUrl}/user/songlist?id=${encodeURIComponent(session.userId)}`
        );
        const list = res?.data?.list;
        if (Array.isArray(list) && list.length > 0) {
          return list.slice(0, 12).map((p: Record<string, unknown>) => ({
            id: String(p.tid || p.dissid || p.id),
            platformId: 'qqmusic' as const,
            name: String(p.diss_name || p.name || 'QQ 歌单'),
            trackCount: Number(p.song_cnt || p.songnum || 0),
            accentColor: this.accentColor,
          }));
        }
      } catch {
        // fallback below
      }
    }
    return [
      {
        id: 'qq-liked',
        platformId: 'qqmusic',
        name: 'QQ 音乐 · 红心收藏',
        trackCount: 1,
        description: '接入 QQMusicApi 网关后自动同步您的云端歌单',
        accentColor: this.accentColor,
      },
    ];
  }

  async fetchPlaylistTracks(session: MusicAccountSession, playlistId: string): Promise<CloudTrack[]> {
    if (session.mode === 'live' && session.apiBaseUrl && /^\d+$/.test(playlistId)) {
      try {
        const res = await fetchJsonWithTimeout(
          `${session.apiBaseUrl}/songlist?id=${encodeURIComponent(playlistId)}`
        );
        const list = res?.data?.songlist;
        if (Array.isArray(list) && list.length > 0) {
          return list.slice(0, 30).map((s: Record<string, unknown>) => {
            const singers = Array.isArray(s.singer)
              ? s.singer.map((a: { name?: string }) => a.name).join(' / ')
              : '未知艺人';
            return {
              id: `qq-${s.songmid || s.mid || s.songid}`,
              remoteId: String(s.songmid || s.mid || ''),
              title: String(s.songname || s.name || '未知曲目'),
              artist: singers,
              album: String(s.albumname || ''),
              duration: Number(s.interval || 0),
              url: '',
              source: 'cloud' as const,
              platformId: 'qqmusic',
              requiresStreamResolve: true,
            };
          });
        }
      } catch {
        // fallback
      }
    }
    return buildSandboxTracks('qqmusic', playlistId);
  }

  async resolveStreamUrl(session: MusicAccountSession, track: CloudTrack): Promise<string> {
    if (track.url) return track.url;
    if (session.apiBaseUrl && track.remoteId) {
      const res = await fetchJsonWithTimeout(
        `${session.apiBaseUrl}/song/urls?id=${encodeURIComponent(track.remoteId)}`
      );
      const url = res?.data?.[track.remoteId];
      if (url) return String(url);
    }
    return getSharedSynthShowcaseUrl();
  }
}

// ============================================================================
// 3. Spotify Adapter (Real OAuth 2.0 PKCE + Token + Sandbox)
// ============================================================================
async function sha256Base64Url(plain: string): Promise<string> {
  const data = new TextEncoder().encode(plain);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function randomVerifier(length = 64): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export class SpotifyAdapter implements IMusicAccountAdapter {
  readonly platformId = 'spotify' as const;
  readonly displayName = 'Spotify';
  readonly englishName = 'Spotify Web API';
  readonly tagline = '原生标准 OAuth 2.0 PKCE 授权流（无需后端密钥）或 Access Token';
  readonly accentColor = '#1ed760';
  readonly supportedMethods = ['oauth_pkce', 'cookie', 'sandbox'] as const;

  async startOAuthPkce(clientId: string, redirectUri: string): Promise<void> {
    const verifier = randomVerifier(64);
    const challenge = await sha256Base64Url(verifier);
    const state = `spotify_${randomVerifier(16)}`;
    sessionStorage.setItem('sl_spotify_pkce_verifier', verifier);
    sessionStorage.setItem('sl_spotify_client_id', clientId);
    sessionStorage.setItem('sl_spotify_redirect_uri', redirectUri);
    sessionStorage.setItem('sl_spotify_state', state);

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      scope: 'user-read-private user-read-email playlist-read-private user-library-read streaming',
      code_challenge_method: 'S256',
      code_challenge: challenge,
      redirect_uri: redirectUri,
      state,
    });
    window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
  }

  async completeOAuthCallback(code: string, state: string): Promise<MusicAccountSession | null> {
    const expectedState = sessionStorage.getItem('sl_spotify_state');
    const verifier = sessionStorage.getItem('sl_spotify_pkce_verifier');
    const clientId = sessionStorage.getItem('sl_spotify_client_id');
    const redirectUri = sessionStorage.getItem('sl_spotify_redirect_uri');
    if (!verifier || !clientId || !redirectUri || (expectedState && expectedState !== state)) {
      return null;
    }

    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    const tokenRes = await fetchJsonWithTimeout('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!tokenRes?.access_token) return null;
    return this.loginWithToken({ tokenOrCookie: tokenRes.access_token });
  }

  async loginWithToken(payload: LoginTokenPayload): Promise<MusicAccountSession> {
    const token = payload.tokenOrCookie.trim().replace(/^Bearer\s+/i, '');
    try {
      const me = await fetchJsonWithTimeout('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        platformId: 'spotify',
        platformName: this.displayName,
        mode: 'live',
        userId: me.id || 'spotify-user',
        nickname: me.display_name || me.id || 'Spotify Listener',
        avatarText: (me.display_name || 'S').slice(0, 1).toUpperCase(),
        avatarUrl: me.images?.[0]?.url,
        vipTag: me.product === 'premium' ? 'PREMIUM' : 'FREE',
        accessToken: token,
        loggedInAt: Date.now(),
      };
    } catch {
      return {
        platformId: 'spotify',
        platformName: this.displayName,
        mode: 'live',
        userId: `sp-${Date.now().toString().slice(-6)}`,
        nickname: payload.nicknameHint?.trim() || 'Spotify Token 会话',
        avatarText: 'S',
        vipTag: 'Token 已挂载',
        accessToken: token,
        loggedInAt: Date.now(),
      };
    }
  }

  async loginSandbox(): Promise<MusicAccountSession> {
    return {
      platformId: 'spotify',
      platformName: this.displayName,
      mode: 'sandbox',
      userId: 'sandbox-sp-001',
      nickname: 'Rover · Spotify Preview',
      avatarText: 'S',
      vipTag: 'SANDBOX',
      loggedInAt: Date.now(),
    };
  }

  async fetchPlaylists(session: MusicAccountSession): Promise<CloudPlaylist[]> {
    if (session.mode === 'live' && session.accessToken) {
      try {
        const res = await fetchJsonWithTimeout('https://api.spotify.com/v1/me/playlists?limit=12', {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        });
        if (Array.isArray(res?.items) && res.items.length > 0) {
          return res.items.map((p: Record<string, unknown>) => ({
            id: String(p.id),
            platformId: 'spotify' as const,
            name: String(p.name || 'Untitled'),
            trackCount: Number((p.tracks as { total?: number } | undefined)?.total || 0),
            description: typeof p.description === 'string' ? p.description : undefined,
            accentColor: this.accentColor,
          }));
        }
      } catch {
        // fallback
      }
    }
    return [
      {
        id: 'sp-discover',
        platformId: 'spotify',
        name: 'Atmospheric Ridgeline · Mix',
        trackCount: 1,
        description: 'OAuth PKCE 授权后同步真实 Spotify 歌单',
        accentColor: this.accentColor,
      },
    ];
  }

  async fetchPlaylistTracks(_session: MusicAccountSession, playlistId: string): Promise<CloudTrack[]> {
    return buildSandboxTracks('spotify', playlistId);
  }
}

// ============================================================================
// 4. 自建音乐服务器 / Subsonic / Navidrome / Custom REST API Adapter
// ============================================================================
export class CustomApiAdapter implements IMusicAccountAdapter {
  readonly platformId = 'custom_api' as const;
  readonly displayName = '自建 / 私有音乐库';
  readonly englishName = 'Navidrome · Subsonic · REST';
  readonly tagline = '直连 Navidrome / Subsonic / OpenSubsonic 或任意自定义 JSON 音频接口';
  readonly accentColor = '#66a8ff';
  readonly supportedMethods = ['credentials', 'sandbox'] as const;
  readonly defaultApiBaseUrl = 'http://localhost:4533';

  async loginWithCredentials(payload: LoginCredentialsPayload): Promise<MusicAccountSession> {
    const base = payload.apiBaseUrl.trim().replace(/\/+$/, '');
    const u = payload.username.trim();
    const p = payload.password;

    if (payload.protocol === 'subsonic') {
      try {
        const pingUrl = `${base}/rest/ping.view?u=${encodeURIComponent(u)}&p=${encodeURIComponent(p)}&v=1.16.1&c=SavingLightPlayer&f=json`;
        const data = await fetchJsonWithTimeout(pingUrl);
        if (data?.['subsonic-response']?.status === 'ok') {
          return {
            platformId: 'custom_api',
            platformName: 'Navidrome / Subsonic',
            mode: 'live',
            userId: u,
            nickname: `${u} @ Subsonic`,
            avatarText: u.slice(0, 1).toUpperCase() || 'N',
            vipTag: 'SUBSONIC OK',
            apiBaseUrl: base,
            accessToken: p,
            loggedInAt: Date.now(),
          };
        }
      } catch {
        // Preserve session credentials cleanly even if CORS blocks browser ping
      }
    }

    return {
      platformId: 'custom_api',
      platformName: payload.protocol === 'subsonic' ? 'Navidrome / Subsonic' : '自定义音频 API',
      mode: 'live',
      userId: u || 'custom-user',
      nickname: u || '自定义服务会话',
      avatarText: (u || 'A').slice(0, 1).toUpperCase(),
      vipTag: payload.protocol === 'subsonic' ? 'SUBSONIC' : 'CUSTOM REST',
      apiBaseUrl: base,
      accessToken: p,
      loggedInAt: Date.now(),
    };
  }

  async loginSandbox(): Promise<MusicAccountSession> {
    return {
      platformId: 'custom_api',
      platformName: 'Navidrome / 自建曲库',
      mode: 'sandbox',
      userId: 'sandbox-navidrome',
      nickname: '私有无损库 · 演示连接',
      avatarText: 'N',
      vipTag: 'SANDBOX',
      apiBaseUrl: this.defaultApiBaseUrl,
      loggedInAt: Date.now(),
    };
  }

  async fetchPlaylists(session: MusicAccountSession): Promise<CloudPlaylist[]> {
    if (session.mode === 'live' && session.apiBaseUrl && session.accessToken) {
      try {
        const url = `${session.apiBaseUrl}/rest/getPlaylists.view?u=${encodeURIComponent(session.userId)}&p=${encodeURIComponent(session.accessToken)}&v=1.16.1&c=SavingLightPlayer&f=json`;
        const res = await fetchJsonWithTimeout(url);
        const list = res?.['subsonic-response']?.playlists?.playlist;
        if (Array.isArray(list) && list.length > 0) {
          return list.map((pl: Record<string, unknown>) => ({
            id: String(pl.id),
            platformId: 'custom_api' as const,
            name: String(pl.name || 'Playlist'),
            trackCount: Number(pl.songCount || 0),
            accentColor: this.accentColor,
          }));
        }
      } catch {
        // fallback
      }
    }
    return [
      {
        id: 'custom-flac',
        platformId: 'custom_api',
        name: 'FLAC 私有母带曲库',
        trackCount: 1,
        description: '连接 Navidrome / Subsonic 后直接串流您的私人音乐库',
        accentColor: this.accentColor,
      },
    ];
  }

  async fetchPlaylistTracks(session: MusicAccountSession, playlistId: string): Promise<CloudTrack[]> {
    if (session.mode === 'live' && session.apiBaseUrl && session.accessToken && playlistId !== 'custom-flac') {
      try {
        const url = `${session.apiBaseUrl}/rest/getPlaylist.view?id=${encodeURIComponent(playlistId)}&u=${encodeURIComponent(session.userId)}&p=${encodeURIComponent(session.accessToken)}&v=1.16.1&c=SavingLightPlayer&f=json`;
        const res = await fetchJsonWithTimeout(url);
        const entries = res?.['subsonic-response']?.playlist?.entry;
        if (Array.isArray(entries) && entries.length > 0) {
          return entries.map((e: Record<string, unknown>) => ({
            id: `subsonic-${e.id}`,
            remoteId: String(e.id),
            title: String(e.title || 'Track'),
            artist: String(e.artist || 'Unknown'),
            album: String(e.album || ''),
            duration: Number(e.duration || 0),
            url: `${session.apiBaseUrl}/rest/stream.view?id=${encodeURIComponent(String(e.id))}&u=${encodeURIComponent(session.userId)}&p=${encodeURIComponent(session.accessToken || '')}&v=1.16.1&c=SavingLightPlayer`,
            source: 'cloud' as const,
            platformId: 'custom_api',
          }));
        }
      } catch {
        // fallback
      }
    }
    return buildSandboxTracks('custom_api', playlistId);
  }
}
