import { z } from 'zod';
import type { IImportacionBaseDatosService } from '@/application/ports/IImportacionBaseDatosService';
import { reiniciarClientePrisma } from '@/infrastructure/database/client';
import {
  MysqlImportacionBaseDatosService,
  type OpcionesImportacionMysql,
} from '@/infrastructure/services/database/MysqlImportacionBaseDatosService';
import { parsearConexionMysql, type ConexionMysql } from '@/infrastructure/services/database/MysqlConexion';

const esquemaOpciones = z.object({
  MYSQL_PATH: z.string().min(1).default('mysql'),
  DB_IMPORT_TIMEOUT_SECONDS: z.coerce.number().int().positive().max(86400).default(1800),
  DB_IMPORT_MAX_BYTES: z.coerce.number().int().positive().default(1073741824),
  DB_IMPORT_MAX_DESCOMPRIMIDO_BYTES: z.coerce.number().int().positive().default(4294967296),
});

let instancia: IImportacionBaseDatosService | null = null;

export function getImportacionBaseDatosService(): IImportacionBaseDatosService {
  if (instancia) return instancia;
  const opciones = esquemaOpciones.parse({
    MYSQL_PATH: process.env.MYSQL_PATH || undefined,
    DB_IMPORT_TIMEOUT_SECONDS: process.env.DB_IMPORT_TIMEOUT_SECONDS || undefined,
    DB_IMPORT_MAX_BYTES: process.env.DB_IMPORT_MAX_BYTES || undefined,
    DB_IMPORT_MAX_DESCOMPRIMIDO_BYTES: process.env.DB_IMPORT_MAX_DESCOMPRIMIDO_BYTES || undefined,
  });
  let conexion: ConexionMysql | null = null;
  try {
    conexion = parsearConexionMysql(process.env.DATABASE_URL ?? '');
  } catch {
    conexion = null;
  }
  const opcionesMysql: OpcionesImportacionMysql = {
    binario: opciones.MYSQL_PATH,
    timeoutMs: opciones.DB_IMPORT_TIMEOUT_SECONDS * 1000,
    maxBytes: opciones.DB_IMPORT_MAX_BYTES,
    maxBytesDescomprimido: opciones.DB_IMPORT_MAX_DESCOMPRIMIDO_BYTES,
    reiniciarConexion: reiniciarClientePrisma,
  };
  instancia = new MysqlImportacionBaseDatosService(conexion, opcionesMysql);
  return instancia;
}
