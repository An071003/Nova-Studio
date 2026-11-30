'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { ForgotPasswordSchema } from '@nova/shared';
import { Button, Card, Input } from '@nova/ui';
import { NovaLogo } from '../../components/NovaLogo';
import { NovaApiError, apiClient } from '../../lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [submitted, setSubmitted] = useState(false);

  const mutation = useMutation({
    mutationFn: (normalizedEmail: string) =>
      apiClient.forgotPassword({ email: normalizedEmail }),
    onSuccess: () => {
      setSubmitted(true);
    },
    onError: (err) => {
      setFieldError(err instanceof NovaApiError ? err.message : 'Unable to send reset link.');
    },
  });

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = ForgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError('Enter a valid email address.');
      return;
    }
    setFieldError(undefined);
    mutation.mutate(parsed.data.email);
  }

  return (
    <main className="min-h-screen nova-auth-bg flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-8 shadow-2xl">
        <div className="flex flex-col gap-6">
          <header className="flex flex-col gap-2">
            <NovaLogo />
            <h1 className="text-[20px] font-semibold text-[var(--text-primary)] mt-2 mb-0">
              Reset your password
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)] m-0">
              Enter your email address and we&apos;ll send you a reset link.
            </p>
          </header>

          {submitted ? (
            <div
              role="status"
              data-testid="forgot-password-success"
              className="rounded-[var(--radius-control)] border border-[var(--accent)]/40 bg-[var(--accent)]/10 p-4 text-[13px] text-[var(--text-primary)] flex flex-col gap-2"
            >
              <p className="m-0 font-medium">Check your inbox</p>
              <p className="m-0 text-[var(--text-secondary)]">
                If an account exists for <span className="font-mono">{email}</span>, a password
                reset link has been sent (valid for 30 minutes).
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
              <Input
                id="forgot-email"
                name="email"
                type="email"
                label="Email"
                placeholder="designer@nova.dev"
                autoComplete="email"
                value={email}
                error={fieldError}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldError) setFieldError(undefined);
                }}
                required
              />
              <Button type="submit" size="lg" loading={mutation.isPending} className="w-full">
                {mutation.isPending ? 'Sending link…' : 'Send reset link'}
              </Button>
            </form>
          )}

          <footer className="text-[13px] text-[var(--text-secondary)] text-center pt-2 border-t border-[var(--border)]">
            Remembered your password?{' '}
            <Link href="/login" className="text-[var(--accent-2)] hover:underline font-medium">
              Back to sign in
            </Link>
          </footer>
        </div>
      </Card>
    </main>
  );
}
