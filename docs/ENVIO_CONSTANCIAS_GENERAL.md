# Envío masivo de constancias generales

El módulo está en `/cpanel/usuarios/envio-constancias-general`, con acceso desde Usuarios. Genera la constancia de participación general con la misma plantilla del botón individual, guarda `constancias/{folio}.pdf` y adjunta el documento en un correo por usuario. Los PDF se consultan mediante enlaces firmados; `/api/archivos/constancias/` no es un directorio público.

## Activación

La migración `20261103_cola_constancias_general` agrega tres tablas y crea la configuración pausada. No modifica usuarios, depósitos ni constancias existentes. Revisar `npx prisma migrate status` y aplicar las migraciones con `npx prisma migrate deploy` en el entorno correspondiente. Regenerar el cliente con `npx prisma generate` y desplegar el código.

La columna del folio en la tabla nueva conserva el charset y la collation de `usuarios.folio_registro`, para que la clave foránea funcione tanto en bases inicializadas con la migración histórica como en bases importadas. No altera la collation de usuarios.

`CONSTANCIAS_WORKER_ENABLED=false` es el estado seguro inicial y la ausencia de la variable también deshabilita el procesador. Preparar la cola no envía correos mientras el procesador esté deshabilitado. Para autorizar envíos reales, configurar `CONSTANCIAS_WORKER_ENABLED=true`, reiniciar el servicio Next.js y pulsar **Iniciar / continuar** en el panel. Son dos controles independientes: procesador habilitado y cola activa.

No activar durante verificaciones con datos de producción. Las pruebas de regresión sustituyen el servicio de correo; no contactan Gmail.

## Operación

La vista comienza con usuarios verificados. Permite filtrar por verificación y estado, buscar por folio, nombre o correo, seleccionar usuarios y encolar una página o todos los resultados sin envío previo en esta cola. La confirmación de encolado muestra el número de usuarios que coinciden con la búsqueda y verificación. La restricción única por folio impide crear dos trabajos para la misma persona.

Los envíos individuales anteriores no cuentan con historial en esta cola. Se muestran como **Sin encolar**; preparar un envío masivo para esas personas sí puede repetir un correo enviado antes de la incorporación del módulo.

| Estado | Significado |
| --- | --- |
| Sin encolar | No existe trabajo de envío general en esta cola. |
| En cola | Espera su turno y la disponibilidad del servicio. |
| Procesando | Un procesador reservó el trabajo; genera el PDF o está enviando. |
| Enviado | SMTP terminó y el servidor aceptó al destinatario, con respuesta satisfactoria y Message-ID. |
| Fallido | Falló la generación/almacenamiento o existe un rechazo conocido del servicio de correo. |
| Sin confirmar | Se perdió la confirmación o el proceso se interrumpió después de registrar el inicio SMTP. El mensaje podría haberse enviado. |

El panel actualiza los estados cada cinco segundos. El historial conserva destinatario, inicio, inicio SMTP, fin, estado, error, Message-ID y respuesta SMTP de cada intento. El destinatario se vuelve a leer al reservar el trabajo, por lo que se pueden corregir datos antes del envío o de un reintento.

**Reintentar seleccionados** devuelve fallidos a la cola. Para incluir envíos sin confirmar se requiere una confirmación que advierte de posibles duplicados. Revisar primero el historial y los enviados de la cuenta de Gmail. No se reintentan automáticamente fallos ni se reenvían trabajos que constan como enviados. Pausar detiene la reserva de nuevos trabajos; permite terminar el que ya está en curso.

## Límites de Gmail

La configuración inicial limita esta cola a **400 intentos SMTP por ventana móvil de 24 horas**, con **30 segundos de intervalo después de terminar cada trabajo**. El intervalo permitido es de 10 a 3600 segundos; el límite, de 1 a 1900 intentos por 24 horas. Configurar el cupo según el tipo de cuenta y reservar margen para los demás envíos.

