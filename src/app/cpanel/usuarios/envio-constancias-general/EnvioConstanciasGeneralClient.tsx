'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ESTADOS_ENVIO_CONSTANCIA } from '@/application/dtos/EnvioConstanciaGeneralDTO';
import type { FiltrosEnvioConstanciaDTO, IntentoConstanciaDTO, PanelEnvioConstanciasDTO } from '@/application/dtos/EnvioConstanciaGeneralDTO';
import { obtenerUrlArchivoAction } from '@/app/cpanel/actions';
import { configurarColaConstanciasAction, consultarEnviosConstanciasAction, encolarConstanciasAction, historialConstanciaGeneralAction, reintentarConstanciasAction } from './actions';

const etiquetas = {
  SIN_ENCOLAR: 'Sin encolar', PENDIENTE: 'En cola', PROCESANDO: 'Procesando', ENVIADO: 'Enviado', FALLIDO: 'Fallido', INCIERTO: 'Sin confirmar',
};
const colores = {
  SIN_ENCOLAR: 'bg-slate-100 text-slate-700', PENDIENTE: 'bg-blue-100 text-blue-800', PROCESANDO: 'bg-violet-100 text-violet-800',
  ENVIADO: 'bg-emerald-100 text-emerald-800', FALLIDO: 'bg-red-100 text-red-800', INCIERTO: 'bg-amber-100 text-amber-900',
};
const boton = 'rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed';
const campo = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const fecha = (valor: string | null) => valor ? new Date(valor).toLocaleString('es-MX') : '—';

