import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { ImportacionBaseDatosDTO } from '@/application/dtos/ImportacionBaseDatosDTO';
import type {
  CancelacionImportacion,
  EntradaImportacionBaseDatos,
  IImportacionBaseDatosService,
} from '@/application/ports/IImportacionBaseDatosService';
import { ImportacionBaseDatosError } from '@/core/errors/ImportacionBaseDatosError';
import { liberarOperacionBaseDatos, reservarOperacionBaseDatos } from '@/infrastructure/database/OperacionBaseDatos';
import { activarMantenimiento, desactivarMantenimiento } from '@/shared/maintenance/estadoMantenimiento';
import { contenidoArchivoOpciones, identificadorBaseValido, type ConexionMysql } from './MysqlConexion';

export interface OpcionesImportacionMysql {
  binario: string;
  timeoutMs: number;
  maxBytes: number;
  maxBytesDescomprimido: number;
  directorioTemporal?: string;
  estancamientoMs?: number;
  reiniciarConexion: () => Promise<void>;
}

export type TipoObjetoBaseDatos = 'vista' | 'tabla' | 'procedimiento' | 'funcion' | 'evento';

export interface ObjetoBaseDatos {
  tipo: TipoObjetoBaseDatos;
  nombre: string;
}

interface AnalisisSql {
  comprimido: boolean;
  tamanoComprimido: number;
  tamanoDescomprimido: number;
  tablas: number;
}

interface ResultadoProceso {
  codigo: number | null;
  stdout: string;
  stderr: string;
}

const PREFIJO_TEMPORAL = 'aniei-bd-import-';
const EDAD_MAXIMA_TEMPORAL_MS = 6 * 60 * 60 * 1000;
const BLOQUE_LECTURA = 256 * 1024;
const DIAGNOSTICO_MAX = 2048;
const SALIDA_MAX = 256 * 1024;
const CABECERA_MAX_BYTES = 64 * 1024;
const COLA_MAX_BYTES = 16 * 1024;
const ESTANCAMIENTO_POR_DEFECTO_MS = 60_000;
const GRACIA_KILL_MS = 5_000;

const SENTENCIAS_PROHIBIDAS =
  /^(GRANT|REVOKE|CREATE\s+USER|ALTER\s+USER|DROP\s+USER|RENAME\s+USER|SET\s+PASSWORD|INSTALL\s+PLUGIN|UNINSTALL\s+PLUGIN|LOAD\s+DATA|DROP\s+DATABASE|ALTER\s+DATABASE)\b/i;
const SENTENCIAS_CON_BASE =
  /^(USE\s|CREATE\s+DATABASE\b|DROP\s+DATABASE\b|ALTER\s+DATABASE\b|GRANT\b|REVOKE\b|CREATE\s+USER\b|ALTER\s+USER\b|DROP\s+USER\b|RENAME\s+USER\b|SET\s+PASSWORD\b|INSTALL\s+PLUGIN\b|UNINSTALL\s+PLUGIN\b|LOAD\s+DATA\b)/i;

export function construirArgumentosMysql(archivoOpciones: string, base: string): string[] {
  return [
    `--defaults-file=${archivoOpciones}`,
    '--default-character-set=utf8mb4',
    '--binary-mode',
    '--one-database',
    base,
  ];
}

export function construirArgumentosConsulta(archivoOpciones: string, base: string, sql: string): string[] {
  return [
    `--defaults-file=${archivoOpciones}`,
    '--default-character-set=utf8mb4',
    '--batch',
    '--skip-column-names',
    `--database=${base}`,
    '--execute',
    sql,
  ];
}

export function consultaObjetos(base: string): string {
  return [
    `SELECT 'vista', table_name FROM information_schema.views WHERE table_schema='${base}'`,
    `UNION ALL SELECT 'tabla', table_name FROM information_schema.tables WHERE table_schema='${base}' AND table_type='BASE TABLE'`,
    `UNION ALL SELECT 'procedimiento', routine_name FROM information_schema.routines WHERE routine_schema='${base}' AND routine_type='PROCEDURE'`,
    `UNION ALL SELECT 'funcion', routine_name FROM information_schema.routines WHERE routine_schema='${base}' AND routine_type='FUNCTION'`,
    `UNION ALL SELECT 'evento', event_name FROM information_schema.events WHERE event_schema='${base}'`,
  ].join(' ');
}

