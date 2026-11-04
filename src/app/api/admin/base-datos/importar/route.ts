import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireAdminSesion } from '@/shared/auth/requireAdmin';
import { estaEnMantenimiento } from '@/shared/maintenance/estadoMantenimiento';
import { getImportacionBaseDatosService, reportarErrorEnAccion } from '@/infrastructure/config/container';
import { ImportarBaseDatos } from '@/application/use-cases/ImportarBaseDatos';
import { ImportacionBaseDatosError, type MotivoImportacionBaseDatos } from '@/core/errors/ImportacionBaseDatosError';
import type { CancelacionImportacion } from '@/application/ports/IImportacionBaseDatosService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ESTADO_POR_MOTIVO: Record<MotivoImportacionBaseDatos, number> = {
  CONCURRENCIA: 409,
  SIN_CONFIGURAR: 503,
  BINARIO_NO_DISPONIBLE: 503,
  FORMATO_INVALIDO: 400,
  TAMANO_EXCEDIDO: 413,
  TIMEOUT: 504,
  CANCELADO: 408,
  IMPORTACION_FALLIDA: 500,
  VERIFICACION_FALLIDA: 500,
};

const MOTIVOS_ESPERADOS: MotivoImportacionBaseDatos[] = [
  'CONCURRENCIA',
  'CANCELADO',
  'FORMATO_INVALIDO',
  'TAMANO_EXCEDIDO',
];

function crearCancelacion(signal: AbortSignal): CancelacionImportacion {
  const callbacks: Array<() => void> = [];
  let cancelada = signal.aborted;
  if (!cancelada) {
    signal.addEventListener('abort', () => {
      if (cancelada) return;
      cancelada = true;
      for (const callback of callbacks) {
        try {
          callback();
        } catch {
          /* la infraestructura registra su propio fallo */
        }
      }
    }, { once: true });
  }
  return {
    estaCancelada: () => cancelada,
    alCancelar: (callback: () => void) => {
      if (cancelada) {
        callback();
      } else {
        callbacks.push(callback);
      }
    },
  };
}

function mismoOrigen(request: NextRequest): boolean {
  const origen = request.headers.get('origin');
  if (!origen) return false;
  const publico = process.env.NEXT_PUBLIC_APP_URL;
  try {
    return origen === new URL(publico ?? request.nextUrl.origin).origin;
  } catch {
    return origen === request.nextUrl.origin;
  }
}

function bloques(cuerpo: ReadableStream<Uint8Array>): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      const lector = cuerpo.getReader();
      try {
        for (;;) {
          const { done, value } = await lector.read();
          if (done) return;
          yield value;
        }
      } finally {
        lector.releaseLock();
      }
    },
  };
}

function nombreArchivoDesde(request: NextRequest): string {
  const valor = request.headers.get('x-nombre-archivo');
  if (!valor) return 'importacion.sql';
  try {
    const nombre = decodeURIComponent(valor).replace(/[\\/\r\n\t]/g, '').trim();
    return nombre.length > 0 ? nombre.slice(0, 180) : 'importacion.sql';
  } catch {
    return 'importacion.sql';
  }
}

function tamanoDeclarado(request: NextRequest): number | null {
  const valor = request.headers.get('content-length');
  if (!valor) return null;
  const tamano = Number.parseInt(valor, 10);
  return Number.isFinite(tamano) && tamano > 0 ? tamano : null;
}

function respuestaAutorizacion(error: unknown): NextResponse {
  const mensaje = error instanceof Error ? error.message : '';
  if (mensaje === 'UNAUTHORIZED') {
    return NextResponse.json(
      { error: 'Inicia sesión como administrador para importar la base de datos.' },
      { status: 401 },
    );
  }
  if (mensaje === 'FORBIDDEN') {
    return NextResponse.json(
      { error: 'Solo un administrador puede importar la base de datos.' },
      { status: 403 },
    );
  }
  reportarErrorEnAccion('Error al verificar la sesión para importar la base de datos', error);
  return NextResponse.json(
    { error: 'No se pudo verificar la sesión. Inténtalo de nuevo.' },
    { status: 500 },
  );
}

function respuestaDesdeError(error: unknown): NextResponse {
  const tipado = error instanceof ImportacionBaseDatosError ? error : null;
  const mantenimiento = estaEnMantenimiento();

  if (tipado) {
    if (!MOTIVOS_ESPERADOS.includes(tipado.motivo)) {
      reportarErrorEnAccion(
        'Error al importar la base de datos',
        new Error(`ImportacionBaseDatosError:${tipado.motivo}`),
      );
    }
    return NextResponse.json(
      { error: tipado.message, mantenimiento },
      { status: ESTADO_POR_MOTIVO[tipado.motivo], headers: { 'Cache-Control': 'no-store' } },
    );
  }

  reportarErrorEnAccion('Error no tipado al importar la base de datos', error);
  return NextResponse.json(
    {
      error: 'No se pudo importar el respaldo de la base de datos. Inténtalo de nuevo.',
      mantenimiento,
    },
    { status: 500, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : '';
    const esSesion = mensaje === 'UNAUTHORIZED' || mensaje === 'FORBIDDEN';
    if (!esSesion && estaEnMantenimiento()) {
      try {
        await requireAdminSesion();
      } catch (errorSesion) {
        return respuestaAutorizacion(errorSesion);
      }
    } else {
      return respuestaAutorizacion(error);
    }
  }

  if (!mismoOrigen(request)) {
    return NextResponse.json({ error: 'El origen de la solicitud no está permitido.' }, { status: 403 });
  }

  const tipoContenido = request.headers.get('content-type') ?? '';
  if (tipoContenido.includes('multipart/form-data')) {
    return NextResponse.json(
      { error: 'El archivo debe enviarse como cuerpo binario, sin formulario multipart.' },
      { status: 415 },
    );
  }

  const cuerpo = request.body;
  if (!cuerpo) {
    return NextResponse.json({ error: 'No se recibió ningún archivo para importar.' }, { status: 400 });
  }

  try {
    const dto = await new ImportarBaseDatos(getImportacionBaseDatosService()).ejecutar(
      {
        nombreArchivo: nombreArchivoDesde(request),
        tamanoBytes: tamanoDeclarado(request),
        contenido: bloques(cuerpo),
      },
      crearCancelacion(request.signal),
    );
    return NextResponse.json(
      { success: true as const, data: dto, mantenimiento: estaEnMantenimiento() },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    const final = error instanceof ImportacionBaseDatosError
      ? error
      : request.signal.aborted
        ? new ImportacionBaseDatosError('CANCELADO')
        : error;
    return respuestaDesdeError(final);
  }
}
