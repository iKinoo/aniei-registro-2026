'use server';

import { z } from 'zod';
import { requireAdmin } from '@/shared/auth/requireAdmin';
import { getAuthService, getColaConstanciasRepository, getTransactionManager, reportarErrorEnAccion } from '@/infrastructure/config/container';
import { GestionarEnvioConstanciasGeneral } from '@/application/use-cases/GestionarEnvioConstanciasGeneral';
import { ESTADOS_ENVIO_CONSTANCIA } from '@/application/dtos/EnvioConstanciaGeneralDTO';

const filtrosSchema = z.object({
  estado: z.enum(['TODOS', ...ESTADOS_ENVIO_CONSTANCIA]),
  busqueda: z.string().trim().max(150),
  verificacion: z.enum(['TODOS', 'VERIFICADOS', 'NO_VERIFICADOS']),
  pagina: z.number().int().min(1).max(100_000),
});
const folioSchema = z.string().regex(/^ANI26-\d{4,10}$/);
const foliosSchema = z.array(folioSchema).min(1).max(500);
const configuracionSchema = z.object({
  pausada: z.boolean(),
  intervaloSegundos: z.number().int().min(10).max(3600),
  limiteDiario: z.number().int().min(1).max(1900),
});

function crearCaso() {
  return new GestionarEnvioConstanciasGeneral(getColaConstanciasRepository(), getTransactionManager());
}

export async function consultarEnviosConstanciasAction(entrada: unknown) {
  try {
    await requireAdmin();
    const filtros = filtrosSchema.safeParse(entrada);
    if (!filtros.success) return { success: false as const, error: 'Los filtros son inválidos.' };
    const data = await crearCaso().consultar(filtros.data);
    return { success: true as const, data };
  } catch (error) {
    reportarErrorEnAccion('consultarEnviosConstanciasAction', error);
    return { success: false as const, error: 'No se pudo consultar la cola. Verifique que la migración de constancias esté aplicada.' };
  }
}

export async function encolarConstanciasAction(entrada: unknown, seleccion: unknown) {
  try {
    await requireAdmin();
    const sesion = await getAuthService().getCurrentSession();
    if (!sesion) return { success: false as const, error: 'La sesión ha expirado.' };
    const filtros = filtrosSchema.safeParse(entrada);
    const folios = foliosSchema.nullable().safeParse(seleccion);
    if (!filtros.success || !folios.success) return { success: false as const, error: 'La selección o los filtros son inválidos.' };
    const cantidad = await crearCaso().encolar(filtros.data, folios.data, sesion.folioRegistro);
    return { success: true as const, cantidad };
  } catch (error) {
    reportarErrorEnAccion('encolarConstanciasAction', error);
    return { success: false as const, error: 'No se pudieron agregar las constancias a la cola.' };
  }
}

export async function reintentarConstanciasAction(seleccion: unknown, confirmarInciertos: unknown) {
  try {
    await requireAdmin();
    const sesion = await getAuthService().getCurrentSession();
    if (!sesion) return { success: false as const, error: 'La sesión ha expirado.' };
    const entrada = z.object({ folios: foliosSchema, confirmarInciertos: z.boolean() }).safeParse({ folios: seleccion, confirmarInciertos });
    if (!entrada.success) return { success: false as const, error: 'La selección es inválida.' };
    const cantidad = await crearCaso().reintentar(entrada.data.folios, sesion.folioRegistro, entrada.data.confirmarInciertos);
    return { success: true as const, cantidad };
  } catch (error) {
    reportarErrorEnAccion('reintentarConstanciasAction', error);
    return { success: false as const, error: 'No se pudieron reencolar los envíos seleccionados.' };
  }
}

export async function configurarColaConstanciasAction(entrada: unknown) {
  try {
    await requireAdmin();
    const configuracion = configuracionSchema.safeParse(entrada);
    if (!configuracion.success) return { success: false as const, error: 'Use un intervalo de 10 a 3600 segundos y un límite de 1 a 1900 intentos por 24 horas.' };
    await crearCaso().configurar(configuracion.data);
    return { success: true as const };
  } catch (error) {
    reportarErrorEnAccion('configurarColaConstanciasAction', error);
    return { success: false as const, error: 'No se pudo actualizar la configuración de la cola.' };
  }
}

export async function historialConstanciaGeneralAction(entrada: unknown) {
  try {
    await requireAdmin();
    const folio = folioSchema.safeParse(entrada);
    if (!folio.success) return { success: false as const, error: 'El folio es inválido.' };
    const data = await crearCaso().historial(folio.data);
    return { success: true as const, data };
  } catch (error) {
    reportarErrorEnAccion('historialConstanciaGeneralAction', error);
    return { success: false as const, error: 'No se pudo consultar el historial de intentos.' };
  }
}
