export type MotivoImportacionBaseDatos =
  | 'CONCURRENCIA'
  | 'SIN_CONFIGURAR'
  | 'BINARIO_NO_DISPONIBLE'
  | 'FORMATO_INVALIDO'
  | 'TAMANO_EXCEDIDO'
  | 'TIMEOUT'
  | 'CANCELADO'
  | 'IMPORTACION_FALLIDA'
  | 'VERIFICACION_FALLIDA';

const MENSAJES: Record<MotivoImportacionBaseDatos, string> = {
  CONCURRENCIA: 'Ya hay una operación de base de datos en curso. Espera a que termine e inténtalo de nuevo.',
  SIN_CONFIGURAR: 'La importación de la base de datos no está configurada en el servidor.',
  BINARIO_NO_DISPONIBLE: 'El cliente mysql no está disponible en el servidor.',
  FORMATO_INVALIDO: 'El archivo no es un respaldo SQL válido o está incompleto.',
  TAMANO_EXCEDIDO: 'El archivo supera el tamaño máximo permitido. Contacta al administrador del sistema.',
  TIMEOUT: 'La importación superó el tiempo máximo permitido.',
  CANCELADO: 'La importación de la base de datos fue cancelada.',
  IMPORTACION_FALLIDA: 'No se pudo importar el respaldo. La base de datos puede haber quedado incompleta.',
  VERIFICACION_FALLIDA: 'La importación terminó, pero la base de datos no superó la verificación posterior.',
};

export class ImportacionBaseDatosError extends Error {
  constructor(
    public readonly motivo: MotivoImportacionBaseDatos,
    public readonly detalle?: string,
  ) {
    super(MENSAJES[motivo]);
    this.name = 'ImportacionBaseDatosError';
  }
}