Google documenta hasta 500 mensajes diarios para cuentas personales o de prueba y hasta 2000 para determinadas cuentas Workspace de pago. Son límites compartidos por los clientes de la cuenta, sujetos a cambios y restricciones adicionales. Esta cola cuenta todos sus intentos SMTP, incluidos rechazos y resultados sin confirmar, de forma conservadora. No conoce los mensajes enviados desde Gmail, otros módulos, otros clientes o cuentas de alertas que compartan el mismo buzón. El valor inicial deja margen, pero no garantiza disponibilidad del cupo global. Fuentes: [SMTP de Gmail](https://developers.google.com/workspace/gmail/imap/imap-smtp), [límites de Workspace](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace).

Un rechazo explícito por límite diario bloquea nuevas reservas durante 24 horas. Un rechazo por frecuencia, restricción temporal o autenticación suspende la cola al menos 10 minutos. El trabajo afectado permanece fallido para reintento manual; la cola puede continuar con otros pendientes después de la espera. La pausa manual, reinicios y cambios de configuración no eliminan el historial ni los bloqueos del proveedor.

**Enviado no demuestra recepción, ubicación en bandeja ni lectura.** SMTP confirma aceptación para procesamiento. Rebotes posteriores y confirmaciones de entrega requerirían una integración adicional con el buzón o un proveedor que ofrezca eventos de entrega.

## Persistencia y arquitectura

- `cola_constancias_general`: configuración, intervalo, bloqueo por cuota/proveedor, reserva global y actividad del procesador.
- `envios_constancias_general`: trabajo único por folio, estado actual, último destinatario, intentos, PDF, error y Message-ID.
- `intentos_constancias_general`: historial de intentos y fechas SMTP; sustenta la ventana móvil de cuota.

Presentación valida entradas y exige `requireAdmin()`. Los casos `GestionarEnvioConstanciasGeneral` y `ProcesarColaConstanciasGeneral` reciben puertos; las políticas de espera y recuperación son funciones puras del dominio. La persistencia usa `ITransactionManager` y repositorios asociados al mismo contexto transaccional. Las transacciones de base de datos no mantienen bloqueos durante PDF, almacenamiento ni SMTP.

El procesador comienza desde `instrumentation.register` en Node.js, consulta cada cinco segundos y mantiene una reserva global en MySQL con vencimiento de dos minutos y renovación cada veinte segundos. `SELECT ... FOR UPDATE` serializa las reservas entre instancias. Antes de SMTP se valida nuevamente el propietario de la reserva y se registra el intento. Un proceso que perdió la reserva no puede comenzar el envío.

Después de un reinicio, la reserva caducada se recupera: el intento pasa a fallido si SMTP aún no comenzaba, o sin confirmar si ya comenzaba. No se presupone atomicidad entre Gmail y MySQL. Si SMTP acepta y falla el guardado del resultado, el intento se recupera como sin confirmar; repetirlo requiere una decisión manual.

Este procesamiento requiere un servidor Node.js persistente, como el despliegue con systemd del proyecto. Cerrar el navegador no lo detiene. Un entorno serverless que suspenda procesos necesita un trabajador externo. El procesador omite ciclos durante el mantenimiento de importación de base de datos y se excluye de la fase de compilación.

## Verificación

`npm run test:flows` incluye regresiones de generación previa al envío, reserva perdida, fallo de PDF, confirmación SMTP, resultado ambiguo, fallo de persistencia posterior al envío, cuotas, recuperación y reintentos manuales. El adaptador SMTP se prueba con `sendMail` sustituido por una implementación simulada. Completar también TypeScript, lint, build y verificación del módulo en desarrollo con una base aislada y el procesador deshabilitado.

Verificación realizada durante la implementación:

- TypeScript y lint correctos; 77 regresiones aprobadas.
- Build con Webpack correcto, con una advertencia preexistente en `SiteVersion.tsx` sobre el import de versión. Turbopack no completó por la restricción del entorno al abrir un puerto interno; también se intentó con permisos ampliados.
- Instancia temporal independiente de MySQL 8.0.46: migraciones completas, filtros, encolado sin duplicados, tres reservas concurrentes, intervalo, cuota móvil, historial y recuperación antes/después de SMTP. Servicio de correo simulado.
- Copia temporal en desarrollo: acceso sin sesión redirigido, página administrativa 200, acciones HTTP de consulta, filtros, validación de configuración, encolado sin duplicados, historial y rechazo de reenvío de trabajos enviados. Procesador deshabilitado.
- Cero correos reales enviados. No se aplicó la migración a la base con datos reales. Se detuvieron los servicios temporales de pruebas.
