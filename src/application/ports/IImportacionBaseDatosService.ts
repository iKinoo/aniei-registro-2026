import type { ImportacionBaseDatosDTO } from '../dtos/ImportacionBaseDatosDTO';

export interface CancelacionImportacion {
  estaCancelada(): boolean;
  alCancelar(callback: () => void): void;
}

export interface EntradaImportacionBaseDatos {
  readonly nombreArchivo: string;
  readonly tamanoBytes: number | null;
  readonly contenido: AsyncIterable<Uint8Array>;
}

export interface IImportacionBaseDatosService {
  importar(
    entrada: EntradaImportacionBaseDatos,
    cancelacion: CancelacionImportacion,
  ): Promise<ImportacionBaseDatosDTO>;
}
