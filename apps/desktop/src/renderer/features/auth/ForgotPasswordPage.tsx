import { useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { FormField } from '../../components/ui/FormField';
import { useAuthStore } from '../../store/authStore';
import { useAuthViewStore } from '../../store/authViewStore';


export function ForgotPasswordPage(): JSX.Element {
  const requestPasswordReset = useAuthStore((state) => state.requestPasswordReset);
  const errorMessage = useAuthStore((state) => state.errorMessage);
  const setView = useAuthViewStore((state) => state.setView);

  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [wasSent, setWasSent] = useState(false);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setIsLoading(true);
    try {
      await requestPasswordReset(email);
      setWasSent(true);
    } catch {
      // a mensagem de erro já fica disponível via errorMessage
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Recuperar senha"
      subtitle="Enviaremos um link de redefinição para o seu email"
      footer={
        <button
          type="button"
          onClick={() => setView('login')}
          className="font-medium text-primary hover:underline"
        >
          Voltar para o login
        </button>
      }
    >
      {wasSent ? (
        <p className="text-center text-sm text-neutral-300">
          Se o email existir na nossa base, um link de recuperação foi enviado.
        </p>
      ) : (
        <form className="space-y-4" onSubmit={handleSubmit}>
          <FormField
            label="Email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />

          {errorMessage && <p className="text-xs text-red-400">{errorMessage}</p>}

          <Button isLoading={isLoading}>Enviar link</Button>
        </form>
      )}
    </AuthLayout>
  );
}



