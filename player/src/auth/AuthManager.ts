import {
  CustomApiAdapter,
  NeteaseAdapter,
  QQMusicAdapter,
  SpotifyAdapter,
} from './adapters';
import type {
  CloudPlaylist,
  CloudTrack,
  IMusicAccountAdapter,
  MusicAccountSession,
  MusicPlatformId,
} from './types';

const STORAGE_KEY = 'saving_light_music_sessions_v1';

export interface AuthManagerState {
  sessions: Partial<Record<MusicPlatformId, MusicAccountSession>>;
  activePlatform: MusicPlatformId | null;
  adapters: IMusicAccountAdapter[];
}

export class MusicAuthManager {
  private adapters = new Map<MusicPlatformId, IMusicAccountAdapter>();
  private sessions: Partial<Record<MusicPlatformId, MusicAccountSession>> = {};
  private activePlatform: MusicPlatformId | null = null;
  private listeners = new Set<(state: AuthManagerState) => void>();

  constructor() {
    this.registerAdapter(new NeteaseAdapter());
    this.registerAdapter(new QQMusicAdapter());
    this.registerAdapter(new SpotifyAdapter());
    this.registerAdapter(new CustomApiAdapter());

    this.restoreSessions();
    void this.handleUrlOAuthCallback();
    this.exposeGlobalBridge();
  }

  public registerAdapter(adapter: IMusicAccountAdapter) {
    this.adapters.set(adapter.platformId, adapter);
    this.emit();
  }

  public getAdapter(platformId: MusicPlatformId): IMusicAccountAdapter | undefined {
    return this.adapters.get(platformId);
  }

  public getAllAdapters(): IMusicAccountAdapter[] {
    return Array.from(this.adapters.values());
  }

  public getState(): AuthManagerState {
    return {
      sessions: { ...this.sessions },
      activePlatform: this.activePlatform,
      adapters: this.getAllAdapters(),
    };
  }

  public getActiveSession(): MusicAccountSession | null {
    if (!this.activePlatform) return null;
    return this.sessions[this.activePlatform] ?? null;
  }

  public subscribe(listener: (state: AuthManagerState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const st = this.getState();
    this.listeners.forEach((fn) => fn(st));
  }

  private persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sessions: this.sessions,
          activePlatform: this.activePlatform,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  private restoreSessions() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        sessions?: Partial<Record<MusicPlatformId, MusicAccountSession>>;
        activePlatform?: MusicPlatformId | null;
      };
      if (parsed.sessions) this.sessions = parsed.sessions;
      if (parsed.activePlatform && this.sessions[parsed.activePlatform]) {
        this.activePlatform = parsed.activePlatform;
      }
    } catch {
      // Ignore malformed cache
    }
  }

  public commitSession(session: MusicAccountSession) {
    this.sessions[session.platformId] = session;
    this.activePlatform = session.platformId;
    this.persist();
    this.emit();
  }

  public switchActivePlatform(platformId: MusicPlatformId) {
    if (this.sessions[platformId]) {
      this.activePlatform = platformId;
      this.persist();
      this.emit();
    }
  }

  public logout(platformId: MusicPlatformId) {
    delete this.sessions[platformId];
    if (this.activePlatform === platformId) {
      const remaining = Object.keys(this.sessions) as MusicPlatformId[];
      this.activePlatform = remaining.length > 0 ? remaining[0] : null;
    }
    this.persist();
    this.emit();
  }

  public async fetchActivePlaylists(): Promise<CloudPlaylist[]> {
    const session = this.getActiveSession();
    if (!session) return [];
    const adapter = this.adapters.get(session.platformId);
    if (!adapter) return [];
    return adapter.fetchPlaylists(session);
  }

  public async fetchPlaylistTracks(playlist: CloudPlaylist): Promise<CloudTrack[]> {
    const session = this.sessions[playlist.platformId];
    const adapter = this.adapters.get(playlist.platformId);
    if (!session || !adapter) return [];
    return adapter.fetchPlaylistTracks(session, playlist.id);
  }

  public async resolveTrackStream(track: CloudTrack): Promise<string> {
    if (!track.platformId) return track.url;
    const pid = track.platformId as MusicPlatformId;
    const session = this.sessions[pid];
    const adapter = this.adapters.get(pid);
    if (session && adapter?.resolveStreamUrl) {
      return adapter.resolveStreamUrl(session, track);
    }
    return track.url;
  }

  private async handleUrlOAuthCallback() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state') || '';
    if (!code) return;
    if (state.startsWith('spotify_')) {
      const sp = this.adapters.get('spotify');
      if (sp?.completeOAuthCallback) {
        try {
          const session = await sp.completeOAuthCallback(code, state);
          if (session) this.commitSession(session);
        } catch {
          // Ignore invalid/expired OAuth code
        }
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
  }

  /**
   * Public runtime extension interface exposed on `window.SavingLightMusicAuth`
   * so external scripts, desktop wrappers, or custom music plugins can plug in directly.
   */
  private exposeGlobalBridge() {
    const api = {
      version: '1.0.0',
      registerAdapter: (adapter: IMusicAccountAdapter) => this.registerAdapter(adapter),
      getState: () => this.getState(),
      getActiveSession: () => this.getActiveSession(),
      commitSession: (session: MusicAccountSession) => this.commitSession(session),
      logout: (platformId: MusicPlatformId) => this.logout(platformId),
      subscribe: (fn: (s: AuthManagerState) => void) => this.subscribe(fn),
    };
    (window as unknown as { SavingLightMusicAuth: typeof api }).SavingLightMusicAuth = api;
  }
}

export const musicAuthManager = new MusicAuthManager();
