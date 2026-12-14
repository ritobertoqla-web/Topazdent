import { useEffect, useRef, useState } from 'react';
import { Camera, Crown, LogOut, User, X } from 'lucide-react';
import type { UserProfilePublic } from '../types/studio';
import { isAllowedImageFile } from '../utils/studioRules';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserProfilePublic | null;
  userToken: string;
  onAuthSuccess: (user: UserProfilePublic, token: string) => void;
  onUserUpdated: (user: UserProfilePublic) => void;
  onLogout: () => void;
}

async function fileToAvatarPayload(file: File): Promise<{
  blob: Blob;
  dataUrl: string;
  fileName: string;
  mimeType: string;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = objectUrl;
    });
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const scale = Math.max(size / img.width, size / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      ctx.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
      const mimeType = 'image/jpeg';
      const dataUrl = canvas.toDataURL(mimeType, 0.86);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Could not encode image'))),
          mimeType,
          0.86,
        );
      });
      return {
        blob,
        dataUrl,
        fileName: 'avatar.jpg',
        mimeType,
      };
    }
  } catch {
    // Fallback to raw file below
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
  return {
    blob: file,
    dataUrl,
    fileName: file.name,
    mimeType: file.type || 'image/jpeg',
  };
}

export function AccountModal({
  isOpen,
  onClose,
  currentUser,
  userToken,
  onAuthSuccess,
  onUserUpdated,
  onLogout,
}: AccountModalProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [country, setCountry] = useState('');
  const [password, setPassword] = useState('');
  const [registerAvatarDataUrl, setRegisterAvatarDataUrl] = useState('');
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const registerAvatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAvatarLoadError(false);
  }, [currentUser?.avatarUrl]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setIsSubmitting(true);

    try {
      const endpoint =
        mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? {
              username,
              displayName,
              country,
              password,
              ...(registerAvatarDataUrl
                ? { avatarDataUrl: registerAvatarDataUrl }
                : {}),
            }
          : { username, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed.');
      }

      setAvatarLoadError(false);
      setRegisterAvatarDataUrl('');
      onAuthSuccess(data.user, data.token);
      setPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRegisterAvatarPick(file: File | undefined) {
    if (!file) return;
    setErrorMsg('');
    if (!isAllowedImageFile(file.name, file.type)) {
      setErrorMsg('Please select a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Profile photo must be under 5 MB.');
      return;
    }
    try {
      const prepared = await fileToAvatarPayload(file);
      setRegisterAvatarDataUrl(prepared.dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load photo.');
    }
  }

  async function handleAvatarChange(file: File | undefined) {
    if (!file || !userToken) return;
    setErrorMsg('');
    if (!isAllowedImageFile(file.name, file.type)) {
      setErrorMsg('Please select a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Profile photo must be under 5 MB.');
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const prepared = await fileToAvatarPayload(file);
      const res = await fetch('/api/auth/avatar', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': prepared.mimeType,
          'X-File-Name': encodeURIComponent(prepared.fileName),
        },
        body: prepared.blob,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to upload profile photo.');
      }
      setAvatarLoadError(false);
      onUserUpdated(data.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setIsUploadingAvatar(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Member Account"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#111114] p-7 shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-2.5">
            <User className="h-5 w-5 text-amber-400" />
            <h2 className="font-display text-lg font-bold text-zinc-100">
              {currentUser ? 'Your Studio Profile' : 'Member Account'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Account Modal"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {currentUser ? (
          <div className="mt-6 space-y-6">
            <div className="flex items-center gap-4">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                {currentUser.avatarUrl && !avatarLoadError ? (
                  <img
                    src={currentUser.avatarUrl}
                    alt={currentUser.displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarLoadError(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-display text-xl font-bold text-amber-400">
                    {currentUser.displayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-display text-base font-bold text-zinc-100">
                    {currentUser.displayName}
                  </span>
                  {currentUser.isVip ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                      <Crown className="h-3 w-3" />
                      <span>VIP Member</span>
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-zinc-400">
                  @{currentUser.username} · {currentUser.country}
                </div>
              </div>
            </div>

            <div>
              <input
                ref={avatarInputRef}
                id="profile-avatar-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => void handleAvatarChange(e.target.files?.[0])}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={isUploadingAvatar}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Camera className="h-4 w-4 text-amber-400" />
                <span>
                  {isUploadingAvatar
                    ? 'Uploading Photo...'
                    : currentUser.avatarUrl
                      ? 'Change Profile Photo'
                      : 'Upload Profile Photo'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-center">
              <div>
                <div className="text-[11px] text-zinc-400">Videos</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-zinc-100">
                  {currentUser.videosSubmitted}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Bookings</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-zinc-100">
                  {currentUser.bookingsCount}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-400">Usage Score</div>
                <div className="mt-1 font-mono text-base font-bold tabular-nums text-amber-400">
                  {currentUser.usageScore}
                </div>
              </div>
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {errorMsg}
              </div>
            ) : null}

            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-800 px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-1">
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg('');
                }}
                className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg('');
                }}
                className={`flex-1 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Sign In
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-username-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Username
                </label>
                <input
                  id="auth-username-input"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. alex_8k"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                  required
                />
              </div>

              {mode === 'register' ? (
                <>
                  <div className="flex items-center gap-3.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                      {registerAvatarDataUrl ? (
                        <img
                          src={registerAvatarDataUrl}
                          alt="Profile preview"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-amber-400">
                          <Camera className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <input
                        ref={registerAvatarInputRef}
                        id="register-avatar-input"
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={(e) =>
                          void handleRegisterAvatarPick(e.target.files?.[0])
                        }
                        className="sr-only"
                      />
                      <button
                        type="button"
                        onClick={() => registerAvatarInputRef.current?.click()}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        {registerAvatarDataUrl
                          ? 'Change Profile Photo'
                          : 'Add Profile Photo (Optional)'}
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-displayname-input"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Display Name
                    </label>
                    <input
                      id="auth-displayname-input"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your Name"
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="auth-country-input"
                      className="block text-xs font-medium text-zinc-300"
                    >
                      Country
                    </label>
                    <input
                      id="auth-country-input"
                      type="text"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="Country"
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  </div>
                </>
              ) : null}

              <div className="space-y-1.5">
                <label
                  htmlFor="auth-password-input"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Password
                </label>
                <input
                  id="auth-password-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 4 characters"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                  required
                />
              </div>

              {errorMsg ? (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  {errorMsg}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSubmitting
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Create Account'
                    : 'Sign In'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
