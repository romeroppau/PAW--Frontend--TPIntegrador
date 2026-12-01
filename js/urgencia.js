/**
 * urgencia.js — El botón «Urgencia» de la agenda (panel/agenda.html), devolución del 29/11
 * (DECISIONES.md, sección 2).
 *
 * La veterinaria atiende sin turno: elige una mascota cargada o da de alta una nueva (con su dueño, si ya
 * tiene cuenta, o cargándolo sin activar si no), y opcionalmente la fecha y la hora (sin ellas, ahora;
 * nunca en el futuro). Al guardar se crea el turno de motivo Urgencia ya en atención y se abre la consulta.
 * Si cargó un dueño nuevo, primero le dice qué decirle para que active su cuenta.
 *
 * API:
 *   GET  /api/pacientes/mascotas?buscar=        las mascotas (con su dueño)
 *   GET  /api/clientes?buscar=                  los clientes (Backend)
 *   POST /api/clientes { nombre, email, telefono }  el dueño sin cuenta, sin activar (Backend)
 *   POST /api/pacientes/urgencias { mascota_id } o { duenio_id, mascota: {...} }, fecha?, hora?
 * Todo texto de la API se inserta con el() (textContent).
 */
import { api, debounce } from './api.js';
import { el } from './ui.js';
import { textoEspecieMascota } from './etiquetas.js';
import { hoyArgentina } from './rango-fechas.js';
import { mostrarSolo } from './vista-agenda.js';

const form = document.getElementById('form-urgencia');
const $listo = document.getElementById('urg-listo');
const selectMascota = document.getElementById('urg-mascota_id');
const selectDuenio = document.getElementById('urg-duenio_id');
const boton = document.getElementById('guardar-urgencia');
const general = document.getElementById('urg-error-general');

const tipoMascota = () => form.elements.tipo_mascota.value;
const tipoDuenio = () => form.elements.tipo_duenio.value;

/* ---------- Abrir y cerrar ---------- */

document.getElementById('nueva-urgencia').addEventListener('click', () => {
  form.reset();
  limpiarErrores();
  form.hidden = false;
  $listo.hidden = true;
  form.elements.fecha.max = hoyArgentina();
  form.elements.mascota_fecha_nacimiento.max = hoyArgentina();
  mostrarPartes();
  mostrarSolo('seccion-urgencia');
  buscarMascotas('');
  buscarClientes('');
  document.getElementById('urg-buscar-mascota').focus();
});
document.getElementById('cancelar-urgencia').addEventListener('click', () => mostrarSolo(null));

function mostrarPartes() {
  document.getElementById('urg-cargada').hidden = tipoMascota() !== 'cargada';
  document.getElementById('urg-nueva').hidden = tipoMascota() !== 'nueva';
  document.getElementById('urg-duenio-cuenta').hidden = tipoDuenio() !== 'cuenta';
  document.getElementById('urg-duenio-nuevo').hidden = tipoDuenio() !== 'nuevo';
}
form.querySelectorAll('input[type="radio"]').forEach((r) => r.addEventListener('change', mostrarPartes));

/* ---------- Buscadores ---------- */

let pedidoMascotas = 0;
async function buscarMascotas(buscar) {
  const yo = ++pedidoMascotas;
  try {
    const { mascotas } = await api('/api/pacientes/mascotas' + (buscar ? '?buscar=' + encodeURIComponent(buscar) : ''));
    if (yo !== pedidoMascotas) return;
    selectMascota.replaceChildren(el('option', mascotas.length || !buscar ? 'Elegí la mascota' : `Ninguna mascota coincide con "${buscar}"`, { value: '' }),
      ...mascotas.map((m) => el('option', `${m.nombre} (${textoEspecieMascota(m.especie)}) · ${m.duenio.nombre}`, { value: m.id })));
    if (buscar && mascotas.length === 1) selectMascota.value = String(mascotas[0].id);
  } catch {
    if (yo === pedidoMascotas) error('mascota_id', 'No se pudo cargar la lista de mascotas.');
  }
}

