export interface ConexionMysql {
  host: string;
  port: number;
  usuario: string;
  password: string;
  base: string;
}

const IDENTIFICADOR_BASE = /^[A-Za-z0-9_$]+$/;

export function parsearConexionMysql(valor: string): ConexionMysql {
  const url = new URL(valor);
  if (url.protocol !== 'mysql:') throw new Error('El protocolo de DATABASE_URL debe ser mysql:');
  const host = url.hostname;
  const base = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!host || !url.username || !base) throw new Error('DATABASE_URL debe incluir host, usuario y base');
  if (!IDENTIFICADOR_BASE.test(base)) throw new Error('El nombre de base en DATABASE_URL no es válido');
  return {
    host,
    port: url.port ? Number(url.port) : 3306,
    usuario: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    base,
  };
}

export function escaparValorArchivoOpciones(valor: string): string {
  return valor
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/%/g, '\\%');
}

export function contenidoArchivoOpciones(conexion: ConexionMysql): string {
  return [
    '[client]',
    `host="${escaparValorArchivoOpciones(conexion.host)}"`,
    `port=${conexion.port}`,
    `user="${escaparValorArchivoOpciones(conexion.usuario)}"`,
    `password="${escaparValorArchivoOpciones(conexion.password)}"`,
    '',
  ].join('\n');
}

export function identificadorBaseValido(base: string): boolean {
  return IDENTIFICADOR_BASE.test(base);
}
