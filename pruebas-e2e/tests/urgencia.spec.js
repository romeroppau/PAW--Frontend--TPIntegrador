// Devolución del 29/11 (DECISIONES.md, sección 2): el botón «Urgencia» de la agenda. Con un formulario
// abierto se ve solo el formulario; «Nuevo turno» ya no ofrece el motivo Urgencia. La API se simula con
// el formato del contrato de Pacientes (POST /api/pacientes/urgencias) y de Backend (POST /api/clientes).
const { test, expect } = require('@playwright/test');
const { responderJson, simularSesion } = require('./ayudas');

const VETERINARIO = { id: 101, nombre: 'Vet', email: 'v@prueba.huellavet', rol: 'VETERINARIO' };
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());

const urg = (page) => page.locator('#seccion-urgencia');

async function simular(page, { alCrearCliente } = {}) {
  await simularSesion(page, VETERINARIO);
  await page.route(/\/api\/pacientes\/turnos\?fecha=/, (route) => responderJson(route, { fecha: HOY, turnos: [] }));
  await page.route(/\/api\/pacientes\/mascotas(\?.*)?$/, (route) => responderJson(route, { mascotas: [
    { id: 101, nombre: 'Firulais', especie: 'PERRO', duenio: { id: 102, nombre: 'Sofía Benítez' } },
  ] }));
  const clientes = [];
  await page.route(/\/api\/clientes(\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      const cuerpo = route.request().postDataJSON();
      clientes.push(cuerpo);
      if (alCrearCliente) return alCrearCliente(route, cuerpo);
      return responderJson(route, { id: 120, ...cuerpo, rol: 'CLIENTE', sin_activar: true }, 201);
    }
    return responderJson(route, { datos: [{ id: 102, nombre: 'Sofía Benítez', email: 'c@prueba.huellavet', sin_activar: false }] });
  });
  const urgencias = [];
  await page.route('**/api/pacientes/urgencias', (route) => {
    const cuerpo = route.request().postDataJSON();
    urgencias.push(cuerpo);
    if (cuerpo.fecha && cuerpo.fecha > HOY) {
      return responderJson(route, { error: 'Revisá los datos', campos: { fecha: 'La urgencia no puede ser en el futuro' } }, 400);
    }
    const nombre = cuerpo.mascota?.nombre ?? 'Firulais';
    return responderJson(route, {
      turno: { id: 500, motivo: 'URGENCIA', estado: 'EN_ATENCION', mascota: { id: 130, nombre } },
      consulta: { id: 77 },
    }, 201);
  });
  await page.route('**/panel/consulta.html*', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Consulta</h1>' }));
  return { clientes, urgencias };
}

test('con «Nuevo turno» o «Urgencia» abiertos se ve solo el formulario; «Nuevo turno» no ofrece Urgencia', async ({ page }) => {
  await simular(page);
  await page.goto('/panel/agenda.html');
  await expect(page.locator('#vista-agenda')).toBeVisible();

  await page.getByRole('button', { name: 'Nuevo turno' }).click();
  await expect(page.locator('#seccion-turno')).toBeVisible();
  await expect(page.locator('#vista-agenda')).toBeHidden();
  await expect(page.locator('#seccion-turno input[value="URGENCIA"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Urgencia', exact: true }).click();
  await expect(page.locator('#seccion-urgencia')).toBeVisible();
  await expect(page.locator('#seccion-turno')).toBeHidden();
  await expect(page.locator('#vista-agenda')).toBeHidden();

  await page.locator('#cancelar-urgencia').click();
  await expect(page.locator('#seccion-urgencia')).toBeHidden();
  await expect(page.locator('#vista-agenda')).toBeVisible();
});

test('urgencia de una mascota cargada, sin fecha ni hora: va derecho a la consulta', async ({ page }) => {
  const { urgencias } = await simular(page);
  await page.goto('/panel/agenda.html');
  await page.getByRole('button', { name: 'Urgencia', exact: true }).click();
  await expect(urg(page).getByLabel('Fecha (opcional)')).toHaveAttribute('max', HOY);
  await urg(page).getByLabel('Mascota', { exact: true }).selectOption('101');
  await page.getByRole('button', { name: 'Atender la urgencia' }).click();
  await page.waitForURL('**/panel/consulta.html?id=77');
  expect(urgencias).toEqual([{ fecha: '', hora: '', mascota_id: 101 }]);
});

test('urgencia de una mascota nueva con un dueño sin cuenta: dice qué decirle y lleva a la consulta', async ({ page }) => {
  const { clientes, urgencias } = await simular(page);
  await page.goto('/panel/agenda.html');
  await page.getByRole('button', { name: 'Urgencia', exact: true }).click();
  await urg(page).getByLabel('No está cargada').check();
  await urg(page).getByLabel('Nombre de la mascota').fill('Toby');
  await urg(page).getByLabel('Especie').selectOption('PERRO');
  await urg(page).getByLabel('No tiene cuenta').check();
  await urg(page).getByLabel('Nombre y apellido').fill('Juan Pérez');
  await urg(page).getByLabel('Mail', { exact: true }).fill('juan@ejemplo.com');
  await urg(page).getByLabel('Teléfono', { exact: true }).fill('2323555555');
  await page.getByRole('button', { name: 'Atender la urgencia' }).click();

  await expect(page.locator('#urg-texto-listo')).toHaveText(
    'Decile a Juan Pérez que entre a HuellaVet y se registre con este mismo mail (juan@ejemplo.com) y este mismo teléfono (2323555555): ahí va a ver a Toby y su consulta.');
  await expect(page.locator('#urg-ir-consulta')).toHaveAttribute('href', '/panel/consulta.html?id=77');
  expect(clientes).toEqual([{ nombre: 'Juan Pérez', email: 'juan@ejemplo.com', telefono: '2323555555' }]);
  expect(urgencias[0]).toMatchObject({ duenio_id: 120, mascota: { nombre: 'Toby', especie: 'PERRO' } });
});

test('una fecha futura se rechaza y el error queda en el campo', async ({ page }) => {
  await simular(page);
  await page.goto('/panel/agenda.html');
  await page.getByRole('button', { name: 'Urgencia', exact: true }).click();
  await urg(page).getByLabel('Mascota', { exact: true }).selectOption('101');
  // El calendario no deja elegirla (max = hoy), pero si se escribe igual, la API la rechaza.
  await page.locator('#urg-fecha').evaluate((i) => { i.removeAttribute('max'); i.value = '2099-01-01'; });
  await page.getByRole('button', { name: 'Atender la urgencia' }).click();
  await expect(page.locator('#urg-error-fecha')).toHaveText('La urgencia no puede ser en el futuro');
  await expect(page).toHaveURL(/agenda\.html/);
});
