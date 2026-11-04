import type { FiltrosEnvioConstanciaDTO, IntentoConstanciaDTO, PanelEnvioConstanciasDTO, ResultadoEnvioConstanciaDTO, TrabajoConstanciaDTO } from '../dtos/EnvioConstanciaGeneralDTO';

export interface IColaConstanciasRepository {
  consultar(filtros: FiltrosEnvioConstanciaDTO): Promise<PanelEnvioConstanciasDTO>;
  historial(folio: string): Promise<IntentoConstanciaDTO[]>;
  bloquearControl(): Promise<void>;
  encolar(filtros: FiltrosEnvioConstanciaDTO, folios: string[] | null, administrador: string): Promise<number>;
  reintentar(folios: string[], administrador: string, confirmarInciertos: boolean): Promise<number>;
  configurar(configuracion: { pausada: boolean; intervaloSegundos: number; limiteDiario: number }): Promise<void>;
  reclamar(token: string): Promise<TrabajoConstanciaDTO | null>;
  renovar(token: string): Promise<boolean>;
  iniciarSmtp(trabajo: TrabajoConstanciaDTO, rutaPdf: string): Promise<boolean>;
  finalizar(trabajo: TrabajoConstanciaDTO, resultado: ResultadoEnvioConstanciaDTO): Promise<void>;
}
