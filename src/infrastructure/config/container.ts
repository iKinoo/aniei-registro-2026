import type { IEnlaceArchivoService } from '@/application/ports/IEnlaceArchivoService';
import { HmacEnlaceArchivoService } from '@/infrastructure/services/storage/HmacEnlaceArchivoService';
import type { IRegistroQueryService } from '@/application/ports/IRegistroQueryService';
import { PrismaRegistroQueryService } from '@/infrastructure/services/PrismaRegistroQueryService';
import type { IIdGenerator } from '@/application/ports/IIdGenerator';
import type { IPasswordGenerator } from '@/application/ports/IPasswordGenerator';
import { CryptoIdGenerator } from '@/infrastructure/services/auth/CryptoIdGenerator';
import { SecurePasswordGenerator } from '@/infrastructure/services/auth/SecurePasswordGenerator';
import { prisma } from '@/infrastructure/database/client';
import { PrismaFolioGenerator } from '@/infrastructure/database/PrismaFolioGenerator';
import { PrismaUsuarioRepository } from '@/infrastructure/repositories/PrismaUsuarioRepository';
import { PrismaDepositoRepository } from '@/infrastructure/repositories/PrismaDepositoRepository';
import { PrismaFacturacionRepository } from '@/infrastructure/repositories/PrismaFacturacionRepository';
import { PrismaCatalogoRepository } from '@/infrastructure/repositories/PrismaCatalogoRepository';
import { PrismaActividadRepository } from '@/infrastructure/repositories/PrismaActividadRepository';
import { PrismaInscripcionActividadRepository } from '@/infrastructure/repositories/PrismaInscripcionActividadRepository';
import { PrismaPonentesRepository } from '@/infrastructure/repositories/PrismaPonentesRepository';
import { PrismaPrecioInscripcionRepository } from '@/infrastructure/repositories/PrismaPrecioInscripcionRepository';
import { PrismaTipoParticipanteRepository } from '@/infrastructure/repositories/PrismaTipoParticipanteRepository';
import { PrismaConstanciaManualRepository } from '@/infrastructure/repositories/PrismaConstanciaManualRepository';
import { PrismaEquipoRepository } from '@/infrastructure/repositories/PrismaEquipoRepository';
import { NodemailerEmailService } from '@/infrastructure/services/email/NodemailerEmailService';
import { ReactPdfService } from '@/infrastructure/services/pdf/ReactPdfService';
import { SupabaseStorageService } from '@/infrastructure/services/storage/SupabaseStorageService';
import { LocalFilesystemStorageService } from '@/infrastructure/services/storage/LocalFilesystemStorageService';
import { AuthJsAuthService } from '@/infrastructure/services/auth/AuthJsAuthService';
import { ExcelJsService } from '@/infrastructure/services/excel/ExcelJsService';
import { FflateZipService } from '@/infrastructure/services/zip/FflateZipService';
import type { IExcelService } from '@/application/ports/IExcelService';
import type { IZipService } from '@/application/ports/IZipService';
import { IUsuarioRepository } from '@/application/ports/IUsuarioRepository';
import { IAuthService } from '@/application/ports/IAuthService';
import { IDepositoRepository } from '@/application/ports/IDepositoRepository';
import { IFacturacionRepository } from '@/application/ports/IFacturacionRepository';
import { ICatalogoRepository } from '@/application/ports/ICatalogoRepository';
import { IAdminQueryService } from '@/application/ports/IAdminQueryService';
import { IActividadRepository } from '@/application/ports/IActividadRepository';
import { IInscripcionActividadRepository } from '@/application/ports/IInscripcionActividadRepository';
import { IPonentesRepository } from '@/application/ports/IPonentesRepository';
import { IPrecioInscripcionRepository } from '@/application/ports/IPrecioInscripcionRepository';
import { ITipoParticipanteRepository } from '@/application/ports/ITipoParticipanteRepository';
import { IConstanciaManualRepository } from '@/application/ports/IConstanciaManualRepository';
import { IEquipoRepository } from '@/application/ports/IEquipoRepository';
import { PrismaAdminQueryService } from '@/infrastructure/services/PrismaAdminQueryService';
import { PrismaTransactionManager } from '@/infrastructure/database/PrismaTransactionManager';
import type { ITransactionManager } from '@/application/ports/ITransactionManager';
import { IEmailService } from '@/application/ports/IEmailService';
import { IPdfService } from '@/application/ports/IPdfService';
import { IStorageService } from '@/application/ports/IStorageService';
import type { IColaConstanciasRepository } from '@/application/ports/IColaConstanciasRepository';
import type { ICorreoConstanciaService } from '@/application/ports/ICorreoConstanciaService';
import { PrismaColaConstanciasRepository } from '@/infrastructure/repositories/PrismaColaConstanciasRepository';

