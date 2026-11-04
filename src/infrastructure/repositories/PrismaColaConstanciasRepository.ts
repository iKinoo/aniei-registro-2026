import type { Prisma } from '@/generated/prisma/client';
import type { IColaConstanciasRepository } from '@/application/ports/IColaConstanciasRepository';
import { ESTADOS_ENVIO_CONSTANCIA } from '@/application/dtos/EnvioConstanciaGeneralDTO';
import type { FiltrosEnvioConstanciaDTO, PanelEnvioConstanciasDTO, ResultadoEnvioConstanciaDTO, TrabajoConstanciaDTO } from '@/application/dtos/EnvioConstanciaGeneralDTO';
import { evaluarEsperaConstancias, resultadoConstanciaInterrumpida } from '@/core/services/PoliticaColaConstancias';

const ARRENDAMIENTO_MS = 120_000;
const TAMANIO_PAGINA = 25;

export class PrismaColaConstanciasRepository implements IColaConstanciasRepository {
  constructor(private readonly db: Prisma.TransactionClient) {}

  private async ahora(): Promise<Date> {
    const [fila] = await this.db.$queryRaw<Array<{ ahora: Date }>>`SELECT UTC_TIMESTAMP(6) AS ahora`;
    return fila.ahora;
  }

  private filtros(filtros: FiltrosEnvioConstanciaDTO): Prisma.usuariosWhereInput {
    return {
      ...(filtros.verificacion === 'TODOS' ? {} : { verificado: filtros.verificacion === 'VERIFICADOS' }),
      ...(filtros.busqueda ? { OR: ['folio_registro', 'nombre', 'apellido', 'correo'].map(campo => ({ [campo]: { contains: filtros.busqueda } })) } : {}),
      ...(filtros.estado === 'TODOS' ? {} : {
        envio_constancia_general: filtros.estado === 'SIN_ENCOLAR' ? { is: null } : { is: { estado: filtros.estado } },
      }),
    };
  }

  async consultar(filtros: FiltrosEnvioConstanciaDTO): Promise<PanelEnvioConstanciasDTO> {
    const where = this.filtros(filtros);
    const base = this.filtros({ ...filtros, estado: 'TODOS' });
    const ahora = await this.ahora();
    const [usuarios, total, control, usados, conteos] = await Promise.all([
      this.db.usuarios.findMany({ where, orderBy: { folio_registro: 'asc' }, skip: (filtros.pagina - 1) * TAMANIO_PAGINA, take: TAMANIO_PAGINA, select: {
        folio_registro: true, nombre: true, apellido: true, correo: true, verificado: true, envio_constancia_general: true,
      } }),
      this.db.usuarios.count({ where }),
      this.db.cola_constancias_general.findUnique({ where: { id: 1 } }),
      this.db.intentos_constancias_general.count({ where: { inicio_smtp: { gte: new Date(ahora.getTime() - 86_400_000) } } }),
      Promise.all(ESTADOS_ENVIO_CONSTANCIA.map(async estado => [estado, await this.db.usuarios.count({ where: {
        AND: [base, { envio_constancia_general: estado === 'SIN_ENCOLAR' ? { is: null } : { is: { estado } } }],
      } })] as const)),
    ]);
    return {
      usuarios: usuarios.map(usuario => {
        const envio = usuario.envio_constancia_general;
        return {
          folioRegistro: usuario.folio_registro, nombre: `${usuario.nombre} ${usuario.apellido}`, correo: usuario.correo,
          verificado: usuario.verificado, estado: envio?.estado ?? 'SIN_ENCOLAR', destinatario: envio?.destinatario ?? null,
          intentos: envio?.intentos ?? 0, fechaFin: envio?.fecha_fin?.toISOString() ?? null, ultimoError: envio?.ultimo_error ?? null,
          mensajeId: envio?.mensaje_id ?? null, rutaPdf: envio?.ruta_pdf ?? null,
        };
      }),
      total, paginas: Math.max(1, Math.ceil(total / TAMANIO_PAGINA)),
      resumen: Object.fromEntries(conteos) as PanelEnvioConstanciasDTO['resumen'],
      cola: {
        pausada: control?.pausada ?? true, intervaloSegundos: control?.intervalo_segundos ?? 30, limiteDiario: control?.limite_diario ?? 400,
        siguienteEnvio: control?.siguiente_envio?.toISOString() ?? null, bloqueadaHasta: control?.bloqueada_hasta?.toISOString() ?? null,
        motivoBloqueo: control?.motivo_bloqueo ?? null, ultimoLatido: control?.ultimo_latido?.toISOString() ?? null,
        intentosUltimas24h: usados, workerHabilitado: process.env.CONSTANCIAS_WORKER_ENABLED === 'true',
      },
    };
  }

