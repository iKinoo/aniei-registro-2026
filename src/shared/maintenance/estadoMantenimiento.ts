import fs from 'node:fs';
import path from 'node:path';

const NOMBRE_ARCHIVO = '.aniei-bd-mantenimiento.json';
const RUTA = path.join(process.cwd(), 'storage', NOMBRE_ARCHIVO);

export type OperacionMantenimiento = 'importacion';

export interface EstadoMantenimiento {
  readonly inicio: string;
  readonly operacion: OperacionMantenimiento;
}

export function activarMantenimiento(operacion: OperacionMantenimiento = 'importacion'): void {
  fs.mkdirSync(path.dirname(RUTA), { recursive: true });
  const estado: EstadoMantenimiento = { inicio: new Date().toISOString(), operacion };
  fs.writeFileSync(RUTA, JSON.stringify(estado), { mode: 0o600 });
}

export function desactivarMantenimiento(): void {
  try {
    fs.unlinkSync(RUTA);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function estaEnMantenimiento(): boolean {
  try {
    return fs.existsSync(RUTA);
  } catch {
    return false;
  }
}
