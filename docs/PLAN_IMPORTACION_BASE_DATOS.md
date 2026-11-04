# Plan de implementación — Importar base de datos

**Fecha:** 29.10.2026  
**Estado:** implementado.  
**Objetivo:** permitir que un administrador reemplace la base de datos MySQL completa por un respaldo `.sql` o `.sql.gz` desde `/cpanel/configuracion`, con limpieza previa, mantenimiento y recuperación ante fallos.

## 1. Alcance

Incluye:

- Botón **Importar base de datos** junto al de descarga.
- Aceptación de `.sql` y `.sql.gz`, detección por *magic bytes*.
- Validación previa del archivo sin tocar la base.
- Limpieza de vistas, tablas, rutinas y eventos.
- Restauración con el cliente oficial `mysql`.
- Modo mantenimiento mientras la base no es consistente.
- Verificación posterior y reinicio del pool de Prisma.

No incluye:

- Archivos de `storage/` (comprobantes y constancias).
- Snapshots automáticos: el respaldo previo es manual con el botón de descarga.
- Importación programada, historial de respaldos o restauración selectiva por tablas.
- Cambios en el modelo Prisma o migraciones.

## 2. Flujo

```text
ImportarBaseDatosClient
  → POST /api/admin/base-datos/importar (excluido del matcher de proxy)
  → requireAdmin() (o JWT si hay mantenimiento y falta `accesos`)
  → ImportarBaseDatos
  → IImportacionBaseDatosService
  ← MysqlImportacionBaseDatosService
       temporal privado 0700 / archivos 0600
       recibir con límites y detección gzip
       analizar: cabecera, base, tablas, cierre, sentencias prohibidas
       activar mantenimiento
       enumerar objetos → limpiar → importar → verificar
       reiniciar pool → retirar mantenimiento → limpiar temporales
```

## 3. Archivos

| Archivo | Responsabilidad |
|---------|-----------------|
| `src/core/errors/ImportacionBaseDatosError.ts` | Motivos tipados y mensajes en español. |
| `src/application/dtos/ImportacionBaseDatosDTO.ts` | Resumen de la importación. |
| `src/application/ports/IImportacionBaseDatosService.ts` | Contrato de entrada, cancelación y resultado. |
| `src/application/use-cases/ImportarBaseDatos.ts` | Delegación pura en el puerto. |
| `src/infrastructure/services/database/MysqlImportacionBaseDatosService.ts` | Recepción, validación, limpieza, restauración y verificación. |
| `src/infrastructure/services/database/MysqlConexion.ts` | Conexión y archivo de opciones compartidos con la exportación. |
| `src/infrastructure/database/OperacionBaseDatos.ts` | Bloqueo compartido exportación/importación. |
| `src/infrastructure/database/client.ts` | `reiniciarClientePrisma()` tras la restauración. |
| `src/infrastructure/config/importacion.ts` | Opciones y getter del contenedor. |
| `src/shared/maintenance/estadoMantenimiento.ts` | Marca persistente `storage/.aniei-bd-mantenimiento.json`. |
| `src/app/api/admin/base-datos/importar/route.ts` | Guard, origen, cuerpo binario, errores HTTP. |
| `src/app/cpanel/configuracion/ImportarBaseDatosClient.tsx` | Confirmación, progreso, resultado y cierre de sesión. |
| `src/proxy.ts` | Mantenimiento y exclusión de la ruta de importación del buffer de cuerpo. |
| `scripts/verificar-flujos.mjs` | Regresiones del adaptador, bloqueo y ruta. |

## 4. Decisiones

- **Ambos formatos:** `.sql` y `.sql.gz`. No se acepta `.zip`.
- **Base destino:** la de `DATABASE_URL`, sin cambios desde el navegador. El respaldo debe declarar la misma base; `--one-database` evita desviar sentencias.
- **Limpieza explícita:** no basta con los `DROP TABLE` del dump; se eliminan también objetos que no aparezcan en el archivo.
- **Sin `--force`:** un error SQL detiene la importación.
- **`--binary-mode`:** evita comandos de cliente como `\!`.
- **Sin matar la importación por cancelación del navegador:** una vez iniciada, continúa en el servidor. Solo se cancela durante la subida.
- **Fallo a mitad:** el mantenimiento permanece activo y el ADMIN puede reintentar desde Configuración.
- **Sin backup automático:** decisión del proyecto; la mitigación es el respaldo manual previo y la validación previa.

## 5. Verificación

Regresiones automatizadas:

```bash
npm run test:flows
```

Cubren:

- Delegación del caso de uso.
- Argumentos de `mysql` y del guion de limpieza.
- Importación `.sql` y `.sql.gz` con binario simulado.
- Rechazo de otra base, archivo incompleto, sin tablas, sentencias prohibidas y gzip truncado.
- Límites de tamaño declarados y durante la recepción.
- Bloqueo compartido y concurrencia.
- Mantenimiento activo tras un fallo.
- Guard, origen, multipart, cuerpo ausente, éxito y mapeo de errores HTTP.

Prueba manual recomendada en una base de desarrollo:

1. Exportar con el botón actual.
2. Importar el `.sql.gz`.
3. Comparar conteos de tablas, `_prisma_migrations`, `folios_contador` y valores con acentos/fechas.
4. Iniciar sesión con un acceso del respaldo.
5. Forzar un archivo inválido y comprobar que no se modifica la base.
6. Interrumpir una importación y comprobar el mantenimiento y el reintento.

Controles del repositorio:

```bash
npx tsc --noEmit
npm run lint
npm run test:flows
npm run build
```
