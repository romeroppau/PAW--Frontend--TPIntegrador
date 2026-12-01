// Devolución del 29/11 (DECISIONES.md, sección 1): el cliente pide su turno (cliente/pedir-turno.html)
// y lo cancela desde «Mis turnos». La API se simula con el formato de contrato-mascotas-turnos.md.
const { test, expect } = require('@playwright/test');
const { responderJson, simularSesion } = require('./ayudas');

const CLIENTE = { id: 102, nombre: 'Sofía Benítez', email: 'c@prueba.huellavet', rol: 'CLIENTE' };
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const dia = (n) => new Date(new Date(HOY + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const diaLargo = (f) => { const d = new Date(f + 'T12:00:00Z'); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };

const PLAN = [
  { id: 8, tipo: 'VACUNA', nombre: 'Triple felina (1.ª dosis)', aplicacion: 'TRIPLE_FELINA', orden: 1, se_repite_cada_meses: null, automatico: true },
  { id: 10, tipo: 'VACUNA', nombre: 'Antirrábica', aplicacion: 'ANTIRRABICA', orden: 1, se_repite_cada_meses: 12, automatico: true },
  { id: 7, tipo: 'DESPARASITACION', nombre: 'Desparasitación interna', aplicacion: 'ANTIPARASITARIO', orden: 1, se_repite_cada_meses: 3, automatico: true },
];
const evento = (id, planId, nombre, fecha, extra = {}) => ({ id, tipo: 'VACUNA', nombre, plan_sanitario_id: planId, fecha_programada: fecha, fecha_aplicada: null, en_consulta: false, turno: null, estado: 'PENDIENTE', ...extra });
const precio = (descuento = null) => ({ base: 15000, descuento, final: descuento ? 15000 * (100 - descuento) / 100 : 15000 });

async function simular(page, { eventos = [evento(50, 10, 'Antirrábica', dia(5), { estado: 'PROXIMO' })], alPedir, dias = [1, 2, 3, 4, 5, 6, 7], usuario = CLIENTE } = {}) {
  await simularSesion(page, usuario);
  await page.route('**/api/pacientes/horario', (route) => responderJson(route, { dias, apertura: '08:00', cierre: '20:00', franjas: [{ apertura: '08:00', cierre: '20:00' }] }));
  await page.route('**/api/pacientes/mascotas', (route) => responderJson(route, { mascotas: [{ id: 102, nombre: 'Michi', especie: 'GATO' }] }));
  await page.route('**/api/pacientes/mascotas/102/calendario-sanitario', (route) => responderJson(route, {
    mascota: { id: 102, nombre: 'Michi', especie: 'GATO' }, vacunas_al_dia: true, eventos, plan: PLAN,
  }));
  const consultas = [];
  await page.route(/\/api\/pacientes\/turnos\/disponibles\?/, (route) => {
    const q = new URL(route.request().url()).searchParams;
    consultas.push({ desde: q.get('desde'), motivos: q.get('motivos') });
    const duracion = q.get('motivos').split(',').reduce((s, m) => s + ({ CONSULTA: 20, VACUNACION: 15, CONTROL: 20, CASTRACION: 60 }[m] ?? 20), 0);
    if (q.get('dias') === '1') {
      // Un día elegido: el de pasado mañana no tiene lugar; los demás, dos horarios.
      const fecha = q.get('desde');
      return responderJson(route, { duracion, desde: fecha, hasta: fecha, siguiente: null, dias: fecha === dia(2) ? [] : [
        { fecha, horarios: [{ hora: '09:00', precio: precio() }, { hora: '09:20', precio: precio(15) }] },
      ] });
    }
    if (q.get('desde') === HOY) {
      return responderJson(route, { duracion, desde: HOY, hasta: dia(6), siguiente: dia(7), dias: [
        { fecha: dia(1), horarios: [{ hora: '13:20', precio: precio() }, { hora: '14:15', precio: precio() }] },
        { fecha: dia(3), horarios: [{ hora: '10:45', precio: precio(10) }] },
      ] });
    }
    return responderJson(route, { duracion, desde: q.get('desde'), hasta: dia(13), siguiente: null, dias: [
      { fecha: dia(9), horarios: [{ hora: '11:00', precio: precio() }] },
    ] });
  });
  const pedidos = [];
  await page.route('**/api/pacientes/turnos', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const cuerpo = route.request().postDataJSON();
    pedidos.push(cuerpo);
    if (alPedir) return alPedir(route, cuerpo);
    return responderJson(route, { turno: {
      id: 300, fecha: cuerpo.fecha, hora: cuerpo.hora, motivo: cuerpo.motivos[0].motivo, estado: 'PROGRAMADO',
      mascota: { id: 102, nombre: 'Michi', especie: 'GATO' }, precio: precio(),
    } }, 201);
  });
  return { consultas, pedidos };
}

test('pide un turno: motivos, la vacuna del calendario, los días con sus horarios y confirmar', async ({ page }) => {
  const { consultas, pedidos } = await simular(page);
  await page.goto('/cliente/pedir-turno.html');

  // Arranca con consulta general, sin horarios: primero hay que elegir el día o pedir los más próximos.
  await expect(page.locator('#dias')).toHaveText('Elegí un día para ver sus horarios libres, o mirá los turnos más próximos.');
  expect(consultas).toEqual([]);
  await page.getByRole('button', { name: 'Ver los turnos más próximos' }).click();
  await expect(page.locator('#duracion')).toHaveText('El turno dura 20 minutos.');
  await expect(page.locator('.dia-turnos h3')).toHaveText([diaLargo(dia(1)), diaLargo(dia(3))]);
  await expect(page.getByRole('button', { name: `${diaLargo(dia(3))} a las 10:45` })).toContainText('10 % off');

  // Vacunación: solo las que el calendario tiene sin dar (la antirrábica, que se marca sola por ser la única).
  await page.getByLabel('Vacunación').check();
  await expect(page.locator('#campo-VACUNA')).toBeVisible();
  await expect(page.locator('#campo-VACUNA .casilla')).toHaveCount(1);
  await expect(page.locator('#campo-VACUNA')).toContainText('Antirrábica');
  await expect(page.getByRole('checkbox', { name: /Antirrábica/ })).toBeChecked();
  await expect.poll(() => consultas.at(-1).motivos).toBe('CONSULTA,VACUNACION');

  // "Ver más días" pide desde donde quedó.
  await page.getByRole('button', { name: 'Ver más días' }).click();
  await expect(page.locator('.dia-turnos h3')).toHaveText([diaLargo(dia(1)), diaLargo(dia(3)), diaLargo(dia(9))]);
  await expect(page.getByRole('button', { name: 'Ver más días' })).toBeHidden();

  // Elige un horario: el resumen, y confirma.
  await page.getByRole('button', { name: `${diaLargo(dia(1))} a las 13:20` }).click();
  await expect(page.getByRole('button', { name: `${diaLargo(dia(1))} a las 13:20` })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#detalle-turno')).toContainText('Consulta · Vacunación: Antirrábica');
  await page.getByRole('button', { name: 'Confirmar turno' }).click();
  // «¡Listo!» con el detalle y el estado: Programado, como todo turno que todavía no se atendió.
  await expect(page.locator('#texto-listo')).toHaveText('El turno de Michi quedó programado. Te llega el aviso por WhatsApp.');
  await expect(page.locator('#detalle-listo')).toContainText('Consulta · Vacunación: Antirrábica');
  await expect(page.locator('#detalle-listo')).toContainText(`${diaLargo(dia(1))} de `);
  await expect(page.locator('#detalle-listo dd .insignia')).toHaveText('Programado');
  await expect(page.locator('#titulo')).toBeHidden();
  expect(pedidos).toEqual([{ mascota_id: 102, fecha: dia(1), hora: '13:20', motivos: [{ motivo: 'CONSULTA' }, { motivo: 'VACUNACION', plan_sanitario_id: 10 }] }]);
});

test('elige el día en el calendario y recién ahí ve sus horarios; si no hay lugar o no se atiende, lo dice', async ({ page }) => {
  const { consultas, pedidos } = await simular(page, { dias: [1, 2, 3, 4, 5, 6] });
  await page.goto('/cliente/pedir-turno.html');
  await expect(page.getByLabel('¿Qué día?')).toHaveAttribute('min', HOY);

  await page.getByLabel('¿Qué día?').fill(dia(1));
  await expect(page.locator('.dia-turnos h3')).toHaveText([diaLargo(dia(1))]);
  await expect(page.getByRole('button', { name: `${diaLargo(dia(1))} a las 09:20` })).toContainText('15 % off');
  expect(consultas.at(-1)).toEqual({ desde: dia(1), motivos: 'CONSULTA' });
  await expect(page.getByRole('button', { name: 'Ver más días' })).toBeHidden();

  // Pasado mañana no quedan horarios.
  await page.getByLabel('¿Qué día?').fill(dia(2));
  await expect(page.locator('#dias')).toContainText('No quedan horarios libres el ');
  await expect(page.locator('#dias')).toContainText('elegí otro día o mirá los turnos más próximos.');

  // El próximo domingo no se atiende (de lunes a sábado): ni se piden horarios.
  const domingo = [...Array(8).keys()].map((n) => dia(n + 1)).find((f) => new Date(f + 'T12:00:00Z').getUTCDay() === 0);
  const antes = consultas.length;
  await page.getByLabel('¿Qué día?').fill(domingo);
  await expect(page.locator('#dias')).toHaveText('Ese día no se atiende: los turnos son de lunes a sábado. Elegí otro día.');
  expect(consultas.length).toBe(antes);

  // Vuelve a un día con lugar y pide el turno.
  await page.getByLabel('¿Qué día?').fill(dia(1));
  await page.getByRole('button', { name: `${diaLargo(dia(1))} a las 09:00` }).click();
  await page.getByRole('button', { name: 'Confirmar turno' }).click();
  await expect(page.locator('#listo')).toBeVisible();
  expect(pedidos.at(-1)).toMatchObject({ fecha: dia(1), hora: '09:00' });
});

test('los horarios son siempre los de los motivos marcados: una respuesta vieja no se pinta', async ({ page }) => {
  const { pedidos } = await simular(page);
  // Los horarios de la consulta sola tardan; los de consulta + castración (80 minutos) llegan enseguida.
  await page.route(/\/api\/pacientes\/turnos\/disponibles\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('motivos') === 'CONSULTA') {
      await new Promise((r) => setTimeout(r, 800));
      return responderJson(route, { duracion: 20, desde: q.get('desde'), hasta: q.get('desde'), siguiente: null, dias: [] });
    }
    return responderJson(route, { duracion: 80, desde: q.get('desde'), hasta: q.get('desde'), siguiente: null, dias: [
      { fecha: q.get('desde'), horarios: [{ hora: '09:00', precio: precio() }] },
    ] });
  });
  await page.goto('/cliente/pedir-turno.html');
  await page.getByLabel('¿Qué día?').fill(dia(1));
  await page.getByLabel('Castración').check();
  await expect(page.locator('#duracion')).toHaveText('El turno dura 80 minutos.');
  await page.waitForTimeout(1000);   // llega la respuesta vieja (la de la consulta sola)
  await expect(page.locator('#duracion')).toHaveText('El turno dura 80 minutos.');
  await expect(page.locator('#dias')).not.toContainText('No quedan horarios');
  await page.getByRole('button', { name: `${diaLargo(dia(1))} a las 09:00` }).click();
  await page.getByRole('button', { name: 'Confirmar turno' }).click();
  await expect(page.locator('#listo')).toBeVisible();
  expect(pedidos.at(-1).motivos).toEqual([{ motivo: 'CONSULTA' }, { motivo: 'CASTRACION' }]);
});