export function getUsuarioRepository(): IUsuarioRepository {
  return new PrismaUsuarioRepository(prisma, new PrismaFolioGenerator(prisma));
}

export function getDepositoRepository(): IDepositoRepository {
  return new PrismaDepositoRepository(prisma);
}

export function getFacturacionRepository(): IFacturacionRepository {
  return new PrismaFacturacionRepository(prisma);
}

export function getCatalogoRepository(): ICatalogoRepository {
  return new PrismaCatalogoRepository(prisma);
}

export { getAccesoRepository, getPasswordHasher } from './credenciales';

export { getAlertaErrorService, reportarErrorEnAccion } from './alertas';

export { getExportacionBaseDatosService } from './exportacion';

export { getImportacionBaseDatosService } from './importacion';

export function getActividadRepository(): IActividadRepository {
  return new PrismaActividadRepository(prisma);
}

export function getInscripcionActividadRepository(): IInscripcionActividadRepository {
  return new PrismaInscripcionActividadRepository(prisma);
}

export function getPonentesRepository(): IPonentesRepository {
  return new PrismaPonentesRepository(prisma);
}

function crearServicioCorreo(): NodemailerEmailService {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  const from = process.env.EMAIL_FROM || user;
  if (!user || !pass || !from) {
    throw new Error('GMAIL_USER, GMAIL_APP_PASSWORD y EMAIL_FROM deben estar configuradas');
  }
  return new NodemailerEmailService(user, pass, from);
}

export function getEmailService(): IEmailService {
  return crearServicioCorreo();
}

export function getCorreoConstanciaService(): ICorreoConstanciaService {
  return crearServicioCorreo();
}

export function getColaConstanciasRepository(): IColaConstanciasRepository {
  return new PrismaColaConstanciasRepository(prisma);
}

export function getPdfService(): IPdfService {
  return new ReactPdfService();
}

export function getZipService(): IZipService {
  return new FflateZipService();
}

export function getExcelService(): IExcelService {
  return new ExcelJsService();
}

export function getStorageService(): IStorageService {
  const secret = process.env.STORAGE_URL_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('STORAGE_URL_SECRET debe tener min 32 caracteres');
  }
  const provider = process.env.STORAGE_PROVIDER ?? 'filesystem';
  if (provider === 'filesystem') {
    const dir = process.env.STORAGE_LOCAL_DIR ?? './storage';
    return new LocalFilesystemStorageService(dir, secret);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY deben estar configuradas');
  }
  return new SupabaseStorageService(url, key, secret);
}

export function getAdminQueryService(): IAdminQueryService {
  return new PrismaAdminQueryService(prisma);
}

export function getAuthService(): IAuthService {
  return new AuthJsAuthService();
}

export function getPrecioInscripcionRepository(): IPrecioInscripcionRepository {
  return new PrismaPrecioInscripcionRepository(prisma);
}

export function getTipoParticipanteRepository(): ITipoParticipanteRepository {
  return new PrismaTipoParticipanteRepository(prisma);
}

export function getConstanciaManualRepository(): IConstanciaManualRepository {
  return new PrismaConstanciaManualRepository(prisma);
}

export function getTransactionManager(): ITransactionManager {
  return new PrismaTransactionManager();
}

export function getEquipoRepository(): IEquipoRepository {
  return new PrismaEquipoRepository(prisma);
}


export function getIdGenerator(): IIdGenerator {
  return new CryptoIdGenerator();
}

export function getPasswordGenerator(): IPasswordGenerator {
  return new SecurePasswordGenerator();
}

export function getRegistroQueryService(): IRegistroQueryService {
  return new PrismaRegistroQueryService(prisma);
}

export function getEnlaceArchivoService(): IEnlaceArchivoService {
  const secret = process.env.STORAGE_URL_SECRET;
  if (!secret || secret.length < 32) throw new Error('STORAGE_URL_SECRET debe tener min 32 caracteres');
  return new HmacEnlaceArchivoService(secret);
}
