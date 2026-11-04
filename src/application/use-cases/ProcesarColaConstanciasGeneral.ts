import type { ITransactionManager } from '../ports/ITransactionManager';
import type { IPdfService } from '../ports/IPdfService';
import type { IStorageService } from '../ports/IStorageService';
import type { ICorreoConstanciaService } from '../ports/ICorreoConstanciaService';
import type { IIdGenerator } from '../ports/IIdGenerator';
import type { TrabajoConstanciaDTO, ResultadoEnvioConstanciaDTO } from '../dtos/EnvioConstanciaGeneralDTO';
import { contenidoParticipacionGeneral } from '../services/RedactorConstancia';
import { Email } from '@/core/value-objects/Email';
import { EnvioCorreoError } from '@/core/errors/EnvioCorreoError';

export class ProcesarColaConstanciasGeneral {
  constructor(
    private readonly transacciones: ITransactionManager,
    private readonly pdf: IPdfService,
    private readonly almacenamiento: IStorageService,
    private readonly correo: ICorreoConstanciaService,
    private readonly ids: IIdGenerator,
  ) {}

  reclamar() {
    const token = this.ids.uuid();
    return this.transacciones.run(async ({ colaConstanciasRepo }) => {
      await colaConstanciasRepo.bloquearControl();
      return colaConstanciasRepo.reclamar(token);
    });
  }

  async procesar(trabajo: TrabajoConstanciaDTO): Promise<void> {
    let smtpIniciado = false;
    let resultado: ResultadoEnvioConstanciaDTO;
    try {
      const destinatario = Email.create(trabajo.destinatario).toString();
      const documento = await this.pdf.generarConstancia(contenidoParticipacionGeneral(trabajo.nombre));
      const ruta = `constancias/${trabajo.folioRegistro}.pdf`;
      await this.almacenamiento.subir(ruta, documento, 'application/pdf');
      const vigente = await this.transacciones.run(async ({ colaConstanciasRepo }) => {
        await colaConstanciasRepo.bloquearControl();
        return colaConstanciasRepo.iniciarSmtp(trabajo, ruta);
      });
      if (!vigente) return;
      smtpIniciado = true;
      const confirmacion = await this.correo.enviarGeneral(destinatario, documento, trabajo.folioRegistro);
      resultado = { estado: 'ENVIADO', ...confirmacion };
    } catch (error) {
      const conocido = error instanceof EnvioCorreoError;
      resultado = {
        estado: smtpIniciado && (!conocido || error.tipo === 'INCIERTO') ? 'INCIERTO' : 'FALLIDO',
        error: conocido ? error.message : smtpIniciado
          ? 'El envío terminó sin confirmación. Revise antes de reintentar: el correo podría haberse enviado.'
          : 'No se pudo generar o guardar la constancia. Revise los datos del usuario y el almacenamiento.',
        bloquearSegundos: conocido && error.tipo === 'LIMITE_DIARIO' ? 86_400
          : conocido && error.tipo === 'LIMITE_TEMPORAL' ? 600 : undefined,
      };
    }
    await this.transacciones.run(async ({ colaConstanciasRepo }) => {
      await colaConstanciasRepo.bloquearControl();
      await colaConstanciasRepo.finalizar(trabajo, resultado);
    });
  }
}
