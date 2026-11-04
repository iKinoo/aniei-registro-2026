import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import type { ICorreoConstanciaService } from '@/application/ports/ICorreoConstanciaService';
import { EnvioCorreoError } from '@/core/errors/EnvioCorreoError';
import { IEmailService, ConfirmacionData, ConfirmacionActividadesData, NotificacionPonenteData, CambioContrasenaData, ConfirmacionGrupoRapidoData, ListasAsistenciaData } from '@/application/ports/IEmailService';
import { renderConfirmacionHTML } from './templates/confirmacion';
import { renderConstanciaEmailHTML } from './templates/constancia';
import { renderConfirmacionActividadesHTML } from './templates/confirmacion-actividades';
import { renderNotificacionPonenteHTML } from './templates/notificacion-ponente';
import { renderCambioContrasenaHTML } from './templates/cambio-contrasena';

export class NodemailerEmailService implements IEmailService, ICorreoConstanciaService {
  private readonly transporter: Transporter<SMTPTransport.SentMessageInfo>;
  private readonly from: string;

  constructor(user: string, pass: string, from: string) {
    this.transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user,
        pass,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      maxConnections: 1,
      pool: false,
    });
    this.from = from;
  }

  async enviarConfirmacionRegistro(destinatario: string, datos: ConfirmacionData): Promise<void> {
    const html = renderConfirmacionHTML(datos);

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Registro Confirmado — ANIEI 2026 (Folio: ${datos.folio})`,
      html,
    });
  }

  async enviarGeneral(destinatario: string, pdf: Uint8Array, folio: string): Promise<{ mensajeId: string; respuestaSmtp: string }> {
    try {
      const resultado = await this.transporter.sendMail({
        from: this.from,
        to: destinatario,
        subject: `Constancia de Participación General — ANIEI 2026 (${folio})`,
        text: `Adjuntamos su constancia de participación general en el Congreso ANIEI 2026, con folio ${folio}. Atentamente, el Comité Organizador ANIEI 2026.`,
        attachments: [{ filename: `constancia-${folio}.pdf`, content: Buffer.from(pdf), contentType: 'application/pdf' }],
      });
      const normalizar = (valor: string | { address: string }) => (typeof valor === 'string' ? valor : valor.address).trim().toLowerCase();
      if (resultado.rejected?.some(valor => normalizar(valor) === destinatario.toLowerCase())) {
        throw new EnvioCorreoError('El servidor de correo rechazó al destinatario. Revise su dirección antes de reintentar.', 'RECHAZADO');
      }
      if (!resultado.messageId || !/^2\d\d\b/.test(resultado.response ?? '') || resultado.pending?.length ||
          !resultado.accepted?.some(valor => normalizar(valor) === destinatario.toLowerCase())) {
        throw new EnvioCorreoError('El servidor no confirmó la aceptación del correo. Revise antes de reintentar.', 'INCIERTO');
      }
      return { mensajeId: resultado.messageId, respuestaSmtp: resultado.response };
    } catch (error) {
      if (error instanceof EnvioCorreoError) throw error;
      const datos = error && typeof error === 'object' ? error as { response?: string; responseCode?: number; code?: string } : {};
      const respuesta = typeof datos.response === 'string' ? datos.response : '';
      if (/5\.4\.5|daily.*limit|limit.*daily|quota exceeded/i.test(respuesta)) {
        throw new EnvioCorreoError('Gmail rechazó el envío por límite diario. La cola esperará 24 horas.', 'LIMITE_DIARIO');
      }
      if (/4\.7\.|rate.*limit|too many|temporarily/i.test(respuesta) || datos.code === 'EAUTH') {
        throw new EnvioCorreoError('El servicio de correo rechazó temporalmente el envío. La cola esperará al menos 10 minutos; revise la configuración.', 'LIMITE_TEMPORAL');
      }
      if ((typeof datos.responseCode === 'number' && datos.responseCode >= 400) || ['ECONNECTION', 'EDNS'].includes(datos.code ?? '')) {
        throw new EnvioCorreoError('El servicio de correo no aceptó el envío. Revise la dirección y la conexión antes de reintentar.', 'RECHAZADO');
      }
      throw new EnvioCorreoError('Se perdió la confirmación del servidor. El correo podría haberse enviado; revise antes de reintentar.', 'INCIERTO');
    }
  }

  async enviarConstancia(destinatario: string, pdfBuffer: Uint8Array, folio: string): Promise<void> {
    const html = renderConstanciaEmailHTML({
      nombre: '',
      apellido: '',
      folio,
    });

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Constancia de Inscripción — ANIEI 2026 (${folio})`,
      html,
      attachments: [
        {
          filename: `constancia-${folio}.pdf`,
          content: Buffer.from(pdfBuffer),
        },
      ],
    });
  }

  async enviarConfirmacionActividades(destinatario: string, datos: ConfirmacionActividadesData): Promise<void> {
    const html = renderConfirmacionActividadesHTML(datos);

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Inscripción a Actividades Confirmada — ANIEI 2026 (Folio: ${datos.folio})`,
      html,
    });
  }

  async enviarNotificacionPonente(destinatario: string, datos: NotificacionPonenteData): Promise<void> {
    const html = renderNotificacionPonenteHTML(datos);

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Has sido registrado como Ponente — ANIEI 2026`,
      html,
    });
  }

  async enviarCambioContrasena(destinatario: string, datos: CambioContrasenaData): Promise<void> {
    const html = renderCambioContrasenaHTML(datos);

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Cambio de contraseña — ANIEI 2026 (Folio: ${datos.folio})`,
      html,
    });
  }

  async enviarConstanciaPonente(
    destinatario: string,
    pdfBuffer: Uint8Array,
    nombrePonente: string,
    nombreActividad: string
  ): Promise<void> {
    const html = `
      <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #1a1a2e; border-bottom: 2px solid #eee; padding-bottom: 10px;">Constancia de Participación</h2>
        <p>Estimado(a) <strong>${nombrePonente}</strong>,</p>
        <p>El Comité Organizador del Congreso Nacional ANIEI 2026 le agradece enormemente su tiempo y dedicación en la impartición de la actividad <strong>"${nombreActividad}"</strong>.</p>
        <p>Adjunto a este correo encontrará su constancia digital de participación.</p>
        <br/>
        <p>Atentamente,<br/><strong>El Comité Organizador ANIEI 2026</strong></p>
      </div>
    `;

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Constancia de Participación - ${nombreActividad}`,
      html,
      attachments: [{
        filename: `constancia-ponente-${nombrePonente.trim().replace(/\\s+/g, '-')}.pdf`,
        content: Buffer.from(pdfBuffer),
      }],
    });
  }

  async enviarConstanciaParticipante(
    destinatario: string,
    pdfBuffer: Uint8Array,
    nombreParticipante: string,
    nombreActividad: string
  ): Promise<void> {
    const html = `
      <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #1a1a2e; border-bottom: 2px solid #eee; padding-bottom: 10px;">Constancia de Participación</h2>
        <p>Estimado(a) <strong>${nombreParticipante}</strong>,</p>
        <p>El Comité Organizador del Congreso Nacional ANIEI 2026 le agradece haber participado en la actividad <strong>"${nombreActividad}"</strong>.</p>
        <p>Adjunto a este correo encontrará su constancia digital de participación.</p>
        <br/>
        <p>Atentamente,<br/><strong>El Comité Organizador ANIEI 2026</strong></p>
      </div>
    `;

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Constancia de Participación - ${nombreActividad}`,
      html,
      attachments: [{
        filename: `constancia-participante-${nombreParticipante.trim().replace(/\\s+/g, '-')}.pdf`,
        content: Buffer.from(pdfBuffer),
      }],
    });
  }

  async enviarConfirmacionGrupoRapido(
    destinatario: string,
    datos: ConfirmacionGrupoRapidoData,
  ): Promise<void> {
    const html = `
      <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 8px;">
        <h2 style="color: #2b6cb0;">Confirmación de Registro Grupal - ANIEI 2026</h2>
        <p>Hola <strong>${datos.nombreResponsable} ${datos.apellidoResponsable}</strong>,</p>
        <p>Tu registro grupal ha sido procesado con éxito. Se han registrado <strong>${datos.totalMiembros}</strong> miembros.</p>
        <br/>
        <p>Cada miembro ha recibido un correo electrónico con sus credenciales de acceso (folio y contraseña) para ingresar al sistema.</p>
        <br/>
        <p>¡Gracias por sumarte al Congreso de la ANIEI 2026!</p>
      </div>
    `;

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Confirmación de Registro Grupal Rápido — ANIEI 2026`,
      html,
    });
  }

  async enviarListasAsistencia(destinatario: string, datos: ListasAsistenciaData): Promise<void> {
    const actividades = datos.listas
      .map((l) => `<li style="margin-bottom:4px;">${l.nombreActividad}</li>`)
      .join('');
    const html = `
      <div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #1a1a2e; border-bottom: 2px solid #eee; padding-bottom: 10px;">Listas de Asistencia — ANIEI 2026</h2>
        <p>Estimado(a) <strong>${datos.nombreCompleto}</strong> (Folio ${datos.folio}),</p>
        <p>Adjunto las listas de asistencia (participantes inscritos) de sus actividades:</p>
        <ul>${actividades}</ul>
        <br/>
        <p>Atentamente,<br/><strong>El Comité Organizador ANIEI 2026</strong></p>
      </div>
    `;

    await this.transporter.sendMail({
      from: this.from,
      to: destinatario,
      subject: `Listas de Asistencia de sus actividades — ANIEI 2026`,
      html,
      attachments: datos.listas.map((l) => ({
        filename: `lista-asistencia-${l.nombreActividad.trim().replace(/[^\w]+/g, '-').toLowerCase().slice(0, 40)}.pdf`,
        content: Buffer.from(l.pdf),
      })),
    });
  }
}
