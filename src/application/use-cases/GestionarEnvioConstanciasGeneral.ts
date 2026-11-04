import type { IColaConstanciasRepository } from '../ports/IColaConstanciasRepository';
import type { ITransactionManager } from '../ports/ITransactionManager';
import type { FiltrosEnvioConstanciaDTO } from '../dtos/EnvioConstanciaGeneralDTO';

export class GestionarEnvioConstanciasGeneral {
  constructor(
    private readonly repositorio: IColaConstanciasRepository,
    private readonly transacciones: ITransactionManager,
  ) {}

  consultar(filtros: FiltrosEnvioConstanciaDTO) {
    return this.repositorio.consultar(filtros);
  }

  historial(folio: string) {
    return this.repositorio.historial(folio);
  }

  encolar(filtros: FiltrosEnvioConstanciaDTO, folios: string[] | null, administrador: string) {
    return this.transacciones.run(async ({ colaConstanciasRepo }) => {
      await colaConstanciasRepo.bloquearControl();
      return colaConstanciasRepo.encolar(filtros, folios, administrador);
    });
  }

  reintentar(folios: string[], administrador: string, confirmarInciertos: boolean) {
    return this.transacciones.run(async ({ colaConstanciasRepo }) => {
      await colaConstanciasRepo.bloquearControl();
      return colaConstanciasRepo.reintentar(folios, administrador, confirmarInciertos);
    });
  }

  configurar(configuracion: { pausada: boolean; intervaloSegundos: number; limiteDiario: number }) {
    return this.transacciones.run(async ({ colaConstanciasRepo }) => {
      await colaConstanciasRepo.bloquearControl();
      await colaConstanciasRepo.configurar(configuracion);
    });
  }
}
