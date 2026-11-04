export const ESTADOS_ENVIO_CONSTANCIA = ['SIN_ENCOLAR', 'PENDIENTE', 'PROCESANDO', 'ENVIADO', 'FALLIDO', 'INCIERTO'] as const;
export type EstadoEnvioConstancia = Exclude<typeof ESTADOS_ENVIO_CONSTANCIA[number], 'SIN_ENCOLAR'>;

export interface FiltrosEnvioConstanciaDTO {
  estado: typeof ESTADOS_ENVIO_CONSTANCIA[number] | 'TODOS';
  busqueda: string;
  verificacion: 'TODOS' | 'VERIFICADOS' | 'NO_VERIFICADOS';
  pagina: number;
}

export interface ConfiguracionColaConstanciasDTO {
  pausada: boolean;
  intervaloSegundos: number;
  limiteDiario: number;
  siguienteEnvio: string | null;
  bloqueadaHasta: string | null;
  motivoBloqueo: string | null;
  ultimoLatido: string | null;
  intentosUltimas24h: number;
  workerHabilitado: boolean;
}

export interface EnvioConstanciaGeneralDTO {
  folioRegistro: string;
  nombre: string;
  correo: string;
  verificado: boolean;
  estado: typeof ESTADOS_ENVIO_CONSTANCIA[number];
  destinatario: string | null;
  intentos: number;
  fechaFin: string | null;
  ultimoError: string | null;
  mensajeId: string | null;
  rutaPdf: string | null;
}

export interface PanelEnvioConstanciasDTO {
  usuarios: EnvioConstanciaGeneralDTO[];
  total: number;
  paginas: number;
  resumen: Record<typeof ESTADOS_ENVIO_CONSTANCIA[number], number>;
  cola: ConfiguracionColaConstanciasDTO;
}

export interface IntentoConstanciaDTO {
  numero: number;
  estado: EstadoEnvioConstancia;
  destinatario: string;
  fechaInicio: string;
  inicioSmtp: string | null;
  fechaFin: string | null;
  mensajeId: string | null;
  respuestaSmtp: string | null;
  error: string | null;
}

export interface TrabajoConstanciaDTO {
  id: number;
  folioRegistro: string;
  destinatario: string;
  nombre: string;
  numeroIntento: number;
  token: string;
}

export interface ResultadoEnvioConstanciaDTO {
  estado: 'ENVIADO' | 'FALLIDO' | 'INCIERTO';
  mensajeId?: string;
  respuestaSmtp?: string;
  error?: string;
  bloquearSegundos?: number;
}
