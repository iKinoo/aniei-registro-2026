export function evaluarEsperaConstancias(datos: {
  ahora: Date;
  pausada: boolean;
  bloqueadaHasta: Date | null;
  siguienteEnvio: Date | null;
  limiteDiario: number;
  iniciosSmtpRecientes: Date[];
}): { disponible: boolean; cuotaHasta: Date | null } {
  if (datos.pausada || (datos.bloqueadaHasta && datos.bloqueadaHasta > datos.ahora) ||
      (datos.siguienteEnvio && datos.siguienteEnvio > datos.ahora)) {
    return { disponible: false, cuotaHasta: null };
  }
  const recientes = datos.iniciosSmtpRecientes
    .filter(fecha => fecha.getTime() >= datos.ahora.getTime() - 86_400_000)
    .sort((a, b) => b.getTime() - a.getTime());
  if (recientes.length >= datos.limiteDiario) {
    return { disponible: false, cuotaHasta: new Date(recientes[datos.limiteDiario - 1].getTime() + 86_400_001) };
  }
  return { disponible: true, cuotaHasta: null };
}

export function resultadoConstanciaInterrumpida(inicioSmtp: Date | null): {
  estado: 'INCIERTO' | 'FALLIDO';
  error: string;
} {
  return inicioSmtp ? {
    estado: 'INCIERTO',
    error: 'El proceso se interrumpió durante el envío. El correo podría haberse enviado; revise antes de reintentar.',
  } : {
    estado: 'FALLIDO',
    error: 'El proceso se interrumpió antes de enviar el correo. Puede reintentarlo manualmente.',
  };
}