test('sin calendario cargado, no se puede pedir una vacuna', async ({ page }) => {
  await simular(page, { eventos: [] });
  await page.goto('/cliente/pedir-turno.html');
  await page.getByLabel('Vacunación').check();
  await expect(page.locator('#aviso-calendario')).toHaveText('La veterinaria todavía no cargó el calendario sanitario de Michi: pedí una consulta general y te lo cargan.');
  await expect(page.locator('#campo-VACUNA')).toBeHidden();
});

test('si otro sacó el horario mientras tanto, avisa arriba y vuelve a mostrar los libres', async ({ page }) => {
  const { consultas } = await simular(page, {
    alPedir: (route) => responderJson(route, { error: 'Ese horario ya no está libre: elegí otro', campos: { hora: 'Ese horario ya no está libre: elegí otro' } }, 409),
  });
  await page.goto('/cliente/pedir-turno.html');
  await page.getByRole('button', { name: 'Ver los turnos más próximos' }).click();
  await page.getByRole('button', { name: `${diaLargo(dia(1))} a las 14:15` }).click();
  const antes = consultas.length;
  await page.getByRole('button', { name: 'Confirmar turno' }).click();
  await expect(page.locator('#error-horarios')).toHaveText('Ese horario ya no está libre: elegí otro');
  expect(consultas.length).toBeGreaterThan(antes);
  await expect(page.locator('#resumen')).toBeHidden();
});

