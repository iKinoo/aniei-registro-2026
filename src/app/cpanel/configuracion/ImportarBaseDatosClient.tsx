'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { signOut } from 'next-auth/react';

interface ResultadoImportacion {
  nombreArchivo: string;
  comprimido: boolean;
  tamanoComprimido: number;
  tamanoDescomprimido: number;
  tablasRestauradas: number;
  duracionMs: number;
  advertencias: string[];
}

interface RespuestaImportacion {
  success?: boolean;
  data?: ResultadoImportacion;
  error?: string;
  mantenimiento?: boolean;
}

type Estado = 'inactivo' | 'subiendo' | 'importando' | 'completado';

const CONFIRMACION = 'IMPORTAR';

function formatearBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatearDuracion(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const segundos = Math.round(ms / 1000);
  if (segundos < 60) return `${segundos} s`;
  return `${Math.floor(segundos / 60)} min ${segundos % 60} s`;
}

function mensajeDeEstado(status: number): string {
  if (status === 401) return 'La sesión expiró. Inicia sesión nuevamente.';
  if (status === 403) return 'Solo un administrador puede importar la base de datos.';
  if (status === 409) return 'Ya hay una operación de base de datos en curso.';
  if (status === 413) return 'El archivo supera el tamaño máximo permitido.';
  if (status === 415) return 'El formato de envío del archivo no es válido.';
  if (status === 503) return 'La importación no está disponible en el servidor.';
  if (status === 504) return 'La importación superó el tiempo máximo permitido.';
  return 'No se pudo importar el respaldo. Inténtalo de nuevo.';
}

