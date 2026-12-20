import type { AudioTrack } from '../types/audio';

export type MusicPlatformId =
  | 'netease'
  | 'qqmusic'
  | 'spotify'
  | 'custom_api';

export type AuthMethodId = 'qr' | 'cookie' | 'oauth_pkce' | 'credentials' | 'sandbox';

export interface MusicAccountSession {
  platformId: MusicPlatformId;
  platformName: string;
  mode: 'live' | 'sandbox';
  userId: string;
  nickname: string;
  avatarText: string;
  avatarUrl?: string;
  vipTag?: string;
  apiBaseUrl?: string;
  accessToken?: string;
  cookie?: string;
  clientId?: string;
  loggedInAt: number;
}

export interface QrChallengeResult {
  qrKey: string;
  qrUrl: string;
  qrImageDataUrl?: string;
  mode: 'live' | 'sandbox';
  message: string;
}

export interface QrPollResult {
  status: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error';
  message: string;
  session?: MusicAccountSession;
}

export interface CloudPlaylist {
  id: string;
  platformId: MusicPlatformId;
  name: string;
  trackCount: number;
  description?: string;
  accentColor?: string;
}

export interface CloudTrack extends AudioTrack {
  remoteId: string;
  requiresStreamResolve?: boolean;
}

export interface LoginTokenPayload {
  tokenOrCookie: string;
  apiBaseUrl?: string;
  nicknameHint?: string;
}

export interface LoginCredentialsPayload {
  apiBaseUrl: string;
  username: string;
  password: string;
  protocol: 'subsonic' | 'custom_json';
}

/**
 * Standard extensible Music Account Provider interface.
 * Third-party music software SDKs, local NeteaseCloudMusicApi / QQMusicApi proxies,
 * Spotify OAuth PKCE flows, or Subsonic/Navidrome servers implement this contract.
 */
export interface IMusicAccountAdapter {
  readonly platformId: MusicPlatformId;
  readonly displayName: string;
  readonly englishName: string;
  readonly tagline: string;
  readonly accentColor: string;
  readonly supportedMethods: readonly AuthMethodId[];
  readonly defaultApiBaseUrl?: string;

  createQrChallenge?(apiBaseUrl?: string): Promise<QrChallengeResult>;
  pollQrChallenge?(qrKey: string, apiBaseUrl?: string): Promise<QrPollResult>;
  loginWithToken?(payload: LoginTokenPayload): Promise<MusicAccountSession>;
  loginWithCredentials?(payload: LoginCredentialsPayload): Promise<MusicAccountSession>;
  startOAuthPkce?(clientId: string, redirectUri: string): Promise<void>;
  completeOAuthCallback?(code: string, state: string): Promise<MusicAccountSession | null>;
  loginSandbox(): Promise<MusicAccountSession>;

  fetchPlaylists(session: MusicAccountSession): Promise<CloudPlaylist[]>;
  fetchPlaylistTracks(session: MusicAccountSession, playlistId: string): Promise<CloudTrack[]>;
  resolveStreamUrl?(session: MusicAccountSession, track: CloudTrack): Promise<string>;
}
