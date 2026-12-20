import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  KeyRound,
  Link2,
  LogOut,
  QrCode,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { musicAuthManager, type AuthManagerState } from '../auth/AuthManager';
import { isDesktopExeHost, triggerDesktopWebLogin } from '../auth/adapters';
import type {
  AuthMethodId,
  MusicPlatformId,
  QrChallengeResult,
} from '../auth/types';

interface AccountLoginModalProps {
  open: boolean;
  authState: AuthManagerState;
  onClose: () => void;
  onLoggedIn?: () => void;
}

const DEV_SNIPPET = `// 任意第三方音乐插件或后端代理均可在运行时挂载到播放器：
window.SavingLightMusicAuth.registerAdapter({
  platformId: 'netease', // 或自定义平台 ID
  displayName: '我的音乐服务',
  englishName: 'My Music API',
  tagline: '自定义音频流适配器',
  accentColor: '#ebd07b',
  supportedMethods: ['cookie', 'sandbox'],
  async loginWithToken({ tokenOrCookie, apiBaseUrl }) {
    return {
      platformId: 'netease', platformName: '我的音乐服务',
      mode: 'live', userId: 'u_01', nickname: '已连接账号',
      avatarText: '音', accessToken: tokenOrCookie,
      apiBaseUrl, loggedInAt: Date.now(),
    };
  },
  async loginSandbox() { /* ... */ },
  async fetchPlaylists(session) { /* 返回 CloudPlaylist[] */ return []; },
  async fetchPlaylistTracks(session, playlistId) { /* 返回 CloudTrack[] */ return []; },
  async resolveStreamUrl(session, track) { return track.url; },
});`;

