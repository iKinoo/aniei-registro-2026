import { requireAdmin } from '@/shared/auth/requireAdmin';
import { EnvioConstanciasGeneralClient } from './EnvioConstanciasGeneralClient';

export const metadata = { title: 'Envío de constancias generales | CPanel ANIEI 2026' };

export default async function EnvioConstanciasGeneralPage() {
  await requireAdmin();
  return <EnvioConstanciasGeneralClient />;
}