function escaparIdentificador(nombre: string): string {
  return `\`${nombre.replace(/`/g, '``')}\``;
}

export function guionLimpieza(objetos: readonly ObjetoBaseDatos[]): string {
  const orden: TipoObjetoBaseDatos[] = ['vista', 'tabla', 'procedimiento', 'funcion', 'evento'];
  const sentencia: Record<TipoObjetoBaseDatos, string> = {
    vista: 'DROP VIEW IF EXISTS',
    tabla: 'DROP TABLE IF EXISTS',
    procedimiento: 'DROP PROCEDURE IF EXISTS',
    funcion: 'DROP FUNCTION IF EXISTS',
    evento: 'DROP EVENT IF EXISTS',
  };
  const lineas = ['SET FOREIGN_KEY_CHECKS=0;'];
  for (const tipo of orden) {
    for (const objeto of objetos) {
      if (objeto.tipo === tipo) lineas.push(`${sentencia[tipo]} ${escaparIdentificador(objeto.nombre)};`);
    }
  }
  lineas.push('SET FOREIGN_KEY_CHECKS=1;');
  return `${lineas.join('\n')}\n`;
}

export function parsearObjetos(salida: string): ObjetoBaseDatos[] {
  const objetos: ObjetoBaseDatos[] = [];
  for (const linea of salida.split('\n')) {
    if (!linea.trim()) continue;
    const separador = linea.indexOf('\t');
    if (separador < 0) continue;
    const tipo = linea.slice(0, separador);
    const nombre = linea.slice(separador + 1);
    if (!nombre) continue;
    if (tipo === 'vista' || tipo === 'tabla' || tipo === 'procedimiento' || tipo === 'funcion' || tipo === 'evento') {
      objetos.push({ tipo, nombre });
    }
  }
  return objetos;
}

export async function detectarComprimido(archivo: string, tamano: number): Promise<boolean> {
  if (tamano < 2) return false;
  const descriptor = await fs.promises.open(archivo, 'r');
  try {
    const cabecera = Buffer.alloc(2);
    const { bytesRead } = await descriptor.read(cabecera, 0, 2, 0);
    return bytesRead === 2 && cabecera[0] === 0x1f && cabecera[1] === 0x8b;
  } finally {
    await descriptor.close();
  }
}

export class MysqlImportacionBaseDatosService implements IImportacionBaseDatosService {
  private readonly binario: string;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxBytesDescomprimido: number;
  private readonly directorioTemporal: string;
  private readonly estancamientoMs: number;
  private readonly reiniciarConexion: () => Promise<void>;

  constructor(
    private readonly conexion: ConexionMysql | null,
    opciones: OpcionesImportacionMysql,
  ) {
    this.binario = opciones.binario;
    this.timeoutMs = opciones.timeoutMs;
    this.maxBytes = opciones.maxBytes;
    this.maxBytesDescomprimido = opciones.maxBytesDescomprimido;
    this.directorioTemporal = opciones.directorioTemporal ?? os.tmpdir();
    this.estancamientoMs = opciones.estancamientoMs ?? ESTANCAMIENTO_POR_DEFECTO_MS;
    this.reiniciarConexion = opciones.reiniciarConexion;
  }