export const AccountLoginModal: React.FC<AccountLoginModalProps> = ({
  open,
  authState,
  onClose,
  onLoggedIn,
}) => {
  const [selectedTab, setSelectedTab] = useState<MusicPlatformId | 'dev_spec'>('netease');
  const [methodTab, setMethodTab] = useState<AuthMethodId>('qr');

  // Form states
  const [apiBaseUrl, setApiBaseUrl] = useState(() =>
    isDesktopExeHost() ? `${window.location.origin}/api/netease` : 'http://localhost:3000'
  );
  const [qrReloadNonce, setQrReloadNonce] = useState(0);
  const [tokenInput, setTokenInput] = useState('');
  const [nicknameHint, setNicknameHint] = useState('');
  const [spotifyClientId, setSpotifyClientId] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [protocol, setProtocol] = useState<'subsonic' | 'custom_json'>('subsonic');

  // QR states
  const [qrChallenge, setQrChallenge] = useState<QrChallengeResult | null>(null);
  const [qrStatusMsg, setQrStatusMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const lastPlatformRef = useRef<string>('');

  const activeAdapter =
    selectedTab !== 'dev_spec' ? musicAuthManager.getAdapter(selectedTab) : undefined;
  const activeSession =
    selectedTab !== 'dev_spec' ? authState.sessions[selectedTab] : undefined;

  // Reset form defaults when switching platform
  useEffect(() => {
    if (!open || !activeAdapter) return;
    setFeedback(null);
    setQrChallenge(null);
    setQrStatusMsg('');
    if (activeAdapter.defaultApiBaseUrl) {
      setApiBaseUrl(activeAdapter.defaultApiBaseUrl);
    }
    const preferred = activeAdapter.supportedMethods.find((m) => m !== 'sandbox') || 'sandbox';
    setMethodTab(preferred);
  }, [open, selectedTab, activeAdapter]);

  // Auto-create QR when on QR tab (race-free across platform switches!)
  useEffect(() => {
    if (!open || !activeAdapter || methodTab !== 'qr' || !activeAdapter.createQrChallenge) {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      return;
    }

    const samePlatform = lastPlatformRef.current === activeAdapter.platformId;
    lastPlatformRef.current = activeAdapter.platformId;
    const baseToUse =
      samePlatform && apiBaseUrl.trim()
        ? apiBaseUrl.trim()
        : activeAdapter.defaultApiBaseUrl || apiBaseUrl.trim();

    let cancelled = false;
    const initQr = async () => {
      setLoading(true);
      try {
        const res = await activeAdapter.createQrChallenge!(baseToUse);
        if (cancelled) return;
        setQrChallenge(res);
        setQrStatusMsg(res.message);

        if (res.mode === 'live' && activeAdapter.pollQrChallenge) {
          if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = window.setInterval(async () => {
            const poll = await activeAdapter.pollQrChallenge!(res.qrKey, baseToUse);
            if (cancelled) return;
            setQrStatusMsg(poll.message);
            if (poll.status === 'confirmed' && poll.session) {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              musicAuthManager.commitSession(poll.session);
              setFeedback({ type: 'ok', text: `已成功扫码登录：${poll.session.nickname}` });
              onLoggedIn?.();
            } else if (poll.status === 'expired' || poll.status === 'error') {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
            }
          }, 2200);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void initQr();
    return () => {
      cancelled = true;
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [open, activeAdapter, methodTab, qrReloadNonce]);

  if (!open) return null;

  const handleRefreshQr = () => {
    setFeedback(null);
    setQrReloadNonce((n) => n + 1);
  };

  const handleOfficialWebLogin = async () => {
    if (!activeAdapter || (activeAdapter.platformId !== 'netease' && activeAdapter.platformId !== 'qqmusic')) {
      return;
    }
    setLoading(true);
    setFeedback(null);
    try {
      const res = await triggerDesktopWebLogin(activeAdapter.platformId);
      if (res.ok && res.cookie && activeAdapter.loginWithToken) {
        const session = await activeAdapter.loginWithToken({
          tokenOrCookie: res.cookie,
          apiBaseUrl: apiBaseUrl.trim() || activeAdapter.defaultApiBaseUrl,
        });
        musicAuthManager.commitSession(session);
        setFeedback({ type: 'ok', text: `官方网页登录成功：${session.nickname}` });
        onLoggedIn?.();
      } else if (res.cancelled) {
        setFeedback({ type: 'err', text: '已取消官方网页登录窗口' });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '官方网页登录启动失败',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleTokenLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAdapter?.loginWithToken || !tokenInput.trim()) {
      setFeedback({ type: 'err', text: '请先输入 Cookie 或 Access Token' });
      return;
    }
    setLoading(true);
    setFeedback(null);
    try {
      const session = await activeAdapter.loginWithToken({
        tokenOrCookie: tokenInput.trim(),
        apiBaseUrl: apiBaseUrl.trim() || undefined,
        nicknameHint: nicknameHint.trim() || undefined,
      });
      musicAuthManager.commitSession(session);
      setTokenInput('');
      setFeedback({ type: 'ok', text: `已挂载账号凭据：${session.nickname}` });
      onLoggedIn?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '登录凭据校验失败',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleCredentialsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAdapter?.loginWithCredentials || !apiBaseUrl.trim() || !username.trim()) {
      setFeedback({ type: 'err', text: '请填写完整的服务器地址和用户名' });
      return;
    }
    setLoading(true);
    setFeedback(null);
    try {
      const session = await activeAdapter.loginWithCredentials({
        apiBaseUrl: apiBaseUrl.trim(),
        username: username.trim(),
        password,
        protocol,
      });
      musicAuthManager.commitSession(session);
      setPassword('');
      setFeedback({ type: 'ok', text: `已连接服务：${session.nickname}` });
      onLoggedIn?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : '连接音乐服务器失败',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSpotifyOAuth = async () => {
    if (!activeAdapter?.startOAuthPkce) return;
    if (!spotifyClientId.trim()) {
      setFeedback({ type: 'err', text: '请输入 Spotify Developer Dashboard 中的 Client ID' });
      return;
    }
    const redirectUri = `${window.location.origin}${window.location.pathname}`;
    await activeAdapter.startOAuthPkce(spotifyClientId.trim(), redirectUri);
  };

  const handleSandboxLogin = async () => {
    if (!activeAdapter) return;
    setLoading(true);
    try {
      const session = await activeAdapter.loginSandbox();
      musicAuthManager.commitSession(session);
      setFeedback({
        type: 'ok',
        text: `已进入 ${activeAdapter.displayName} 体验登录会话，可在右侧歌单中浏览云端同步效果`,
      });
      onLoggedIn?.();
    } finally {
      setLoading(false);
    }
  };

  const redirectUriPreview = `${window.location.origin}${window.location.pathname}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[88vh] w-full max-w-[820px] flex-col overflow-hidden border border-[#ebd07b]/35 bg-[#090d14]/95 shadow-[0_24px_90px_rgba(0,0,0,0.85)] md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Platform Rail */}
        <div className="flex w-full shrink-0 flex-col border-b border-white/10 bg-[#070a10] p-4 md:w-[238px] md:border-b-0 md:border-r">
          <div className="mb-4">
            <div className="font-mono-tech text-[9.5px] tracking-[0.2em] text-[#ebd07b]/80">
              MUSIC ACCOUNT GATEWAY
            </div>
            <h2 className="mt-1 text-[16px] font-bold tracking-wide text-[#f2f5fa]">
              音乐软件账号接入
            </h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-white/48">
              标准可插拔登录接口，支持真实网关、OAuth 与一键体验
            </p>
            {isDesktopExeHost() && (
              <div className="font-mono-tech mt-2 inline-flex items-center gap-1.5 border border-emerald-400/35 bg-emerald-500/10 px-2 py-0.5 text-[9.5px] text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                BUILT-IN GATEWAY ONLINE
              </div>
            )}
          </div>

          <div className="flex flex-row gap-1.5 overflow-x-auto md:flex-col">
            {authState.adapters.map((adapter) => {
              const connected = Boolean(authState.sessions[adapter.platformId]);
              const isSelected = selectedTab === adapter.platformId;
              return (
                <button
                  key={adapter.platformId}
                  onClick={() => setSelectedTab(adapter.platformId)}
                  className={`group flex shrink-0 items-center justify-between border px-3 py-2.5 text-left transition-all ${
                    isSelected
                      ? 'border-[#ebd07b]/60 bg-[#ebd07b]/10 text-[#f5f7fb]'
                      : 'border-white/8 bg-white/[0.02] text-white/65 hover:border-white/20 hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: adapter.accentColor,
                        boxShadow: connected ? `0 0 8px ${adapter.accentColor}` : 'none',
                      }}
                    />
                    <div>
                      <div className="text-[12.5px] font-medium leading-tight">
                        {adapter.displayName}
                      </div>
                      <div className="font-mono-tech mt-0.5 text-[9px] text-white/40">
                        {adapter.englishName}
                      </div>
                    </div>
                  </div>
                  {connected && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#ebd07b]" />
                  )}
                </button>
              );
            })}

            <div className="my-1 hidden h-[1px] bg-white/10 md:block" />

            <button
              onClick={() => setSelectedTab('dev_spec')}
              className={`flex shrink-0 items-center gap-2 border px-3 py-2 text-left text-[11.5px] transition-all ${
                selectedTab === 'dev_spec'
                  ? 'border-[#ebd07b]/60 bg-[#ebd07b]/10 text-[#ebd07b]'
                  : 'border-white/8 bg-white/[0.02] text-white/55 hover:border-white/20 hover:text-white/85'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>接口契约 / 扩展文档</span>
            </button>
          </div>
        </div>

        {/* Right Workspace */}
        <div className="cad-scroll flex flex-1 flex-col overflow-y-auto p-5 sm:p-6">
          {/* Close button */}
          <button
            onClick={onClose}
            aria-label="关闭窗口"
            className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center border border-white/15 bg-white/5 text-white/65 transition hover:border-[#ebd07b]/60 hover:text-[#ebd07b]"
          >
            <X className="h-4 w-4" />
          </button>

          {selectedTab === 'dev_spec' ? (
            <div className="space-y-4 pr-4">
              <div>
                <div className="font-mono-tech text-[10px] tracking-[0.16em] text-[#ebd07b]">
                  EXTENSION INTERFACE // window.SavingLightMusicAuth
                </div>
                <h3 className="mt-1 text-[17px] font-bold text-white">
                  音乐软件账号登录接口规范
                </h3>
                <p className="mt-1 text-[12px] leading-relaxed text-white/60">
                  播放器已内置标准 <code className="text-[#ebd07b]">IMusicAccountAdapter</code> 契约与运行时桥接对象。
                  未来接入任何官方 SDK、Electron 桌面壳、本地 NeteaseCloudMusicApi / QQMusicApi 或私有音乐后端，均可直接注册适配，无需改动播放器核心代码。
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                <div className="border border-white/10 bg-white/[0.03] p-3">
                  <div className="font-mono-tech text-[#ebd07b]">已注册适配器</div>
                  <div className="mt-1 text-white/80">
                    {authState.adapters.map((a) => a.platformId).join(' · ')}
                  </div>
                </div>
                <div className="border border-white/10 bg-white/[0.03] p-3">
                  <div className="font-mono-tech text-[#ebd07b]">当前活动会话</div>
                  <div className="mt-1 text-white/80">
                    {authState.activePlatform
                      ? `${authState.sessions[authState.activePlatform]?.nickname} (${authState.sessions[authState.activePlatform]?.mode.toUpperCase()})`
                      : '未登录（本地模式）'}
                  </div>
                </div>
              </div>

              <pre className="cad-scroll overflow-x-auto border border-white/12 bg-[#05070b] p-3.5 font-mono-tech text-[10.5px] leading-relaxed text-[#cfd8e6]">
                {DEV_SNIPPET}
              </pre>
            </div>
          ) : activeAdapter ? (
            <div className="flex flex-1 flex-col space-y-4">
              {/* Header */}
              <div className="pr-8">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: activeAdapter.accentColor }}
                  />
                  <h3 className="text-[18px] font-bold text-white">
                    {activeAdapter.displayName}
                  </h3>
                  <span className="font-mono-tech border border-white/15 px-1.5 py-0.5 text-[9.5px] text-white/55">
                    {activeAdapter.englishName}
                  </span>
                </div>
                <p className="mt-1 text-[12px] text-white/58">{activeAdapter.tagline}</p>
              </div>

              {/* Active Session Banner if logged in */}
              {activeSession && (
                <div className="flex flex-wrap items-center justify-between gap-3 border border-[#ebd07b]/40 bg-[#ebd07b]/10 px-3.5 py-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[14px] font-bold text-[#090c12]"
                      style={{ backgroundColor: activeAdapter.accentColor }}
                    >
                      {activeSession.avatarText}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-white">
                          {activeSession.nickname}
                        </span>
                        <span className="font-mono-tech rounded bg-black/45 px-1.5 py-0.5 text-[9px] text-[#ebd07b]">
                          {activeSession.mode === 'live' ? 'LIVE API' : 'SANDBOX 体验'}
                        </span>
                      </div>
                      <div className="font-mono-tech mt-0.5 text-[10px] text-white/55">
                        UID: {activeSession.userId}
                        {activeSession.apiBaseUrl ? ` · ${activeSession.apiBaseUrl}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {authState.activePlatform !== activeSession.platformId && (
                      <button
                        onClick={() => musicAuthManager.switchActivePlatform(activeSession.platformId)}
                        className="border border-[#ebd07b]/50 bg-[#ebd07b]/15 px-2.5 py-1 text-[11px] text-[#ebd07b] hover:bg-[#ebd07b]/25"
                      >
                        设为当前曲库
                      </button>
                    )}
                    <button
                      onClick={() => musicAuthManager.logout(activeSession.platformId)}
                      className="flex items-center gap-1 border border-white/15 bg-black/30 px-2.5 py-1 text-[11px] text-white/70 hover:border-red-400/50 hover:text-red-300"
                    >
                      <LogOut className="h-3 w-3" />
                      退出
                    </button>
                  </div>
                </div>
              )}

              {/* Auth Method Tabs */}
              <div className="flex flex-wrap gap-1.5 border-b border-white/10 pb-3">
                {activeAdapter.supportedMethods.includes('qr') && (
                  <button
                    onClick={() => setMethodTab('qr')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] transition ${
                      methodTab === 'qr'
                        ? 'bg-[#ebd07b] font-semibold text-[#090c12]'
                        : 'border border-white/12 text-white/65 hover:text-white'
                    }`}
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    扫码登录 (API网关)
                  </button>
                )}
                {activeAdapter.supportedMethods.includes('oauth_pkce') && (
                  <button
                    onClick={() => setMethodTab('oauth_pkce')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] transition ${
                      methodTab === 'oauth_pkce'
                        ? 'bg-[#ebd07b] font-semibold text-[#090c12]'
                        : 'border border-white/12 text-white/65 hover:text-white'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    OAuth 2.0 PKCE
                  </button>
                )}
                {activeAdapter.supportedMethods.includes('cookie') && (
                  <button
                    onClick={() => setMethodTab('cookie')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] transition ${
                      methodTab === 'cookie'
                        ? 'bg-[#ebd07b] font-semibold text-[#090c12]'
                        : 'border border-white/12 text-white/65 hover:text-white'
                    }`}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Cookie / Token 登录
                  </button>
                )}
                {activeAdapter.supportedMethods.includes('credentials') && (
                  <button
                    onClick={() => setMethodTab('credentials')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] transition ${
                      methodTab === 'credentials'
                        ? 'bg-[#ebd07b] font-semibold text-[#090c12]'
                        : 'border border-white/12 text-white/65 hover:text-white'
                    }`}
                  >
                    <Server className="h-3.5 w-3.5" />
                    服务器账号连接
                  </button>
                )}
              </div>

              {/* Method Panel Content */}
              {methodTab === 'qr' && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[190px_1fr]">
                  <div className="flex flex-col items-center justify-center border border-white/12 bg-[#06090f] p-3">
                    {qrChallenge?.qrImageDataUrl ? (
                      <img
                        src={qrChallenge.qrImageDataUrl}
                        alt="登录二维码"
                        className="h-[156px] w-[156px] rounded border border-white/10"
                      />
                    ) : (
                      <div className="flex h-[156px] w-[156px] items-center justify-center text-[11px] text-white/40">
                        正在生成二维码…
                      </div>
                    )}
                    <button
                      onClick={handleRefreshQr}
                      disabled={loading}
                      className="mt-2.5 flex items-center gap-1 text-[11px] text-[#ebd07b]/85 hover:text-[#ebd07b]"
                    >
                      <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                      刷新二维码
                    </button>
                  </div>

                  <div className="flex flex-col justify-between space-y-3">
                    <div className="space-y-2.5">
                      <label className="block">
                        <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                          API 网关地址 (BASE URL)
                        </span>
                        <div className="mt-1 flex gap-2">
                          <input
                            type="text"
                            value={apiBaseUrl}
                            onChange={(e) => setApiBaseUrl(e.target.value)}
                            placeholder="http://localhost:3000"
                            className="font-mono-tech flex-1 border border-white/15 bg-black/50 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-[#ebd07b]"
                          />
                          <button
                            onClick={handleRefreshQr}
                            className="border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-white/80 hover:border-[#ebd07b]/60"
                          >
                            重连
                          </button>
                        </div>
                      </label>

                      <div className="border border-white/10 bg-white/[0.03] p-2.5 text-[11px] leading-relaxed text-white/68">
                        <span className="font-mono-tech mr-1.5 text-[#ebd07b]">
                          [{qrChallenge?.mode === 'live' ? 'LIVE' : 'STANDBY'}]
                        </span>
                        {qrStatusMsg || '正在连接内置网易云扫码网关…'}
                      </div>

                      {isDesktopExeHost() &&
                        (activeAdapter.platformId === 'netease' || activeAdapter.platformId === 'qqmusic') && (
                          <button
                            type="button"
                            onClick={handleOfficialWebLogin}
                            disabled={loading}
                            className="flex w-full items-center justify-center gap-2 border border-[#ebd07b]/60 bg-[#ebd07b]/15 px-3 py-2 text-[12px] font-semibold text-[#ebd07b] transition hover:bg-[#ebd07b]/25"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            {activeAdapter.platformId === 'qqmusic'
                              ? '打开 QQ 音乐官方网页扫码登录'
                              : '打开网易云官方网页扫码登录（防风控备选）'}
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              )}

              {methodTab === 'cookie' && (
                <form onSubmit={handleTokenLogin} className="space-y-3">
                  {activeAdapter.defaultApiBaseUrl && (
                    <label className="block">
                      <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                        可选网关地址 (API BASE URL)
                      </span>
                      <input
                        type="text"
                        value={apiBaseUrl}
                        onChange={(e) => setApiBaseUrl(e.target.value)}
                        className="font-mono-tech mt-1 w-full border border-white/15 bg-black/50 px-3 py-2 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                      />
                    </label>
                  )}

                  <label className="block">
                    <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                      COOKIE / ACCESS TOKEN
                    </span>
                    <textarea
                      rows={3}
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder={
                        activeAdapter.platformId === 'spotify'
                          ? '粘贴 Spotify OAuth Bearer Access Token…'
                          : '粘贴 MUSIC_U=... 或网页版音乐软件完整 Cookie…'
                      }
                      className="font-mono-tech mt-1 w-full resize-none border border-white/15 bg-black/50 px-3 py-2 text-[11.5px] text-white outline-none focus:border-[#ebd07b]"
                    />
                  </label>

                  <label className="block">
                    <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                      自定义显示昵称（可选）
                    </span>
                    <input
                      type="text"
                      value={nicknameHint}
                      onChange={(e) => setNicknameHint(e.target.value)}
                      placeholder="例如：我的主账号"
                      className="mt-1 w-full border border-white/15 bg-black/50 px-3 py-1.5 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={loading}
                    className="flex w-full items-center justify-center gap-2 bg-[#ebd07b] py-2 text-[12.5px] font-bold text-[#090c12] transition hover:bg-[#f5dc8f]"
                  >
                    <UserCheck className="h-4 w-4" />
                    挂载凭据并登录
                  </button>
                </form>
              )}

              {methodTab === 'oauth_pkce' && (
                <div className="space-y-3">
                  <div className="border border-white/10 bg-white/[0.03] p-3 text-[11.5px] leading-relaxed text-white/65">
                    填入 Spotify Developer Dashboard 创建应用后得到的 <code className="text-[#ebd07b]">Client ID</code>，
                    并将下方回调地址添加到 Redirect URIs，即可在纯浏览器内完成标准 OAuth 2.0 PKCE 授权。
                  </div>

                  <label className="block">
                    <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                      SPOTIFY CLIENT ID
                    </span>
                    <input
                      type="text"
                      value={spotifyClientId}
                      onChange={(e) => setSpotifyClientId(e.target.value)}
                      placeholder="例如：a1b2c3d4e5f6..."
                      className="font-mono-tech mt-1 w-full border border-white/15 bg-black/50 px-3 py-2 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                    />
                  </label>

                  <div className="flex items-center justify-between border border-white/10 bg-black/40 px-3 py-2">
                    <div className="truncate font-mono-tech text-[10.5px] text-white/60">
                      Redirect URI: <span className="text-white/90">{redirectUriPreview}</span>
                    </div>
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-[#ebd07b]" />
                  </div>

                  <button
                    onClick={handleSpotifyOAuth}
                    className="flex w-full items-center justify-center gap-2 bg-[#1ed760] py-2 text-[12.5px] font-bold text-[#07110b] transition hover:brightness-110"
                  >
                    前往 Spotify 授权登录
                  </button>
                </div>
              )}

              {methodTab === 'credentials' && (
                <form onSubmit={handleCredentialsLogin} className="space-y-3">
                  <div className="flex gap-2 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setProtocol('subsonic')}
                      className={`flex-1 border py-1.5 ${
                        protocol === 'subsonic'
                          ? 'border-[#ebd07b] bg-[#ebd07b]/15 text-[#ebd07b]'
                          : 'border-white/12 text-white/55'
                      }`}
                    >
                      Navidrome / Subsonic
                    </button>
                    <button
                      type="button"
                      onClick={() => setProtocol('custom_json')}
                      className={`flex-1 border py-1.5 ${
                        protocol === 'custom_json'
                          ? 'border-[#ebd07b] bg-[#ebd07b]/15 text-[#ebd07b]'
                          : 'border-white/12 text-white/55'
                      }`}
                    >
                      自定义 REST API
                    </button>
                  </div>

                  <label className="block">
                    <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                      服务器地址 (SERVER URL)
                    </span>
                    <input
                      type="text"
                      value={apiBaseUrl}
                      onChange={(e) => setApiBaseUrl(e.target.value)}
                      placeholder="http://localhost:4533"
                      className="font-mono-tech mt-1 w-full border border-white/15 bg-black/50 px-3 py-1.5 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                        用户名 / ACCOUNT
                      </span>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="admin"
                        className="mt-1 w-full border border-white/15 bg-black/50 px-3 py-1.5 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                      />
                    </label>
                    <label className="block">
                      <span className="font-mono-tech text-[10px] tracking-wider text-white/55">
                        密码 / API KEY
                      </span>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="mt-1 w-full border border-white/15 bg-black/50 px-3 py-1.5 text-[12px] text-white outline-none focus:border-[#ebd07b]"
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="flex w-full items-center justify-center gap-2 bg-[#ebd07b] py-2 text-[12.5px] font-bold text-[#090c12] transition hover:bg-[#f5dc8f]"
                  >
                    连接私有音乐库
                  </button>
                </form>
              )}

              {/* Feedback banner */}
              {feedback && (
                <div
                  className={`border px-3 py-2 text-[11.5px] ${
                    feedback.type === 'ok'
                      ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-red-400/40 bg-red-500/10 text-red-200'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Footer: Instant 1-Click Sandbox Preview Login */}
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3.5">
                <span className="text-[11px] text-white/48">
                  暂时没有部署 API 网关？可直接一键体验登录状态与云端歌单同步：
                </span>
                <button
                  onClick={handleSandboxLogin}
                  disabled={loading}
                  className="flex items-center gap-1.5 border border-[#ebd07b]/55 bg-[#ebd07b]/12 px-3 py-1.5 text-[11.5px] font-medium text-[#ebd07b] transition hover:bg-[#ebd07b]/25"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  一键体验登录 ({activeAdapter.displayName})
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