test('mis turnos: cancela un turno programado; si falta poco, dice por qué; el chequeo no se cancela', async ({ page }) => {
  await simularSesion(page, CLIENTE);
  const turno = (id, motivo, fecha) => ({
    id, fecha, hora: '10:00', motivo, estado: 'PROGRAMADO', mascota: { id: 102, nombre: 'Michi', especie: 'GATO' },
    duenio: { id: 102, nombre: 'Sofía Benítez', telefono: null }, veterinario: { id: 101, nombre: 'Vet' }, consulta_id: null, precio: null,
  });
  let turnos = [turno(1, 'CONSULTA', dia(4)), turno(2, 'CONSULTA', dia(0)), turno(3, 'CHEQUEO_ADOPCION', dia(6))];
  await page.route('**/api/pacientes/turnos', (route) => responderJson(route, { turnos }));
  await page.route('**/api/adopciones/mis-postulaciones', (route) => responderJson(route, { postulaciones: [] }));
  const cancelados = [];
  await page.route(/\/api\/pacientes\/turnos\/\d+\/cancelar$/, (route) => {
    const id = Number(route.request().url().match(/turnos\/(\d+)\//)[1]);
    cancelados.push(id);
    if (id === 2) return responderJson(route, { error: 'Falta menos de 3 horas para el turno: para cancelarlo, avisale a la veterinaria por WhatsApp', campos: {} }, 409);
    turnos = turnos.map((t) => (t.id === id ? { ...t, estado: 'CANCELADO' } : t));
    return responderJson(route, { turno: turnos.find((t) => t.id === id) });
  });

  await page.goto('/cliente/turnos.html');
  await expect(page.getByRole('link', { name: 'Pedir turno' }).first()).toHaveAttribute('href', '/cliente/pedir-turno.html');
  await expect(page.locator('tr[data-id="3"]').getByRole('button')).toHaveCount(0);

  await page.locator('tr[data-id="2"]').getByRole('button', { name: /Cancelar/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar el turno' }).click();
  await expect(page.locator('tr[data-id="2"]')).toContainText('Falta menos de 3 horas para el turno');

  await page.locator('tr[data-id="1"]').getByRole('button', { name: /Cancelar/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar el turno' }).click();
  await expect(page.locator('#estado')).toContainText('Cancelaste el turno de Michi');
  await expect(page.locator('#filas-proximos tr[data-id="1"]')).toHaveCount(0);
  expect(cancelados).toEqual([2, 1]);
});

// Devolución del 29/11: la rescatista también pide turno por la web, para los animales que tiene a cargo.
test('la rescatista pide turno para un animal a su cargo, y «Volver a mi panel» va a su panel', async ({ page }) => {
  const RESCATISTA = { id: 104, nombre: 'Paula Herrera', email: 'r@prueba.huellavet', rol: 'RESCATISTA' };
  const { pedidos } = await simular(page, { usuario: RESCATISTA });
  await page.goto('/cliente/pedir-turno.html');
  await expect(page.getByRole('heading', { name: 'Pedir turno' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Volver a mi panel/ })).toHaveAttribute('href', '/paneles/panel-rescatista.html');
  await expect(page.locator('#menu a[href="/cliente/pedir-turno.html"]')).toHaveCount(1);

  await page.getByLabel('¿Qué día?').fill(dia(1));
  await page.getByRole('button', { name: `${diaLargo(dia(1))} a las 09:00` }).click();
  await page.getByRole('button', { name: 'Confirmar turno' }).click();
  await expect(page.locator('#texto-listo')).toHaveText('El turno de Michi quedó programado. Te llega el aviso por WhatsApp.');
  expect(pedidos.at(-1)).toMatchObject({ mascota_id: 102, fecha: dia(1), hora: '09:00' });
});