export default function ImportarBaseDatosClient({ mantenimientoInicial = false }: { mantenimientoInicial?: boolean }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [confirmacion, setConfirmacion] = useState('');
  const [estado, setEstado] = useState<Estado>('inactivo');
  const [progreso, setProgreso] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exitoMsg, setExitoMsg] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null);
  const [advertencias, setAdvertencias] = useState<string[]>([]);
  const [mantenimiento, setMantenimiento] = useState(mantenimientoInicial);
  const entradaArchivoRef = useRef<HTMLInputElement | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const estadoRef = useRef<Estado>('inactivo');
  const montadoRef = useRef(true);

  useEffect(() => {
    estadoRef.current = estado;
  }, [estado]);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (estadoRef.current === 'subiendo') xhrRef.current?.abort();
    };
  }, []);

  const ocupado = estado === 'subiendo' || estado === 'importando';
  const confirmado = confirmacion.trim().toUpperCase() === CONFIRMACION;
  const archivoValido = archivo !== null
    && (archivo.name.toLowerCase().endsWith('.sql') || archivo.name.toLowerCase().endsWith('.gz'));
  const puedeImportar = archivoValido && confirmado && !ocupado && estado !== 'completado';

  function manejarSeleccion(evento: ChangeEvent<HTMLInputElement>) {
    const seleccionado = evento.target.files?.[0] ?? null;
    setArchivo(seleccionado);
    setConfirmacion('');
    setErrorMsg(null);
    setExitoMsg(null);
    setResultado(null);
    setAdvertencias([]);
    if (seleccionado) {
      const nombre = seleccionado.name.toLowerCase();
      if (!nombre.endsWith('.sql') && !nombre.endsWith('.gz')) {
        setErrorMsg('Selecciona un archivo .sql o .sql.gz.');
      }
    }
  }

  function manejarImportacion() {
    if (!archivo || !puedeImportar) return;

    setErrorMsg(null);
    setExitoMsg(null);
    setResultado(null);
    setAdvertencias([]);
    setProgreso(0);
    setEstado('subiendo');

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open('POST', '/api/admin/base-datos/importar');
    xhr.setRequestHeader('X-Nombre-Archivo', encodeURIComponent(archivo.name));
    const tipo = archivo.type || (archivo.name.toLowerCase().endsWith('.gz') ? 'application/gzip' : 'application/sql');
    xhr.setRequestHeader('Content-Type', tipo);

    xhr.upload.onprogress = (evento) => {
      if (!evento.lengthComputable || evento.total <= 0) return;
      setProgreso(Math.round((evento.loaded / evento.total) * 100));
    };
    xhr.upload.onload = () => {
      if (!montadoRef.current || xhr.readyState === 4) return;
      setProgreso(100);
      setEstado('importando');
    };

    xhr.onload = () => {
      if (!montadoRef.current) return;
      let cuerpo: RespuestaImportacion | null = null;
      try {
        cuerpo = JSON.parse(xhr.responseText) as RespuestaImportacion;
      } catch {
        /* la respuesta no trajo JSON */
      }

      if (xhr.status >= 200 && xhr.status < 300 && cuerpo?.success === true && cuerpo.data) {
        setResultado(cuerpo.data);
        setAdvertencias(cuerpo.data.advertencias ?? []);
        setMantenimiento(Boolean(cuerpo.mantenimiento));
        setExitoMsg('Importación completada');
        setEstado('completado');
        setConfirmacion('');
        setArchivo(null);
        if (entradaArchivoRef.current) entradaArchivoRef.current.value = '';
        return;
      }

      setErrorMsg(cuerpo?.error || mensajeDeEstado(xhr.status));
      setMantenimiento(Boolean(cuerpo?.mantenimiento));
      setEstado('inactivo');
    };

    xhr.onerror = () => {
      if (!montadoRef.current) return;
      setErrorMsg('No se pudo enviar el archivo. Revisa tu conexión e inténtalo de nuevo.');
      setEstado('inactivo');
    };

    xhr.onabort = () => {
      if (!montadoRef.current) return;
      setErrorMsg('La subida del archivo fue cancelada.');
      setEstado('inactivo');
      setProgreso(0);
    };

    xhr.send(archivo);
  }

  function cancelarSubida() {
    if (estado === 'subiendo') xhrRef.current?.abort();
  }

  async function cerrarSesion() {
    try {
      await signOut({ redirect: false });
    } finally {
      window.location.assign('/login');
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-200 bg-slate-50/50">
        <h2 className="text-base font-semibold text-slate-900">Importar base de datos</h2>
        <p className="mt-1 text-sm text-slate-500">
          Reemplaza toda la base de datos actual con un respaldo SQL de esta aplicación.
        </p>
      </div>

      <div className="p-6 space-y-4">
        {mantenimiento && (
          <div role="alert" className="rounded-lg bg-amber-50 border border-amber-300 px-4 py-3 text-sm text-amber-900">
            <p className="font-semibold">La aplicación está en mantenimiento.</p>
            <p className="mt-1">
              La última importación no terminó correctamente y la base de datos puede estar incompleta. Reintenta con un
              respaldo válido o restaura el archivo que descargaste antes de importar.
            </p>
          </div>
        )}

        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          <p className="font-semibold">Esta acción no se puede deshacer.</p>
          <p className="mt-1">
            Se eliminarán usuarios, contraseñas, registros, precios, actividades, folios y todos los datos actuales. Descarga
            un respaldo antes de continuar. Los archivos de comprobantes y constancias no se incluyen en el respaldo.
          </p>
        </div>

        {exitoMsg && (
          <div role="status" className="rounded-lg bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-sm text-emerald-700">
            {exitoMsg}
          </div>
        )}

        {resultado && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-4 py-3 text-sm text-slate-700 space-y-1">
            <p><span className="font-semibold">Archivo:</span> {resultado.nombreArchivo}</p>
            <p><span className="font-semibold">Formato:</span> {resultado.comprimido ? 'gzip' : 'SQL sin comprimir'}</p>
            <p><span className="font-semibold">Tamaño recibido:</span> {formatearBytes(resultado.tamanoComprimido)}</p>
            <p><span className="font-semibold">Contenido procesado:</span> {formatearBytes(resultado.tamanoDescomprimido)}</p>
            <p><span className="font-semibold">Tablas restauradas:</span> {resultado.tablasRestauradas}</p>
            <p><span className="font-semibold">Duración:</span> {formatearDuracion(resultado.duracionMs)}</p>
          </div>
        )}

        {advertencias.length > 0 && (
          <div role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-sm text-amber-800 space-y-1">
            {advertencias.map((advertencia) => (
              <p key={advertencia}>{advertencia}</p>
            ))}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-2.5 text-sm text-red-700">
            {errorMsg}
          </div>
        )}

        {estado === 'completado' ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">
              Los usuarios y contraseñas ahora son los del respaldo importado. Cierra la sesión y vuelve a entrar con un
              acceso ADMIN de ese respaldo.
            </p>
            <button
              type="button"
              onClick={cerrarSesion}
              className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-lg shadow-sm transition-all active:scale-95"
            >
              Cerrar sesión e iniciar de nuevo
            </button>
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="archivo-respaldo" className="block text-sm font-medium text-slate-700 mb-1.5">
                Archivo de respaldo
              </label>
              <input
                ref={entradaArchivoRef}
                id="archivo-respaldo"
                type="file"
                accept=".sql,.gz,application/sql,application/gzip,text/plain"
                onChange={manejarSeleccion}
                disabled={ocupado}
                className="block w-full text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100 disabled:opacity-50"
              />
              {archivo && (
                <p className="mt-2 text-xs text-slate-500">
                  {archivo.name} · {formatearBytes(archivo.size)}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="confirmacion-importacion" className="block text-sm font-medium text-slate-700 mb-1.5">
                Escribe <span className="font-mono font-semibold">{CONFIRMACION}</span> para confirmar
              </label>
              <input
                id="confirmacion-importacion"
                type="text"
                value={confirmacion}
                onChange={(evento) => setConfirmacion(evento.target.value)}
                disabled={ocupado}
                autoComplete="off"
                spellCheck={false}
                className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-50"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={manejarImportacion}
                disabled={!puedeImportar}
                aria-busy={ocupado}
                className="px-6 py-2.5 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-lg shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {estado === 'subiendo' && `Subiendo… ${progreso}%`}
                {estado === 'importando' && 'Importando…'}
                {estado === 'inactivo' && 'Importar base de datos'}
              </button>

              {estado === 'subiendo' && (
                <button
                  type="button"
                  onClick={cancelarSubida}
                  className="px-4 py-2.5 bg-white border border-slate-300 text-slate-700 text-sm font-semibold rounded-lg hover:bg-slate-50"
                >
                  Cancelar subida
                </button>
              )}

              {estado === 'importando' && (
                <span className="text-xs text-slate-500">
                  La importación continúa en el servidor. No inicies otra ni cierres el servicio; puede tardar varios minutos.
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