  async importar(
    entrada: EntradaImportacionBaseDatos,
    cancelacion: CancelacionImportacion,
  ): Promise<ImportacionBaseDatosDTO> {
    const conexion = this.conexion;
    if (!conexion) throw new ImportacionBaseDatosError('SIN_CONFIGURAR');
    if (!identificadorBaseValido(conexion.base)) {
      throw new ImportacionBaseDatosError('SIN_CONFIGURAR', 'El nombre de base no es válido');
    }
    if (entrada.tamanoBytes !== null && entrada.tamanoBytes > this.maxBytes) {
      throw new ImportacionBaseDatosError('TAMANO_EXCEDIDO', `El archivo supera ${this.maxBytes} bytes.`);
    }
    if (cancelacion.estaCancelada()) throw new ImportacionBaseDatosError('CANCELADO');
    if (!reservarOperacionBaseDatos('importacion')) throw new ImportacionBaseDatosError('CONCURRENCIA');

    const inicio = Date.now();
    let directorio: string | null = null;

    try {
      await this.limpiarTemporalesAbandonados();
      directorio = await fs.promises.mkdtemp(path.join(this.directorioTemporal, PREFIJO_TEMPORAL));
      await fs.promises.chmod(directorio, 0o700);

      const archivoOpciones = path.join(directorio, 'my.cnf');
      const archivo = path.join(directorio, 'importacion.bin');
      await fs.promises.writeFile(archivoOpciones, contenidoArchivoOpciones(conexion), { mode: 0o600 });

      const tamanoComprimido = await this.recibir(entrada, archivo, cancelacion);
      if (cancelacion.estaCancelada()) throw new ImportacionBaseDatosError('CANCELADO');

      const analisis = await this.analizar(archivo);
      const limite = Date.now() + this.timeoutMs;

      try {
        activarMantenimiento('importacion');
      } catch (error) {
        throw new ImportacionBaseDatosError(
          'IMPORTACION_FALLIDA',
          `No se pudo activar el modo mantenimiento: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await this.limpiarBase(archivoOpciones, conexion.base, limite);
      await this.importarSql(archivo, analisis.comprimido, archivoOpciones, conexion.base, limite);

      const verificacion = await this.verificar(archivoOpciones, conexion.base, analisis.tablas, limite);
      try {
        await this.reiniciarConexion();
      } catch {
        /* el pool se reconstruye de forma perezosa */
      }

      const advertencias = [...verificacion.advertencias];
      try {
        desactivarMantenimiento();
      } catch {
        advertencias.push('La importación terminó, pero no se pudo retirar el modo mantenimiento. Elimina storage/.aniei-bd-mantenimiento.json y reinicia el servicio para volver a operar.');
      }

      return {
        nombreArchivo: entrada.nombreArchivo,
        comprimido: analisis.comprimido,
        tamanoComprimido,
        tamanoDescomprimido: analisis.tamanoDescomprimido,
        tablasRestauradas: verificacion.tablas,
        duracionMs: Date.now() - inicio,
        advertencias,
      };
    } finally {
      liberarOperacionBaseDatos('importacion');
      if (directorio) {
        await fs.promises.rm(directorio, { recursive: true, force: true }).catch(() => { /* mejor esfuerzo */ });
      }
    }
  }

  private async recibir(
    entrada: EntradaImportacionBaseDatos,
    archivo: string,
    cancelacion: CancelacionImportacion,
  ): Promise<number> {
    const descriptor = await fs.promises.open(archivo, 'w', 0o600);
    const iterador = entrada.contenido[Symbol.asyncIterator]();
    let bytes = 0;
    try {
      for (;;) {
        if (cancelacion.estaCancelada()) throw new ImportacionBaseDatosError('CANCELADO');
        const siguiente = await this.leerConEstancamiento(iterador);
        if (siguiente.done) break;
        const bloque = siguiente.value;
        if (bloque.byteLength === 0) continue;
        bytes += bloque.byteLength;
        if (bytes > this.maxBytes) {
          throw new ImportacionBaseDatosError('TAMANO_EXCEDIDO', `El archivo supera ${this.maxBytes} bytes.`);
        }
        await descriptor.write(bloque);
      }
    } finally {
      await descriptor.close().catch(() => { /* descriptor ya cerrado */ });
    }
    return bytes;
  }

  private async leerConEstancamiento(iterador: AsyncIterator<Uint8Array>): Promise<IteratorResult<Uint8Array>> {
    const siguiente = iterador.next();
    let cronometro: ReturnType<typeof setTimeout> | undefined;
    try {
      const resultado = await Promise.race([
        siguiente.then((valor) => ({ estancado: false as const, valor })),
        new Promise<{ estancado: true }>((resolve) => {
          cronometro = setTimeout(() => resolve({ estancado: true }), this.estancamientoMs);
        }),
      ]);
      if (resultado.estancado) {
        siguiente.catch(() => { /* el flujo se descarta */ });
        throw new ImportacionBaseDatosError('TIMEOUT', 'La recepción del archivo se estancó.');
      }
      return resultado.valor;
    } finally {
      if (cronometro) clearTimeout(cronometro);
    }
  }

  private async analizar(archivo: string): Promise<AnalisisSql> {
    const stat = await fs.promises.stat(archivo);
    const tamanoComprimido = stat.size;
    const comprimido = await detectarComprimido(archivo, tamanoComprimido);

    const fuente = fs.createReadStream(archivo, { highWaterMark: BLOQUE_LECTURA });
    const flujo: Readable = comprimido ? fuente.pipe(createGunzip()) : fuente;
    if (comprimido) fuente.once('error', (error) => flujo.destroy(error));

    const decodificador = new TextDecoder('utf-8');
    let parcial = '';
    let cabecera = '';
    let cola = '';
    let tablas = 0;
    let bytes = 0;

    const procesar = (linea: string) => {
      const limpia = linea.trimStart();
      if (!limpia) return;
      if (/^CREATE\s+TABLE\b/i.test(limpia)) {
        tablas += 1;
        return;
      }
      if (SENTENCIAS_CON_BASE.test(limpia)) this.validarSentencia(limpia);
    };

    try {
      for await (const bloque of flujo) {
        const trozo = bloque as Buffer;
        bytes += trozo.length;
        if (bytes > this.maxBytesDescomprimido) {
          throw new ImportacionBaseDatosError('TAMANO_EXCEDIDO', 'El contenido descomprimido supera el límite permitido.');
        }
        const texto = decodificador.decode(trozo, { stream: true });
        if (texto.includes('\u0000')) {
          throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El archivo contiene datos binarios no admitidos.');
        }
        const completo = parcial + texto;
        const lineas = completo.split('\n');
        parcial = lineas.pop() ?? '';
        for (const linea of lineas) procesar(linea);
        if (cabecera.length < CABECERA_MAX_BYTES) {
          cabecera += texto.slice(0, CABECERA_MAX_BYTES - cabecera.length);
        }
        cola = (cola + texto).slice(-COLA_MAX_BYTES);
      }
      const resto = decodificador.decode();
      if (resto) {
        const completo = parcial + resto;
        for (const linea of completo.split('\n')) procesar(linea);
        parcial = '';
        if (cabecera.length < CABECERA_MAX_BYTES) {
          cabecera += resto.slice(0, CABECERA_MAX_BYTES - cabecera.length);
        }
        cola = (cola + resto).slice(-COLA_MAX_BYTES);
      } else if (parcial) {
        procesar(parcial);
      }
    } catch (error) {
      if (error instanceof ImportacionBaseDatosError) throw error;
      const codigo = (error as NodeJS.ErrnoException).code;
      if (codigo === 'Z_DATA_ERROR' || codigo === 'Z_BUF_ERROR' || codigo === 'Z_NEED_DICT') {
        throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El archivo comprimido está dañado o incompleto.');
      }
      throw new ImportacionBaseDatosError(
        'FORMATO_INVALIDO',
        `No se pudo leer el archivo: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      fuente.destroy();
      if (comprimido) flujo.destroy();
    }

    if (bytes === 0) throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El archivo está vacío.');
    if (tablas === 0) throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El archivo no contiene tablas para importar.');
    const esDumpMysql = /^-- (MySQL|MariaDB) dump/mi.test(cabecera);
    if (esDumpMysql && !/-- Dump completed/i.test(cola)) {
      throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El respaldo está incompleto: falta el cierre del volcado.');
    }

    return { comprimido, tamanoComprimido, tamanoDescomprimido: bytes, tablas };
  }

  private validarSentencia(linea: string): void {
    const base = this.conexion?.base;
    if (!base) return;
    if (SENTENCIAS_PROHIBIDAS.test(linea)) {
      throw new ImportacionBaseDatosError('FORMATO_INVALIDO', 'El archivo contiene sentencias no permitidas para una restauración.');
    }
    if (/^CREATE\s+DATABASE\b/i.test(linea) && !/IF\s+NOT\s+EXISTS/i.test(linea)) {
      throw new ImportacionBaseDatosError(
        'FORMATO_INVALIDO',
        'El respaldo intenta crear la base de datos sin IF NOT EXISTS. Genera el respaldo con mysqldump --databases.',
      );
    }
    const sinComentarios = linea.replace(/\/\*![^*]*\*\//g, ' ');
    const uso = /^USE\s+`?([^`\s;]+)`?/i.exec(sinComentarios);
    const creacion = /^CREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([^`\s;]+)`?/i.exec(sinComentarios);
    const nombre = uso?.[1] ?? creacion?.[1];
    if (nombre && nombre !== base) {
      throw new ImportacionBaseDatosError('FORMATO_INVALIDO', `El respaldo pertenece a otra base de datos (${nombre}).`);
    }
  }

  private async limpiarBase(archivoOpciones: string, base: string, limite: number): Promise<void> {
    const consulta = await this.ejecutarProceso(
      construirArgumentosConsulta(archivoOpciones, base, consultaObjetos(base)),
      null,
      this.restante(limite),
    );
    if (consulta.codigo !== 0) {
      throw new ImportacionBaseDatosError('IMPORTACION_FALLIDA', this.sanear(`No se pudieron enumerar los objetos: ${consulta.stderr}`));
    }

    const objetos = parsearObjetos(consulta.stdout);
    if (objetos.length === 0) return;

    const limpieza = await this.ejecutarProceso(
      construirArgumentosMysql(archivoOpciones, base),
      Readable.from([guionLimpieza(objetos)]),
      this.restante(limite),
    );
    if (limpieza.codigo !== 0) {
      throw new ImportacionBaseDatosError('IMPORTACION_FALLIDA', this.sanear(`No se pudo limpiar la base de datos: ${limpieza.stderr}`));
    }
  }

  private async importarSql(
    archivo: string,
    comprimido: boolean,
    archivoOpciones: string,
    base: string,
    limite: number,
  ): Promise<void> {
    const fuente = fs.createReadStream(archivo, { highWaterMark: BLOQUE_LECTURA });
    const entrada: Readable = comprimido ? fuente.pipe(createGunzip()) : fuente;
    if (comprimido) fuente.once('error', (error) => entrada.destroy(error));

    const resultado = await this.ejecutarProceso(
      construirArgumentosMysql(archivoOpciones, base),
      entrada,
      this.restante(limite),
      this.maxBytesDescomprimido,
    ).finally(() => {
      fuente.destroy();
      if (comprimido) entrada.destroy();
    });
    if (resultado.codigo !== 0) {
      throw new ImportacionBaseDatosError(
        'IMPORTACION_FALLIDA',
        this.sanear(`mysql terminó con código ${resultado.codigo ?? 'desconocido'}. ${resultado.stderr}`),
      );
    }
  }

  private async verificar(
    archivoOpciones: string,
    base: string,
    tablasEsperadas: number,
    limite: number,
  ): Promise<{ tablas: number; advertencias: string[] }> {
    const tablas = await this.contar(
      archivoOpciones,
      base,
      `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${base}' AND table_type='BASE TABLE'`,
      limite,
    );
    if (tablas <= 0) {
      throw new ImportacionBaseDatosError('VERIFICACION_FALLIDA', 'La base de datos no contiene tablas después de la importación.');
    }
    if (tablas < tablasEsperadas) {
      throw new ImportacionBaseDatosError('VERIFICACION_FALLIDA', `Se esperaban al menos ${tablasEsperadas} tablas y se encontraron ${tablas}.`);
    }

    const migraciones = await this.contar(
      archivoOpciones,
      base,
      `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${base}' AND table_name='_prisma_migrations'`,
      limite,
    );

    const advertencias: string[] = [];
    if (migraciones === 0) {
      advertencias.push('El respaldo no incluye _prisma_migrations. Verifica que corresponda a esta aplicación y ejecuta las migraciones necesarias.');
    }
    if (tablas > tablasEsperadas) {
      advertencias.push(`El archivo declaraba ${tablasEsperadas} tablas y la base tiene ${tablas}. Revisa el resultado.`);
    }
    return { tablas, advertencias };
  }

  private async contar(archivoOpciones: string, base: string, sql: string, limite: number): Promise<number> {
    const resultado = await this.ejecutarProceso(
      construirArgumentosConsulta(archivoOpciones, base, sql),
      null,
      this.restante(limite),
    );
    if (resultado.codigo !== 0) {
      throw new ImportacionBaseDatosError('VERIFICACION_FALLIDA', this.sanear(`No se pudo verificar la base de datos: ${resultado.stderr}`));
    }
    const valor = Number.parseInt(resultado.stdout.trim(), 10);
    return Number.isNaN(valor) ? -1 : valor;
  }

  private restante(limite: number): number {
    return Math.max(1_000, limite - Date.now());
  }

  private ejecutarProceso(
    argumentos: string[],
    entrada: Readable | null,
    timeoutMs: number,
    limiteEntrada?: number,
  ): Promise<ResultadoProceso> {
    return new Promise((resolve, reject) => {
      let proceso: ChildProcess;
      try {
        proceso = spawn(this.binario, argumentos, { stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (error) {
        reject(new ImportacionBaseDatosError('IMPORTACION_FALLIDA', `No se pudo iniciar el cliente mysql: ${error instanceof Error ? error.message : String(error)}`));
        return;
      }

      let stdout = '';
      let stderr = '';
      let bytesEntrada = 0;
      let finalizado = false;
      let cronometro: ReturnType<typeof setTimeout> | null = null;
      let martillo: ReturnType<typeof setTimeout> | null = null;

      const limpiarTemporizadores = () => {
        if (cronometro) clearTimeout(cronometro);
        if (martillo) clearTimeout(martillo);
      };

      const fallar = (error: ImportacionBaseDatosError) => {
        if (finalizado) return;
        finalizado = true;
        limpiarTemporizadores();
        try {
          proceso.kill('SIGTERM');
        } catch {
          /* el proceso ya terminó */
        }
        martillo = setTimeout(() => {
          try {
            proceso.kill('SIGKILL');
          } catch {
            /* el proceso ya terminó */
          }
        }, GRACIA_KILL_MS);
        martillo.unref();
        entrada?.destroy();
        proceso.stdout?.destroy();
        proceso.stderr?.destroy();
        proceso.stdin?.destroy();
        reject(error);
      };

      cronometro = setTimeout(() => {
        fallar(new ImportacionBaseDatosError('TIMEOUT', `La operación superó ${timeoutMs} ms.`));
      }, timeoutMs);

      proceso.once('error', (error) => {
        const codigo = (error as NodeJS.ErrnoException).code;
        fallar(new ImportacionBaseDatosError(
          codigo === 'ENOENT' ? 'BINARIO_NO_DISPONIBLE' : 'IMPORTACION_FALLIDA',
          `No se pudo ejecutar el cliente mysql: ${codigo ?? error.message}`,
        ));
      });

      proceso.stdout?.on('data', (bloque: Buffer) => {
        if (stdout.length < SALIDA_MAX) stdout += bloque.toString('utf8');
      });
      proceso.stderr?.on('data', (bloque: Buffer) => {
        if (stderr.length < DIAGNOSTICO_MAX) stderr += bloque.toString('utf8');
      });

      proceso.once('close', (codigo) => {
        if (finalizado) return;
        finalizado = true;
        limpiarTemporizadores();
        entrada?.destroy();
        resolve({ codigo, stdout, stderr });
      });

      const stdin = proceso.stdin;
      if (!stdin) {
        fallar(new ImportacionBaseDatosError('IMPORTACION_FALLIDA', 'No se pudo abrir la entrada del cliente mysql.'));
        return;
      }

      stdin.on('error', (error) => {
        if ((error as NodeJS.ErrnoException).code !== 'EPIPE') {
          fallar(new ImportacionBaseDatosError('IMPORTACION_FALLIDA', `No se pudo enviar contenido a mysql: ${error.message}`));
        }
      });

      if (!entrada) {
        stdin.end();
        return;
      }

      entrada.once('error', (error) => {
        fallar(new ImportacionBaseDatosError('FORMATO_INVALIDO', `No se pudo leer el contenido: ${error.message}`));
      });
      if (limiteEntrada !== undefined) {
        entrada.on('data', (bloque: Buffer | string) => {
          bytesEntrada += typeof bloque === 'string' ? Buffer.byteLength(bloque) : bloque.length;
          if (bytesEntrada > limiteEntrada) {
            fallar(new ImportacionBaseDatosError('TAMANO_EXCEDIDO', 'El contenido descomprimido supera el límite permitido.'));
          }
        });
      }
      entrada.pipe(stdin);
    });
  }

  private async limpiarTemporalesAbandonados(): Promise<void> {
    const raiz = this.directorioTemporal;
    let nombres: string[];
    try {
      nombres = await fs.promises.readdir(raiz);
    } catch {
      return;
    }
    const ahora = Date.now();
    for (const nombre of nombres) {
      if (!nombre.startsWith(PREFIJO_TEMPORAL)) continue;
      const ruta = path.join(raiz, nombre);
      try {
        const info = await fs.promises.stat(ruta);
        if (!info.isDirectory() || ahora - info.mtimeMs <= EDAD_MAXIMA_TEMPORAL_MS) continue;
        await fs.promises.rm(ruta, { recursive: true, force: true });
      } catch {
        /* temporales ajenos o ya eliminados */
      }
    }
  }

  private sanear(detalle: string): string {
    const password = this.conexion?.password ?? '';
    const sinCredencial = password.length > 0 ? detalle.split(password).join('***') : detalle;
    return sinCredencial.slice(0, DIAGNOSTICO_MAX);
  }
}