let pedidoClientes = 0;
async function buscarClientes(buscar) {
  const yo = ++pedidoClientes;
  try {
    const { datos } = await api('/api/clientes' + (buscar ? '?buscar=' + encodeURIComponent(buscar) : ''));
    if (yo !== pedidoClientes) return;
    selectDuenio.replaceChildren(el('option', datos.length || !buscar ? 'Elegí el dueño' : `Ningún cliente coincide con "${buscar}"`, { value: '' }),
      ...datos.map((c) => el('option', `${c.nombre} · ${c.email}${c.sin_activar ? ' (sin activar)' : ''}`, { value: c.id })));
    if (buscar && datos.length === 1) selectDuenio.value = String(datos[0].id);
  } catch {
    if (yo === pedidoClientes) error('duenio_id', 'No se pudo cargar la lista de clientes.');
  }
}

document.getElementById('urg-buscar-mascota').addEventListener('input', debounce((ev) => buscarMascotas(ev.target.value.trim().slice(0, 80)), 300));
document.getElementById('urg-buscar-cliente').addEventListener('input', debounce((ev) => buscarClientes(ev.target.value.trim().slice(0, 80)), 300));

/* ---------- Errores ---------- */

function limpiarErrores() {
  form.querySelectorAll('[id^="urg-error-"]').forEach((n) => { n.textContent = ''; });
  general.hidden = true;
}
function error(campo, mensaje) {
  const destino = document.getElementById('urg-error-' + campo);
  if (destino) destino.textContent = mensaje;
  else { general.textContent = mensaje; general.hidden = false; }
}
function errores(campos, mensaje) {
  for (const [campo, texto] of Object.entries(campos ?? {})) error(campo, texto);
  if (mensaje) { general.textContent = mensaje; general.hidden = false; }
}

/* ---------- Guardar ---------- */

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  limpiarErrores();
  boton.disabled = true;
  try {
    const cuerpo = { fecha: form.elements.fecha.value, hora: form.elements.hora.value };
    let duenioNuevo = null;

    if (tipoMascota() === 'cargada') {
      cuerpo.mascota_id = Number(selectMascota.value) || null;
    } else {
      let duenioId = Number(selectDuenio.value) || null;
      if (tipoDuenio() === 'nuevo') {
        // El dueño sin cuenta queda sin activar. Si el mail ya tiene cuenta, se usa esa.
        const datos = { nombre: form.elements.nombre.value, email: form.elements.email.value, telefono: form.elements.telefono.value };
        try {
          duenioNuevo = await api('/api/clientes', { metodo: 'POST', cuerpo: datos });
          duenioId = duenioNuevo.id;
        } catch (e) {
          if (e.estado === 409 && e.datos?.cliente) {
            duenioId = e.datos.cliente.id;
            duenioNuevo = { ...e.datos.cliente, yaTenia: true };
          } else {
            errores(e.datos?.campos, e.datos?.campos ? 'Revisá los datos del dueño.' : (e.datos?.error ?? 'No se pudo cargar el dueño.'));
            return;
          }
        }
      }
      cuerpo.duenio_id = duenioId;
      cuerpo.mascota = {
        nombre: form.elements.mascota_nombre.value, especie: form.elements.mascota_especie.value,
        raza: form.elements.mascota_raza.value, fecha_nacimiento: form.elements.mascota_fecha_nacimiento.value,
      };
    }

    const r = await api('/api/pacientes/urgencias', { metodo: 'POST', cuerpo });
    const consulta = `/panel/consulta.html?id=${r.consulta.id}`;
    // Sin dueño nuevo, a la consulta directamente. Con dueño nuevo, primero qué decirle.
    if (!duenioNuevo) {
      location.href = consulta;
      return;
    }
    const texto = duenioNuevo.yaTenia
      ? `Ese mail ya tenía cuenta (${duenioNuevo.nombre}): la mascota quedó a su nombre.`
      : `Decile a ${duenioNuevo.nombre} que entre a HuellaVet y se registre con este mismo mail (${duenioNuevo.email}) y este mismo teléfono (${duenioNuevo.telefono}): ahí va a ver a ${r.turno.mascota.nombre} y su consulta.`;
    document.getElementById('urg-texto-listo').textContent = texto;
    document.getElementById('urg-ir-consulta').href = consulta;
    form.hidden = true;
    $listo.hidden = false;
  } catch (e) {
    errores(e.datos?.campos, e.datos?.error ?? 'No se pudo cargar la urgencia.');
  } finally {
    boton.disabled = false;
  }
});
