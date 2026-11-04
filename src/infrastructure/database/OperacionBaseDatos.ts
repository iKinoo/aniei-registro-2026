export type OperacionBaseDatos = 'exportacion' | 'importacion';

let activa: OperacionBaseDatos | null = null;

export function reservarOperacionBaseDatos(tipo: OperacionBaseDatos): boolean {
  if (activa !== null) return false;
  activa = tipo;
  return true;
}

export function liberarOperacionBaseDatos(tipo: OperacionBaseDatos): void {
  if (activa === tipo) activa = null;
}

export function operacionBaseDatosActiva(): OperacionBaseDatos | null {
  return activa;
}
