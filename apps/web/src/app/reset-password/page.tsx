'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ResetPasswordSchema } from '@nova/shared';
import { Button, Card, PasswordInput, useToast } from '@nova/ui';
import { NovaLogo } from '../../components/NovaLogo';
import { NovaApiError, apiClient } from '../../lib/api';

export default function ResetPasswordPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('token') ?? '';
    setToken(t);
  }, []);

  const mutation = useMutation({
    mutationFn: () => apiClient.resetPassword({ token, newPassword }),
    onSuccess: () => {
      pushToast({
        title: 'Password updated',
        description: 'Sign in with your new password.',
        tone: 'success',
      });
      router.replace('/login');
    },
    onError: (err) => {
      setFormError(
        err instanceof NovaApiError ? err.message : 'Reset link is invalid or expired.',
      );
    },
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }
    const parsed = ResetPasswordSchema.safeParse({ token, newPassword });
    if (!parsed.success) {
      setFormError('Password must be at least 8 characters and token must be valid.');
      return;
    }
    mutation.mutate();
  }

  return (
    <main className="min-h-screen nova-auth-bg flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-8 shadow-2xl">
        <div className="flex flex-col gap-6">
          <header className="flex flex-col gap-2">
            <NovaLogo />
            <h1 className="text-[20px] font-semibold text-[var(--text-primary)] mt-2 mb-0">
              Choose a new password
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)] m-0">
              Your previous sessions will be signed out automatically.
            </p>
          </header>

          {formError ? (
            <div
              role="alert"
              className="px-3 py-2.5 rounded-[var(--radius-control)] border border-[var(--danger)]/50 bg-[var(--danger)]/10 text-[13px] text-[var(--danger)]"
            >
              {formError}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <PasswordInput
              id="reset-new-password"
              name="newPassword"
              label="New password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <PasswordInput
              id="reset-confirm-password"
              name="confirmPassword"
              label="Confirm password"
              placeholder="Re-enter your password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
            <Button
              type="submit"
              size="lg"
              loading={mutation.isPending}
              disabled={!token}
              className="w-full"
            >
              {mutation.isPending ? 'Updating…' : 'Update password'}
            </Button>
          </form>

          <footer className="text-[13px] text-[var(--text-secondary)] text-center pt-2 border-t border-[var(--border)]">
            <Link href="/login" className="text-[var(--accent-2)] hover:underline font-medium">
              Back to sign in
            </Link>
          </footer>
        </div>
      </Card>
    </main>
  );
}
