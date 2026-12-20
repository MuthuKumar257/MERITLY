import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { PublicLayout } from '../../layouts/PublicLayout';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required'),
  email: z.string().trim().email('Valid email is required'),
  phone: z
    .string()
    .trim()
    .refine((v) => v === '' || (v.length >= 6 && v.length <= 25), 'Enter a valid phone number (min 6 digits) or leave blank')
    .optional(),
  role: z.enum(['DONOR', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'VOLUNTEER']),
  password: z
    .string()
    .min(8, 'At least 8 characters')
    .regex(/[A-Z]/, 'Include an uppercase letter')
    .regex(/[a-z]/, 'Include a lowercase letter')
    .regex(/[0-9]/, 'Include a number'),
});

export function LoginPage() {
  const { login } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values: z.infer<typeof loginSchema>) => {
    setErrorMsg(null);
    try {
      await login(values.email, values.password);
      pushToast('success', 'Signed in to Meritly');
      navigate('/dashboard');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Login failed');
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-md mx-auto px-4 py-14">
        <Card className="p-6 sm:p-8 space-y-6">
          <div>
            <h1 className="text-2xl font-bold">Welcome back</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
              Sign in to access your Meritly portal.
            </p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Email</label>
              <input
                type="email"
                {...register('email')}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                placeholder="you@example.org"
              />
              {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Password</label>
              <input
                type="password"
                {...register('password')}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                placeholder="••••••••"
              />
              {errors.password && <p className="text-xs text-red-600 mt-1">{errors.password.message}</p>}
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-200">
                {errorMsg}
              </div>
            )}

            <Button type="submit" loading={isSubmitting} className="w-full">
              Sign in
            </Button>
          </form>

          <div className="flex items-center justify-between text-xs text-stone-500">
            <span>Need password recovery? Contact an administrator.</span>
            <Link to="/register" className="text-forest-600 dark:text-forest-400 hover:underline font-medium">
              Create account
            </Link>
          </div>
        </Card>
      </div>
    </PublicLayout>
  );
}

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: { role: 'DONOR' },
  });

  const onSubmit = async (values: z.infer<typeof registerSchema>) => {
    setErrorMsg(null);
    try {
      const user = await registerUser({
        ...values,
        phone: values.phone?.trim() ? values.phone.trim() : undefined,
      });
      pushToast(
        'success',
        user.approvalStatus === 'PENDING'
          ? 'Account registered! An administrator will approve your manager access shortly.'
          : 'Account created! Welcome to Meritly.',
      );
      navigate('/dashboard');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed');
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-lg mx-auto px-4 py-12">
        <Card className="p-6 sm:p-8 space-y-5">
          <div>
            <h1 className="text-2xl font-bold">Join Meritly</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400 mt-1">
              Collection centre managers and shelter managers require administrator approval.
            </p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Full Name</label>
              <input
                {...register('name')}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                placeholder="Alex Rivera"
              />
              {errors.name && <p className="text-xs text-red-600 mt-1">{errors.name.message}</p>}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Email</label>
                <input
                  type="email"
                  {...register('email')}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                  placeholder="alex@example.org"
                />
                {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>}
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Phone (optional)</label>
                <input
                  {...register('phone')}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                  placeholder="+91-9811111111"
                />
                {errors.phone && <p className="text-xs text-red-600 mt-1">{errors.phone.message}</p>}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Role</label>
              <select
                {...register('role')}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
              >
                <option value="DONOR">Donor</option>
                <option value="VOLUNTEER">Volunteer Courier</option>
                <option value="COLLECTION_MANAGER">Collection Centre Manager (Requires Approval)</option>
                <option value="SHELTER_MANAGER">Shelter Manager (Requires Approval)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Password</label>
              <input
                type="password"
                {...register('password')}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3.5 py-2 text-sm"
                placeholder="Min 8 chars, upper, lower & digit"
              />
              {errors.password && <p className="text-xs text-red-600 mt-1">{errors.password.message}</p>}
            </div>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 p-3 text-xs text-red-700 dark:text-red-200">
                {errorMsg}
              </div>
            )}

            <Button type="submit" loading={isSubmitting} className="w-full">
              Create Account
            </Button>
          </form>

          <p className="text-xs text-center text-stone-500">
            Already have an account?{' '}
            <Link to="/login" className="text-forest-600 dark:text-forest-400 font-medium hover:underline">
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </PublicLayout>
  );
}