  async historial(folio: string) {
    const intentos = await this.db.intentos_constancias_general.findMany({
      where: { envio: { folio_registro: folio } }, orderBy: { numero: 'desc' },
    });
    return intentos.map(intento => ({
      numero: intento.numero, estado: intento.estado, destinatario: intento.destinatario,
      fechaInicio: intento.fecha_inicio.toISOString(), inicioSmtp: intento.inicio_smtp?.toISOString() ?? null,
      fechaFin: intento.fecha_fin?.toISOString() ?? null, mensajeId: intento.mensaje_id,
      respuestaSmtp: intento.respuesta_smtp, error: intento.error,
    }));
  }

  async bloquearControl(): Promise<void> {
    await this.db.cola_constancias_general.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    await this.db.$queryRaw`SELECT id FROM cola_constancias_general WHERE id = 1 FOR UPDATE`;
  }

  async encolar(filtros: FiltrosEnvioConstanciaDTO, folios: string[] | null, administrador: string): Promise<number> {
    const usuarios = await this.db.usuarios.findMany({
      where: { AND: [this.filtros(filtros), { envio_constancia_general: { is: null } }, ...(folios ? [{ folio_registro: { in: folios } }] : [])] },
      select: { folio_registro: true, correo: true },
    });
    if (!usuarios.length) return 0;
    const resultado = await this.db.envios_constancias_general.createMany({
      data: usuarios.map(usuario => ({ folio_registro: usuario.folio_registro, destinatario: usuario.correo, solicitado_por: administrador })),
      skipDuplicates: true,
    });
    return resultado.count;
  }

  async reintentar(folios: string[], administrador: string, confirmarInciertos: boolean): Promise<number> {
    const usuarios = await this.db.envios_constancias_general.findMany({
      where: { folio_registro: { in: folios }, estado: { in: confirmarInciertos ? ['FALLIDO', 'INCIERTO'] : ['FALLIDO'] } },
      select: { id_envio: true, usuarios: { select: { correo: true } } },
    });
    for (const envio of usuarios) {
      await this.db.envios_constancias_general.update({ where: { id_envio: envio.id_envio }, data: {
        estado: 'PENDIENTE', destinatario: envio.usuarios.correo, solicitado_por: administrador, fecha_cola: await this.ahora(),
        fecha_inicio: null, fecha_fin: null, ultimo_error: null, mensaje_id: null, bloqueo_token: null,
      } });
    }
    return usuarios.length;
  }

