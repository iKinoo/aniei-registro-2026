import { ProcesarColaConstanciasGeneral } from '@/application/use-cases/ProcesarColaConstanciasGeneral';
import { getColaConstanciasRepository, getCorreoConstanciaService, getIdGenerator, getPdfService, getStorageService, getTransactionManager } from '@/infrastructure/config/container';
import { estaEnMantenimiento } from '@/shared/maintenance/estadoMantenimiento';

const globalCola = globalThis as typeof globalThis & { colaConstanciasIniciada?: boolean };

export function iniciarColaConstanciasGeneral(): void {
  if (process.env.CONSTANCIAS_WORKER_ENABLED !== 'true' || globalCola.colaConstanciasIniciada) return;
  globalCola.colaConstanciasIniciada = true;
  let ultimoError = 0;

  const ejecutar = async () => {
    try {
      if (estaEnMantenimiento()) return;
      const caso = new ProcesarColaConstanciasGeneral(
        getTransactionManager(), getPdfService(), getStorageService(), getCorreoConstanciaService(), getIdGenerator(),
      );
      const trabajo = await caso.reclamar();
      if (!trabajo) return;
      const latido = setInterval(() => {
        void getColaConstanciasRepository().renovar(trabajo.token).catch(() => {});
      }, 20_000);
      latido.unref();
      try {
        await caso.procesar(trabajo);
      } finally {
        clearInterval(latido);
      }
    } catch {
      if (Date.now() - ultimoError > 60_000) {
        console.error('No se pudo procesar la cola de constancias generales. Revise la base de datos, las migraciones y la configuración de servicios.');
        ultimoError = Date.now();
      }
    } finally {
      setTimeout(() => { void ejecutar(); }, 5_000).unref();
    }
  };

  setTimeout(() => { void ejecutar(); }, 5_000).unref();
}
