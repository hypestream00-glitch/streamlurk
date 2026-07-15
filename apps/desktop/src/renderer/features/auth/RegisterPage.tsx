import { useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { FormField } from '../../components/ui/FormField';
import { useAuthStore } from '../../store/authStore';
import { useAuthViewStore } from '../../store/authViewStore';


export function RegisterPage(): JSX.Element {
  const signUp = useAuthStore((state) => state.signUp);
  const errorMessage = useAuthStore((state) => state.errorMessage);
  const setView = useAuthViewStore((state) => state.setView);

  const [inviteCode, setInviteCode] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setLocalError(null);

    if (password !== confirmPassword) {
      setLocalError('As senhas não coincidem.');
      return;
    }

    setIsLoading(true);
    try {
      await signUp({ email, password, username, inviteCode });
    } catch {
      // a mensagem de erro já fica disponível via errorMessage
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Criar conta"
      subtitle="É necessário um código de convite válido"
      footer={
        <>
          Já tem conta?{' '}
          <button
            type="button"
            onClick={() => setView('login')}
            className="font-medium text-primary hover:underline"
          >
            Entrar
          </button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={handleSubmit}>
        <FormField
          label="Código de convite"
          type="text"
          autoComplete="off"
          required
          value={inviteCode}
          onChange={(event) => setInviteCode(event.target.value)}
        />
        <FormField
          label="Nome de usuário"
          type="text"
          autoComplete="username"
          required
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <FormField
          label="Senha"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <FormField
          label="Confirmar senha"
          type="password"
          autoComplete="new-password"
          required
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />

        {(localError ?? errorMessage) && (
          <p className="text-xs text-red-400">{localError ?? errorMessage}</p>
        )}

        <Button isLoading={isLoading}>Criar conta</Button>
      </form>
    </AuthLayout>
  );
}



