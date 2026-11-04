export class EnvioCorreoError extends Error {
  constructor(
    mensaje: string,
    public readonly tipo: 'RECHAZADO' | 'LIMITE_DIARIO' | 'LIMITE_TEMPORAL' | 'INCIERTO',
  ) {
    super(mensaje);
    this.name = 'EnvioCorreoError';
  }
}
