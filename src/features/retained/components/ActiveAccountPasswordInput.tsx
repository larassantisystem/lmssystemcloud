import React, { useState } from 'react';
import { Lock, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { useAuth } from '../../../core/auth/AuthContext';
import { authService } from '../../../core/auth/authService';
import { UserProfile } from '../../../types';

export async function verifyActiveAccountPassword(
  user: UserProfile | null,
  passwordInput: string
): Promise<{ valid: boolean; error?: string }> {
  if (!user || !user.nik) {
    return { valid: false, error: 'Akun aktif tidak ditemukan. Silakan login ulang.' };
  }
  if (!passwordInput.trim()) {
    return { valid: false, error: 'Kata sandi akun aktif wajib diisi untuk konfirmasi.' };
  }
  return authService.verifyPassword(user.nik, passwordInput);
}

interface ActiveAccountPasswordInputProps {
  value: string;
  onChange: (val: string) => void;
  label?: string;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
  compact?: boolean;
}

export const ActiveAccountPasswordInput: React.FC<ActiveAccountPasswordInputProps> = ({
  value,
  onChange,
  label = 'Konfirmasi Password Akun Aktif',
  error,
  disabled = false,
  autoFocus = false,
  compact = false,
}) => {
  const { user } = useAuth();
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div
      className={`rounded-2xl border ${
        error ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200 bg-slate-50/80'
      } ${compact ? 'p-3' : 'p-3.5'} space-y-2`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span>
            {label} <span className="text-rose-500">*</span>
          </span>
        </label>
        <span className="text-[11px] font-semibold text-slate-600 truncate">
          {user?.name || 'Staf QC'}
          {user?.nik ? <span className="font-mono text-slate-500"> ({user.nik})</span> : null}
        </span>
      </div>

      <div className="relative">
        <input
          type={showPassword ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          autoFocus={autoFocus}
          autoComplete="current-password"
          placeholder="Masukkan kata sandi akun aktif..."
          className="w-full text-xs border border-slate-300 rounded-xl pl-3.5 pr-9 py-2 bg-white font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:bg-slate-100"
        />
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          tabIndex={-1}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          title={showPassword ? 'Sembunyikan password' : 'Lihat password'}
        >
          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
