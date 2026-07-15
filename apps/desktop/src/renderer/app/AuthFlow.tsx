import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { useAuthViewStore } from '../store/authViewStore';

export function AuthFlow(): JSX.Element {
  const view = useAuthViewStore((state) => state.view);

  if (view === 'register') return <RegisterPage />;
  if (view === 'forgot-password') return <ForgotPasswordPage />;
  return <LoginPage />;
}



