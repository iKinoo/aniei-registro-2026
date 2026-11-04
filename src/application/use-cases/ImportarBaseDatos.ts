import type { ImportacionBaseDatosDTO } from '../dtos/ImportacionBaseDatosDTO';
import type {
  CancelacionImportacion,
  EntradaImportacionBaseDatos,
  IImportacionBaseDatosService,
} from '../ports/IImportacionBaseDatosService';

export class ImportarBaseDatos {
  constructor(private readonly servicio: IImportacionBaseDatosService) {}

  async ejecutar(
    entrada: EntradaImportacionBaseDatos,
    cancelacion: CancelacionImportacion,
  ): Promise<ImportacionBaseDatosDTO> {
    return this.servicio.importar(entrada, cancelacion);
  }
}
