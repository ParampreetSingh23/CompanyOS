'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { acceptInviteSchema, forgotPasswordSchema, loginSchema, password, type AuthResult } from '@companyos/shared';
import { Button, ButtonLink } from '@/components/ui/button';
import { LoadingBlock } from '@/components/ui/display';
import { Field, Input } from '@/components/ui/form';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function Shell({ title, lead, children }: { title: string; lead: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="max-w-md">
      <h1 className="text-display-lg text-ink max-md:text-display-md">{title}</h1>
      <p className="text-body-md mt-4 text-muted">{lead}</p>
      <div className="mt-8">{children}</div>
    </div>
  );
}

const FormError = ({ message }: { message: string | null }) => (message ? <p role="alert" className="text-body-sm text-error">{message}</p> : null);

/** Only same-site paths are honoured, so `?next=` cannot be used to bounce people to another site. */
const safeNext = (next: string | null) => (next && next.startsWith('/') && !next.startsWith('//') ? next : '/');

export function LoginForm() {
  const { status, login } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(loginSchema) });

  useEffect(() => { if (status === 'authenticated') router.replace(next); }, [status, router, next]);

  return (
    <Shell title="Welcome back" lead="Sign in to your company workspace.">
      <form
        noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit(async (values) => {
          setError(null);
          try { await login(values); } catch (err) { setError(errorMessage(err)); }
        })}
      >
        <Field label="Work email" error={errors.email?.message}>{(a) => <Input type="email" autoComplete="email" autoFocus {...a} {...register('email')} />}</Field>
        <Field label="Password" error={errors.password?.message}>{(a) => <Input type="password" autoComplete="current-password" {...a} {...register('password')} />}</Field>
        <FormError message={error} />
        <div className="mt-2 flex items-center gap-4">
          <Button type="submit" loading={isSubmitting}>Sign in</Button>
          <Link href="/forgot-password" className="text-button text-ink">Forgot password?</Link>
        </div>
      </form>
      <p className="text-body-sm mt-8 text-muted">New here? Accounts are created by invitation from your workspace administrator.</p>
    </Shell>
  );
}

export function ForgotPasswordForm() {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(forgotPasswordSchema) });
  if (sent) {
    return (
      <Shell title="Check your email" lead={sent}>
        <ButtonLink href="/login" variant="secondary">Back to sign in</ButtonLink>
      </Shell>
    );
  }
  return (
    <Shell title="Reset your password" lead="Enter your work email and we will send you a link to choose a new password.">
      <form
        noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit(async (values) => {
          setError(null);
          try { setSent((await api<{ message: string }>('/auth/forgot-password', { body: values })).message); } catch (err) { setError(errorMessage(err)); }
        })}
      >
        <Field label="Work email" error={errors.email?.message}>{(a) => <Input type="email" autoComplete="email" autoFocus {...a} {...register('email')} />}</Field>
        <FormError message={error} />
        <div className="mt-2 flex items-center gap-4">
          <Button type="submit" loading={isSubmitting}>Send reset link</Button>
          <Link href="/login" className="text-button text-ink">Back to sign in</Link>
        </div>
      </form>
    </Shell>
  );
}

const newPasswordSchema = z.object({ password, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function ResetPasswordForm() {
  const token = useSearchParams().get('token');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(newPasswordSchema) });

  if (!token) return <Shell title="This link is incomplete" lead="Open the link from your email again, or request a new one."><ButtonLink href="/forgot-password">Request a new link</ButtonLink></Shell>;
  if (done) return <Shell title="Password updated" lead="For your security, every device has been signed out. Sign in with your new password."><ButtonLink href="/login">Sign in</ButtonLink></Shell>;
  return (
    <Shell title="Choose a new password" lead="Use at least 10 characters. A passphrase works well.">
      <form
        noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit(async (values) => {
          setError(null);
          try { await api('/auth/reset-password', { body: { token, password: values.password } }); setDone(true); } catch (err) { setError(errorMessage(err)); }
        })}
      >
        <Field label="New password" error={errors.password?.message}>{(a) => <Input type="password" autoComplete="new-password" autoFocus {...a} {...register('password')} />}</Field>
        <Field label="Confirm password" error={errors.confirm?.message}>{(a) => <Input type="password" autoComplete="new-password" {...a} {...register('confirm')} />}</Field>
        <FormError message={error} />
        <div className="mt-2"><Button type="submit" loading={isSubmitting}>Update password</Button></div>
      </form>
    </Shell>
  );
}

const acceptSchema = acceptInviteSchema.omit({ token: true }).extend({ confirm: z.string() }).refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

export function AcceptInviteForm() {
  const token = useSearchParams().get('token');
  const router = useRouter();
  const { adopt } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<{ email: string; name: string; organization: string }>(`/auth/invite/${token}`),
    enabled: Boolean(token), retry: false,
  });
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(acceptSchema), values: invite.data ? { name: invite.data.name, password: '', confirm: '' } : undefined });

  if (!token || (invite.error instanceof ApiError && invite.error.status === 404)) {
    return <Shell title="This invitation is no longer valid" lead="It may have expired or already been used. Ask your administrator to send a new one."><ButtonLink href="/login" variant="secondary">Go to sign in</ButtonLink></Shell>;
  }
  if (invite.error) return <Shell title="Something went wrong" lead={errorMessage(invite.error)}><Button variant="secondary" onClick={() => void invite.refetch()}>Try again</Button></Shell>;
  if (!invite.data) return <LoadingBlock />;

  return (
    <Shell title={`Join ${invite.data.organization}`} lead={<>You were invited as <span className="text-ink">{invite.data.email}</span>. Set your name and password to get started.</>}>
      <form
        noValidate className="flex flex-col gap-4"
        onSubmit={handleSubmit(async (values) => {
          setError(null);
          try {
            adopt(await api<AuthResult>('/auth/accept-invite', { body: { token, name: values.name, password: values.password } }));
            router.replace('/');
          } catch (err) { setError(errorMessage(err)); }
        })}
      >
        <Field label="Full name" error={errors.name?.message}>{(a) => <Input autoComplete="name" {...a} {...register('name')} />}</Field>
        <Field label="Password" error={errors.password?.message} hint="At least 10 characters.">{(a) => <Input type="password" autoComplete="new-password" {...a} {...register('password')} />}</Field>
        <Field label="Confirm password" error={errors.confirm?.message}>{(a) => <Input type="password" autoComplete="new-password" {...a} {...register('confirm')} />}</Field>
        <FormError message={error} />
        <div className="mt-2"><Button type="submit" loading={isSubmitting}>Create account</Button></div>
      </form>
    </Shell>
  );
}