export function EnvioConstanciasGeneralClient() {
  const [datos, setDatos] = useState<PanelEnvioConstanciasDTO | null>(null);
  const [filtros, setFiltros] = useState<FiltrosEnvioConstanciaDTO>({ estado: 'TODOS', busqueda: '', verificacion: 'VERIFICADOS', pagina: 1 });
  const [busqueda, setBusqueda] = useState('');
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');
  const [errorConsulta, setErrorConsulta] = useState('');
  const [consultaAplicada, setConsultaAplicada] = useState('');
  const [revision, setRevision] = useState(0);
  const [ahora, setAhora] = useState(0);
  const [configuracion, setConfiguracion] = useState<{ intervaloSegundos: number; limiteDiario: number } | null>(null);
  const [historial, setHistorial] = useState<{ folio: string; intentos: IntentoConstanciaDTO[] } | null>(null);

  useEffect(() => {
    let activo = true;
    let temporizador: ReturnType<typeof setTimeout>;
    const consultar = async () => {
      try {
        const resultado = await consultarEnviosConstanciasAction(filtros);
        if (!activo) return;
        if (resultado.success) {
          setDatos(resultado.data);
          setAhora(Date.now());
          setConsultaAplicada(JSON.stringify(filtros));
          setErrorConsulta('');
        } else setErrorConsulta(resultado.error);
      } catch {
        if (activo) setErrorConsulta('Se perdió la conexión con el panel. Se volverá a consultar automáticamente.');
      } finally {
        if (activo) temporizador = setTimeout(() => { void consultar(); }, 5000);
      }
    };
    void consultar();
    return () => { activo = false; clearTimeout(temporizador); };
  }, [filtros, revision]);

  const cambiarFiltros = (cambios: Partial<FiltrosEnvioConstanciaDTO>) => {
    setSeleccion([]);
    setFiltros(actual => ({ ...actual, ...cambios }));
  };

  const ejecutar = async (accion: () => Promise<void>) => {
    setOcupado(true);
    setMensaje('');
    setError('');
    try {
      await accion();
      setSeleccion([]);
      setRevision(actual => actual + 1);
    } catch {
      setError('No se pudo completar la operación. Revise la conexión y vuelva a consultar el estado.');
    } finally {
      setOcupado(false);
    }
  };

  const encolar = (todos: boolean) => {
    if (!confirm(todos
      ? `¿Agregar a la cola los ${datos?.resumen.SIN_ENCOLAR ?? 0} usuarios sin encolar que coinciden con la búsqueda y verificación?`
      : `¿Agregar a la cola los usuarios seleccionados sin envío previo?`)) return;
    void ejecutar(async () => {
      const resultado = await encolarConstanciasAction({ ...filtros, estado: 'SIN_ENCOLAR' }, todos ? null : seleccion);
      if (resultado.success) setMensaje(`${resultado.cantidad} constancias agregadas a la cola. Los envíos previos se conservaron.`);
      else setError(resultado.error);
    });
  };

  const reintentar = () => {
    const inciertos = datos?.usuarios.some(usuario => seleccion.includes(usuario.folioRegistro) && usuario.estado === 'INCIERTO') ?? false;
    if (!confirm(inciertos
      ? 'Hay envíos sin confirmar. Podrían haberse entregado y el reintento podría duplicarlos. ¿Desea reencolar los fallidos y sin confirmar seleccionados?'
      : '¿Reencolar los envíos fallidos seleccionados? Se usará el correo actual del usuario.')) return;
    void ejecutar(async () => {
      const resultado = await reintentarConstanciasAction(seleccion, inciertos);
      if (resultado.success) setMensaje(`${resultado.cantidad} envíos reencolados para reintento manual.`);
      else setError(resultado.error);
    });
  };

  const configurar = (pausada: boolean) => {
    if (!datos) return;
    if (!pausada && !confirm('¿Iniciar o continuar la cola? Si el procesador está habilitado, se generarán las constancias y se enviarán correos reales de forma secuencial.')) return;
    void ejecutar(async () => {
      const resultado = await configurarColaConstanciasAction({
        pausada,
        intervaloSegundos: configuracion?.intervaloSegundos ?? datos.cola.intervaloSegundos,
        limiteDiario: configuracion?.limiteDiario ?? datos.cola.limiteDiario,
      });
      if (resultado.success) {
        setConfiguracion(null);
        setMensaje(pausada ? 'Cola pausada. El envío que ya esté procesándose terminará.' : 'Cola activada. El procesamiento requiere que el procesador esté habilitado en el servidor.');
      } else setError(resultado.error);
    });
  };

  const verHistorial = (folio: string) => {
    void ejecutar(async () => {
      const resultado = await historialConstanciaGeneralAction(folio);
      if (resultado.success) setHistorial({ folio, intentos: resultado.data });
      else setError(resultado.error);
    });
  };

  const abrirPdf = (ruta: string) => {
    const ventana = window.open('', '_blank');
    if (ventana) ventana.opener = null;
    void ejecutar(async () => {
      const resultado = await obtenerUrlArchivoAction(ruta);
      if (resultado.success && ventana) ventana.location.href = resultado.url;
      else {
        ventana?.close();
        setError(resultado.success ? 'Permita abrir ventanas para consultar el PDF.' : resultado.error);
      }
    });
  };

  const seleccionados = datos?.usuarios.filter(usuario => seleccion.includes(usuario.folioRegistro)) ?? [];
  const consultaPendiente = consultaAplicada !== JSON.stringify(filtros);
  const puedeEncolar = seleccionados.some(usuario => usuario.estado === 'SIN_ENCOLAR');
  const puedeReintentar = seleccionados.some(usuario => usuario.estado === 'FALLIDO' || usuario.estado === 'INCIERTO');
  const cola = datos?.cola;
  const latidoVencido = cola?.workerHabilitado && (!cola.ultimoLatido || ahora - new Date(cola.ultimoLatido).getTime() > 90_000);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-8">
      <div>
        <Link href="/cpanel/usuarios" className="text-sm text-blue-200 hover:underline">← Usuarios</Link>
        <h1 className="mt-2 text-3xl font-bold text-white">Envío de constancias generales</h1>
        <p className="mt-2 text-slate-300">Genera el PDF oficial y envía una constancia por usuario, con cola persistente e historial de intentos.</p>
      </div>

      <div role="status" aria-live="polite">{mensaje && <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">{mensaje}</p>}</div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">{error}</p>}
      {errorConsulta && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-900">{errorConsulta}</p>}
      {!datos && !errorConsulta && <p className="text-white">Cargando cola…</p>}

      {datos && cola && <>
        <section aria-label="Control de la cola" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Cola {cola.pausada ? 'pausada' : 'activa'}</h2>
              <p className="text-sm text-slate-600">{cola.intentosUltimas24h} de {cola.limiteDiario} intentos en las últimas 24 horas · Un correo a la vez</p>
            </div>
            <div className="flex gap-2">
              <button disabled={ocupado || !cola.pausada || !cola.workerHabilitado} onClick={() => configurar(false)} className={`${boton} bg-emerald-700 text-white`}>Iniciar / continuar</button>
              <button disabled={ocupado || cola.pausada} onClick={() => configurar(true)} className={`${boton} bg-amber-100 text-amber-900`}>Pausar cola</button>
            </div>
          </div>
          {!cola.workerHabilitado && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">El procesador está deshabilitado en el servidor. Puede preparar la cola; no se enviarán correos hasta que se habilite y se inicie la cola.</p>}
          {latidoVencido && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">El procesador no ha reportado actividad reciente. Revise el servicio del servidor antes de continuar.</p>}
          {cola.bloqueadaHasta && new Date(cola.bloqueadaHasta).getTime() > ahora && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{cola.motivoBloqueo} Próxima evaluación: {fecha(cola.bloqueadaHasta)}.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm text-slate-700">Intervalo entre correos (segundos)
              <input type="number" min={10} max={3600} className={`${campo} w-36`} value={configuracion?.intervaloSegundos ?? cola.intervaloSegundos} onChange={evento => setConfiguracion({ intervaloSegundos: Number(evento.target.value), limiteDiario: configuracion?.limiteDiario ?? cola.limiteDiario })} />
            </label>
            <label className="grid gap-1 text-sm text-slate-700">Límite de intentos por 24 horas
              <input type="number" min={1} max={1900} className={`${campo} w-36`} value={configuracion?.limiteDiario ?? cola.limiteDiario} onChange={evento => setConfiguracion({ limiteDiario: Number(evento.target.value), intervaloSegundos: configuracion?.intervaloSegundos ?? cola.intervaloSegundos })} />
            </label>
            <button disabled={ocupado || !configuracion} onClick={() => configurar(cola.pausada)} className={`${boton} bg-slate-100 text-slate-800`}>Guardar configuración</button>
          </div>
          <p className="text-xs text-slate-600">Predeterminado: 400 intentos por 24 horas y 30 segundos entre correos. Los demás envíos de esta cuenta también consumen el cupo de Gmail; reserve margen. La cola continúa en el servidor al cerrar esta página.</p>
          <p className="text-xs text-slate-500">Última actividad: {fecha(cola.ultimoLatido)} · Siguiente envío a partir de: {fecha(cola.siguienteEnvio)}</p>
        </section>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-6" aria-label="Resumen por estado">
          {ESTADOS_ENVIO_CONSTANCIA.map(estado => <button key={estado} onClick={() => cambiarFiltros({ estado, pagina: 1 })} className={`rounded-xl border-2 bg-white p-3 text-left ${filtros.estado === estado ? 'border-blue-500' : 'border-transparent'}`}>
            <span className="block text-xs text-slate-600">{etiquetas[estado]}</span><span className="text-2xl font-bold text-slate-900">{datos.resumen[estado]}</span>
          </button>)}
        </div>

        <section className="overflow-hidden rounded-xl bg-white">
          <form onSubmit={evento => { evento.preventDefault(); cambiarFiltros({ busqueda, pagina: 1 }); }} className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
            <label className="grid flex-1 gap-1 text-sm text-slate-700">Buscar por folio, nombre o correo
              <input className={campo} value={busqueda} maxLength={150} onChange={evento => setBusqueda(evento.target.value)} placeholder="ANI26-0384" />
            </label>
            <label className="grid gap-1 text-sm text-slate-700">Estado
              <select className={campo} value={filtros.estado} onChange={evento => cambiarFiltros({ estado: evento.target.value as FiltrosEnvioConstanciaDTO['estado'], pagina: 1 })}>
                <option value="TODOS">Todos los estados</option>{ESTADOS_ENVIO_CONSTANCIA.map(estado => <option key={estado} value={estado}>{etiquetas[estado]}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm text-slate-700">Verificación
              <select className={campo} value={filtros.verificacion} onChange={evento => cambiarFiltros({ verificacion: evento.target.value as FiltrosEnvioConstanciaDTO['verificacion'], pagina: 1 })}>
                <option value="VERIFICADOS">Solo verificados</option><option value="NO_VERIFICADOS">No verificados</option><option value="TODOS">Todos los usuarios</option>
              </select>
            </label>
            <button className={`${boton} bg-blue-700 text-white`}>Buscar</button>
          </form>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-4">
            <button disabled={ocupado || consultaPendiente || !!errorConsulta || !puedeEncolar} onClick={() => encolar(false)} className={`${boton} bg-blue-700 text-white`}>Encolar seleccionados</button>
            <button disabled={ocupado || consultaPendiente || !!errorConsulta || datos.resumen.SIN_ENCOLAR === 0 || (filtros.estado !== 'TODOS' && filtros.estado !== 'SIN_ENCOLAR')} onClick={() => encolar(true)} className={`${boton} bg-blue-50 text-blue-800`}>Encolar todos los filtrados ({datos.resumen.SIN_ENCOLAR})</button>
            <button disabled={ocupado || consultaPendiente || !!errorConsulta || !puedeReintentar} onClick={reintentar} className={`${boton} bg-amber-100 text-amber-900`}>Reintentar seleccionados</button>
            <span className="text-xs text-slate-500">{consultaPendiente ? 'Actualizando filtros…' : `${seleccion.length} seleccionados · Solo se reintentan fallidos y sin confirmar.`}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50 text-xs uppercase text-slate-600"><tr>
                <th className="p-4"><input type="checkbox" disabled={consultaPendiente || ocupado} aria-label="Seleccionar toda la página" checked={datos.usuarios.length > 0 && datos.usuarios.every(usuario => seleccion.includes(usuario.folioRegistro))} onChange={evento => setSeleccion(evento.target.checked ? datos.usuarios.map(usuario => usuario.folioRegistro) : [])} /></th>
                <th className="p-4">Usuario / destinatario</th><th className="p-4">Estado</th><th className="p-4">Intentos</th><th className="p-4">Resultado</th><th className="p-4">Acciones</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{datos.usuarios.map(usuario => <tr key={usuario.folioRegistro}>
                <td className="p-4"><input type="checkbox" disabled={consultaPendiente || ocupado} aria-label={`Seleccionar ${usuario.folioRegistro}`} checked={seleccion.includes(usuario.folioRegistro)} onChange={evento => setSeleccion(actual => evento.target.checked ? [...actual, usuario.folioRegistro] : actual.filter(folio => folio !== usuario.folioRegistro))} /></td>
                <td className="p-4"><Link href={`/cpanel/usuarios/${usuario.folioRegistro}`} className="font-semibold text-blue-700 hover:underline">{usuario.folioRegistro}</Link><p className="font-medium text-slate-900">{usuario.nombre}</p><p>{usuario.correo}</p>{usuario.destinatario && usuario.destinatario !== usuario.correo && <p className="text-xs text-amber-800">Último intento: {usuario.destinatario}</p>}<p className="text-xs text-slate-500">{usuario.verificado ? 'Verificado' : 'No verificado'}</p></td>
                <td className="p-4"><span className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${colores[usuario.estado]}`}>{etiquetas[usuario.estado]}</span></td>
                <td className="p-4">{usuario.intentos}</td>
                <td className="max-w-xs p-4"><p>{fecha(usuario.fechaFin)}</p>{usuario.ultimoError && <p className="mt-1 text-xs text-red-800">{usuario.ultimoError}</p>}{usuario.estado === 'ENVIADO' && <p className="mt-1 text-xs text-emerald-800">Aceptado por el servidor de correo</p>}</td>
                <td className="p-4"><div className="flex flex-col items-start gap-2">{usuario.intentos > 0 && <button disabled={ocupado} onClick={() => verHistorial(usuario.folioRegistro)} className="text-blue-700 hover:underline disabled:opacity-50">Historial</button>}{usuario.rutaPdf && <button disabled={ocupado} onClick={() => abrirPdf(usuario.rutaPdf!)} className="text-blue-700 hover:underline disabled:opacity-50">Ver PDF</button>}</div></td>
              </tr>)}</tbody>
            </table>
            {datos.usuarios.length === 0 && <p className="p-8 text-center text-slate-500">No hay usuarios con estos filtros.</p>}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 p-4 text-sm text-slate-600">
            <span>{datos.total} usuarios · Página {filtros.pagina} de {datos.paginas}</span><div className="flex gap-2">
              <button disabled={filtros.pagina <= 1} onClick={() => cambiarFiltros({ pagina: filtros.pagina - 1 })} className={`${boton} bg-slate-100`}>Anterior</button><button disabled={filtros.pagina >= datos.paginas} onClick={() => cambiarFiltros({ pagina: filtros.pagina + 1 })} className={`${boton} bg-slate-100`}>Siguiente</button>
            </div>
          </div>
        </section>
        <p className="text-sm text-slate-300">“Enviado” confirma que Gmail aceptó el mensaje y terminó el envío por SMTP. No confirma recepción en bandeja ni lectura. “Sin confirmar” requiere revisión manual para evitar duplicados. Los envíos individuales anteriores no tienen historial en esta cola.</p>
      </>}

      {historial && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setHistorial(null)}>
        <section role="dialog" aria-modal="true" aria-labelledby="historial-titulo" className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6" onClick={evento => evento.stopPropagation()}>
          <div className="flex items-center justify-between gap-3"><h2 id="historial-titulo" className="text-lg font-bold text-slate-900">Historial de {historial.folio}</h2><button onClick={() => setHistorial(null)} className={`${boton} bg-slate-100 text-slate-800`}>Cerrar</button></div>
          {historial.intentos.map(intento => <article key={intento.numero} className="mt-4 space-y-1 rounded-lg border border-slate-200 p-4 text-sm text-slate-700">
            <p className="font-semibold">Intento {intento.numero} · {etiquetas[intento.estado]}</p><p>Destinatario: {intento.destinatario}</p><p>Inicio: {fecha(intento.fechaInicio)} · Fin: {fecha(intento.fechaFin)}</p><p>Inicio SMTP: {fecha(intento.inicioSmtp)}</p>{intento.mensajeId && <p className="break-all">ID del mensaje: {intento.mensajeId}</p>}{intento.respuestaSmtp && <p className="break-all">Respuesta SMTP: {intento.respuestaSmtp}</p>}{intento.error && <p className="text-red-800">{intento.error}</p>}
          </article>)}
        </section>
      </div>}
    </div>
  );
}