  async configurar(configuracion: { pausada: boolean; intervaloSegundos: number; limiteDiario: number }): Promise<void> {
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: {
      pausada: configuracion.pausada, intervalo_segundos: configuracion.intervaloSegundos, limite_diario: configuracion.limiteDiario,
    } });
  }

  async reclamar(token: string): Promise<TrabajoConstanciaDTO | null> {
    const control = await this.db.cola_constancias_general.findUniqueOrThrow({ where: { id: 1 } });
    const ahora = await this.ahora();
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: { ultimo_latido: ahora } });
    if (control.bloqueo_hasta && control.bloqueo_hasta > ahora) return null;

    const interrumpidos = await this.db.envios_constancias_general.findMany({
      where: { estado: 'PROCESANDO' }, include: { historial: { orderBy: { numero: 'desc' }, take: 1 } },
    });
    for (const envio of interrumpidos) {
      const intento = envio.historial[0];
      const { estado, error } = resultadoConstanciaInterrumpida(intento?.inicio_smtp ?? null);
      await this.db.envios_constancias_general.update({ where: { id_envio: envio.id_envio }, data: { estado, ultimo_error: error, fecha_fin: ahora, bloqueo_token: null } });
      if (intento) await this.db.intentos_constancias_general.update({ where: { id_intento: intento.id_intento }, data: { estado, error, fecha_fin: ahora } });
    }
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: { bloqueo_token: null, bloqueo_hasta: null } });
    const recientes = await this.db.intentos_constancias_general.findMany({
      where: { inicio_smtp: { gte: new Date(ahora.getTime() - 86_400_000) } },
      orderBy: { inicio_smtp: 'desc' }, take: control.limite_diario, select: { inicio_smtp: true },
    });
    const espera = evaluarEsperaConstancias({
      ahora, pausada: control.pausada, bloqueadaHasta: control.bloqueada_hasta, siguienteEnvio: control.siguiente_envio,
      limiteDiario: control.limite_diario, iniciosSmtpRecientes: recientes.flatMap(intento => intento.inicio_smtp ? [intento.inicio_smtp] : []),
    });
    if (espera.cuotaHasta) {
      await this.db.cola_constancias_general.update({ where: { id: 1 }, data: {
        bloqueada_hasta: espera.cuotaHasta,
        motivo_bloqueo: 'Se alcanzó el límite configurado de intentos en las últimas 24 horas.',
      } });
      return null;
    }
    if (!espera.disponible) return null;
    const envio = await this.db.envios_constancias_general.findFirst({
      where: { estado: 'PENDIENTE' }, orderBy: [{ fecha_cola: 'asc' }, { id_envio: 'asc' }],
      include: { usuarios: { select: { nombre: true, apellido: true, correo: true } } },
    });
    if (!envio) return null;
    const numero = envio.intentos + 1;
    await this.db.envios_constancias_general.update({ where: { id_envio: envio.id_envio }, data: {
      estado: 'PROCESANDO', intentos: numero, destinatario: envio.usuarios.correo, fecha_inicio: ahora,
      fecha_fin: null, ultimo_error: null, mensaje_id: null, bloqueo_token: token,
    } });
    await this.db.intentos_constancias_general.create({ data: {
      id_envio: envio.id_envio, numero, destinatario: envio.usuarios.correo, fecha_inicio: ahora,
    } });
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: {
      bloqueo_token: token, bloqueo_hasta: new Date(ahora.getTime() + ARRENDAMIENTO_MS), motivo_bloqueo: null, bloqueada_hasta: null,
    } });
    return {
      id: envio.id_envio, folioRegistro: envio.folio_registro, destinatario: envio.usuarios.correo,
      nombre: `${envio.usuarios.nombre} ${envio.usuarios.apellido}`, numeroIntento: numero, token,
    };
  }

  async renovar(token: string): Promise<boolean> {
    const ahora = await this.ahora();
    const resultado = await this.db.cola_constancias_general.updateMany({
      where: { id: 1, bloqueo_token: token, bloqueo_hasta: { gt: ahora } },
      data: { bloqueo_hasta: new Date(ahora.getTime() + ARRENDAMIENTO_MS), ultimo_latido: ahora },
    });
    return resultado.count === 1;
  }

  async iniciarSmtp(trabajo: TrabajoConstanciaDTO, rutaPdf: string): Promise<boolean> {
    const ahora = await this.ahora();
    const control = await this.db.cola_constancias_general.findUniqueOrThrow({ where: { id: 1 } });
    if (control.bloqueo_token !== trabajo.token || !control.bloqueo_hasta || control.bloqueo_hasta <= ahora) return false;
    const actualizado = await this.db.envios_constancias_general.updateMany({
      where: { id_envio: trabajo.id, estado: 'PROCESANDO', bloqueo_token: trabajo.token }, data: { ruta_pdf: rutaPdf },
    });
    if (!actualizado.count) return false;
    await this.db.intentos_constancias_general.update({
      where: { id_envio_numero: { id_envio: trabajo.id, numero: trabajo.numeroIntento } }, data: { inicio_smtp: ahora },
    });
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: { bloqueo_hasta: new Date(ahora.getTime() + ARRENDAMIENTO_MS) } });
    return true;
  }

  async finalizar(trabajo: TrabajoConstanciaDTO, resultado: ResultadoEnvioConstanciaDTO): Promise<void> {
    const ahora = await this.ahora();
    const control = await this.db.cola_constancias_general.findUniqueOrThrow({ where: { id: 1 } });
    if (control.bloqueo_token !== trabajo.token) return;
    const actualizado = await this.db.envios_constancias_general.updateMany({
      where: { id_envio: trabajo.id, estado: 'PROCESANDO', bloqueo_token: trabajo.token }, data: {
        estado: resultado.estado, fecha_fin: ahora, mensaje_id: resultado.mensajeId?.slice(0, 255) ?? null,
        ultimo_error: resultado.error?.slice(0, 500) ?? null, bloqueo_token: null,
      },
    });
    if (!actualizado.count) return;
    await this.db.intentos_constancias_general.update({
      where: { id_envio_numero: { id_envio: trabajo.id, numero: trabajo.numeroIntento } }, data: {
        estado: resultado.estado, fecha_fin: ahora, mensaje_id: resultado.mensajeId?.slice(0, 255) ?? null,
        respuesta_smtp: resultado.respuestaSmtp?.slice(0, 500) ?? null, error: resultado.error?.slice(0, 500) ?? null,
      },
    });
    await this.db.cola_constancias_general.update({ where: { id: 1 }, data: {
      bloqueo_token: null, bloqueo_hasta: null, siguiente_envio: new Date(ahora.getTime() + control.intervalo_segundos * 1000),
      ...(resultado.bloquearSegundos ? {
        bloqueada_hasta: new Date(ahora.getTime() + resultado.bloquearSegundos * 1000), motivo_bloqueo: resultado.error,
      } : {}),
    } });
  }
}
