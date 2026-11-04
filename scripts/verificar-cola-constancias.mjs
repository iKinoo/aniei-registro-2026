import assert from 'node:assert/strict';
import { test } from 'node:test';

export async function verificarColaConstancias(load) {
  const { ProcesarColaConstanciasGeneral } = load('@/application/use-cases/ProcesarColaConstanciasGeneral');
  const { GestionarEnvioConstanciasGeneral } = load('@/application/use-cases/GestionarEnvioConstanciasGeneral');
  const { EnvioCorreoError } = load('@/core/errors/EnvioCorreoError');
  const { evaluarEsperaConstancias, resultadoConstanciaInterrumpida } = load('@/core/services/PoliticaColaConstancias');
  const { PrismaColaConstanciasRepository } = load('@/infrastructure/repositories/PrismaColaConstanciasRepository');
  const { NodemailerEmailService } = load('@/infrastructure/services/email/NodemailerEmailService');
  const trabajo = { id: 1, folioRegistro: 'ANI26-0001', destinatario: 'prueba@example.com', nombre: 'Persona de Prueba', numeroIntento: 1, token: 'prueba' };

  function escenario(opciones = {}) {
    const eventos = [];
    let resultado;
    const repositorio = {
      bloquearControl: async () => eventos.push('bloquear'),
      reclamar: async () => trabajo,
      iniciarSmtp: async () => { eventos.push('inicio-smtp'); return opciones.vigente !== false; },
      finalizar: async (_, datos) => {
        eventos.push('finalizar');
        if (opciones.falloPersistencia) throw new Error('BD');
        resultado = datos;
      },
    };
    const caso = new ProcesarColaConstanciasGeneral(
      { run: async fn => fn({ colaConstanciasRepo: repositorio }) },
      { generarConstancia: async () => { eventos.push('pdf'); if (opciones.falloPdf) throw new Error('PDF'); return new Uint8Array([1, 2]); } },
      { subir: async ruta => { assert.equal(ruta, 'constancias/ANI26-0001.pdf'); eventos.push('guardar'); } },
      { enviarGeneral: async () => {
        eventos.push('correo');
        assert.equal(resultado, undefined);
        if (opciones.errorCorreo) throw opciones.errorCorreo;
        return { mensajeId: 'mensaje-prueba', respuestaSmtp: '250 OK' };
      } },
      { uuid: () => 'prueba' },
    );
    return { caso, eventos, resultado: () => resultado };
  }

  await test('La cola genera y guarda el PDF antes de enviar y confirma solo al terminar SMTP', async () => {
    const prueba = escenario();
    await prueba.caso.procesar(trabajo);
    assert.deepEqual(prueba.eventos, ['pdf', 'guardar', 'bloquear', 'inicio-smtp', 'correo', 'bloquear', 'finalizar']);
    assert.deepEqual(prueba.resultado(), { estado: 'ENVIADO', mensajeId: 'mensaje-prueba', respuestaSmtp: '250 OK' });
  });

  await test('Un fallo de PDF termina fallido sin contactar al servicio de correo', async () => {
    const prueba = escenario({ falloPdf: true });
    await prueba.caso.procesar(trabajo);
    assert.equal(prueba.resultado().estado, 'FALLIDO');
    assert.ok(!prueba.eventos.includes('correo'));
    assert.ok(!prueba.eventos.includes('inicio-smtp'));
  });

  await test('Un proceso que perdió la reserva no puede enviar el correo', async () => {
    const prueba = escenario({ vigente: false });
    await prueba.caso.procesar(trabajo);
    assert.ok(!prueba.eventos.includes('correo'));
    assert.equal(prueba.resultado(), undefined);
  });

  await test('Un resultado SMTP ambiguo queda sin confirmar y no se reintenta automáticamente', async () => {
    const prueba = escenario({ errorCorreo: new Error('socket cerrado') });
    await prueba.caso.procesar(trabajo);
    assert.equal(prueba.resultado().estado, 'INCIERTO');
    assert.equal(prueba.eventos.filter(evento => evento === 'correo').length, 1);
    assert.equal(prueba.resultado().bloquearSegundos, undefined);
  });

  await test('Un rechazo SMTP por cuota suspende la cola durante 24 horas o 10 minutos según el límite', async () => {
    for (const [tipo, segundos] of [['LIMITE_DIARIO', 86400], ['LIMITE_TEMPORAL', 600]]) {
      const prueba = escenario({ errorCorreo: new EnvioCorreoError('Límite de prueba', tipo) });
      await prueba.caso.procesar(trabajo);
      assert.equal(prueba.resultado().estado, 'FALLIDO');
      assert.equal(prueba.resultado().bloquearSegundos, segundos);
    }
  });

  await test('Un fallo de persistencia posterior a SMTP propaga el error sin convertirlo en rechazo ni reenviar', async () => {
    const prueba = escenario({ falloPersistencia: true });
    await assert.rejects(prueba.caso.procesar(trabajo), /BD/);
    assert.equal(prueba.eventos.filter(evento => evento === 'correo').length, 1);
    assert.equal(prueba.eventos.filter(evento => evento === 'finalizar').length, 1);
  });

  await test('El límite usa una ventana móvil de 24 horas y respeta pausa e intervalo', () => {
    const ahora = new Date('2026-11-03T10:00:00Z');
    const base = { ahora, pausada: false, bloqueadaHasta: null, siguienteEnvio: null, limiteDiario: 2, iniciosSmtpRecientes: [] };
    assert.equal(evaluarEsperaConstancias(base).disponible, true);
    assert.equal(evaluarEsperaConstancias({ ...base, pausada: true }).disponible, false);
    assert.equal(evaluarEsperaConstancias({ ...base, siguienteEnvio: new Date(ahora.getTime() + 1) }).disponible, false);
    assert.equal(evaluarEsperaConstancias({ ...base, bloqueadaHasta: new Date(ahora.getTime() + 1) }).disponible, false);
    const antiguos = [new Date('2026-11-02T09:00:00Z')];
    assert.equal(evaluarEsperaConstancias({ ...base, iniciosSmtpRecientes: antiguos }).disponible, true);
    const decision = evaluarEsperaConstancias({ ...base, iniciosSmtpRecientes: [new Date('2026-11-02T12:00:00Z'), new Date('2026-11-03T09:00:00Z'), ...antiguos] });
    assert.equal(decision.disponible, false);
    assert.equal(decision.cuotaHasta.toISOString(), '2026-11-03T12:00:00.001Z');
    assert.equal(resultadoConstanciaInterrumpida(null).estado, 'FALLIDO');
    assert.equal(resultadoConstanciaInterrumpida(ahora).estado, 'INCIERTO');
  });

  await test('Encolar usuarios y solicitar reintentos adquiere el bloqueo transaccional', async () => {
    const eventos = [];
    const caso = new GestionarEnvioConstanciasGeneral({}, { run: async fn => fn({ colaConstanciasRepo: {
      bloquearControl: async () => eventos.push('bloquear'),
      encolar: async (...argumentos) => { eventos.push(['encolar', ...argumentos]); return 2; },
      reintentar: async (...argumentos) => { eventos.push(['reintentar', ...argumentos]); return 1; },
    } }) });
    const filtros = { estado: 'SIN_ENCOLAR', verificacion: 'VERIFICADOS', busqueda: '', pagina: 1 };
    assert.equal(await caso.encolar(filtros, null, 'ANI26-9999'), 2);
    assert.equal(await caso.reintentar(['ANI26-0001'], 'ANI26-9999', false), 1);
    assert.deepEqual(eventos, ['bloquear', ['encolar', filtros, null, 'ANI26-9999'], 'bloquear', ['reintentar', ['ANI26-0001'], 'ANI26-9999', false]]);
  });

  await test('El reintento conserva el historial y omite enviados, pendientes e inciertos sin confirmación', async () => {
    let consulta;
    const actualizaciones = [];
    const repo = new PrismaColaConstanciasRepository({
      $queryRaw: async () => [{ ahora: new Date('2026-11-03') }],
      envios_constancias_general: {
        findMany: async argumentos => { consulta = argumentos; return [{ id_envio: 1, usuarios: { correo: 'corregido@example.com' } }]; },
        update: async argumentos => actualizaciones.push(argumentos),
      },
    });
    assert.equal(await repo.reintentar(['ANI26-0001'], 'ANI26-9999', false), 1);
    assert.deepEqual(consulta.where.estado.in, ['FALLIDO']);
    assert.equal(actualizaciones[0].data.destinatario, 'corregido@example.com');
    assert.equal(actualizaciones[0].data.estado, 'PENDIENTE');
    assert.equal('intentos' in actualizaciones[0].data, false);
    await repo.reintentar(['ANI26-0001'], 'ANI26-9999', true);
    assert.deepEqual(consulta.where.estado.in, ['FALLIDO', 'INCIERTO']);
  });

  await test('El adaptador exige aceptación del destinatario, respuesta SMTP y Message-ID', async () => {
    const servicio = new NodemailerEmailService('simulado@example.com', 'simulado', 'simulado@example.com');
    const enviar = respuesta => {
      servicio.transporter = { sendMail: async () => respuesta };
      return servicio.enviarGeneral('prueba@example.com', new Uint8Array([1]), 'ANI26-0001');
    };
    const correcto = { accepted: ['prueba@example.com'], rejected: [], pending: [], messageId: 'id-simulado', response: '250 OK' };
    assert.deepEqual(await enviar(correcto), { mensajeId: 'id-simulado', respuestaSmtp: '250 OK' });
    for (const cambio of [{ accepted: [] }, { messageId: '' }, { pending: ['prueba@example.com'] }, { response: 'esperando' }]) {
      await assert.rejects(enviar({ ...correcto, ...cambio }), error => error.tipo === 'INCIERTO');
    }
    await assert.rejects(enviar({ ...correcto, rejected: ['prueba@example.com'] }), error => error.tipo === 'RECHAZADO');
    servicio.transporter = { sendMail: async () => { throw Object.assign(new Error('simulado'), { response: '550 5.4.5 Daily user sending limit exceeded', responseCode: 550 }); } };
    await assert.rejects(servicio.enviarGeneral('prueba@example.com', new Uint8Array([1]), 'ANI26-0001'), error => error.tipo === 'LIMITE_DIARIO');
    servicio.transporter = { sendMail: async () => { throw Object.assign(new Error('simulado'), { code: 'ETIMEDOUT' }); } };
    await assert.rejects(servicio.enviarGeneral('prueba@example.com', new Uint8Array([1]), 'ANI26-0001'), error => error.tipo === 'INCIERTO');
  });
}
