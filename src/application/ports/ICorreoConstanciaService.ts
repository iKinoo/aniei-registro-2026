export interface ICorreoConstanciaService {
  enviarGeneral(destinatario: string, pdf: Uint8Array, folio: string): Promise<{ mensajeId: string; respuestaSmtp: string }>;
}
