/**
 * pedir-turno.js — Pedir turno (cliente/pedir-turno.html), devolución del 29/11.
 *
 * El cliente elige su mascota, los motivos (las vacunas y desparasitaciones, de las que su calendario
 * tiene sin dar) y un horario libre. Los horarios los calcula Pacientes con la duración de los motivos,
 * los días y el horario que configuró la veterinaria y los turnos que ya hay (DECISIONES.md, sección 1).
 * El cliente elige primero el día (un calendario) y recién ahí se piden los horarios de ese día; o pide
 * «los turnos más próximos»: los días con horarios desde hoy, de a 7 días con «Ver más días».
 *
 * API (contrato-mascotas-turnos.md de Pacientes):
 *   GET  /api/pacientes/mascotas                              → sus mascotas
 *   GET  /api/pacientes/mascotas/{id}/calendario-sanitario    → para las vacunas
 *   GET  /api/pacientes/turnos/disponibles?desde=&dias=7&motivos=
 *   POST /api/pacientes/turnos { mascota_id, fecha, hora, motivos: [{ motivo, plan_sanitario_id? }] }
 * Todo texto de la API se inserta con el() (textContent).
 */
import { api } from './api.js';
import { exigirRol } from './auth.js';
import { el } from './ui.js';
import { MOTIVOS_TURNO, textoEstadoTurno } from './etiquetas.js';
import { textoPrecio } from './precio-turno.js';
import { diaArgentina, hoyArgentina } from './rango-fechas.js';
import { horarioDeAtencion, textoDias } from './horario.js';

// El cliente y la rescatista (los animales que tiene a cargo), con las mismas reglas (devolución del 29/11).
await exigirRol(['CLIENTE', 'RESCATISTA']);

const form = document.getElementById('form-turno');
const estado = document.getElementById('estado');
const selectMascota = form.elements.mascota_id;
const $dias = document.getElementById('dias');
const $masDias = document.getElementById('mas-dias');
const $resumen = document.getElementById('resumen');
const $aviso = document.getElementById('aviso-calendario');

const MOTIVOS_DEL_CALENDARIO = { VACUNACION: 'VACUNA', DESPARASITACION: 'DESPARASITACION' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaCorta = (f) => f.split('-').reverse().join('/');
// "2026-12-03" → "Jueves 3 de diciembre"; con año para el resumen.
const diaLargo = (f, conAnio = false) => {
  const d = new Date(f + 'T12:00:00Z');
  const texto = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}${conAnio ? ' de ' + d.getUTCFullYear() : ''}`;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

let calendario = null;          // el de la mascota elegida (para vacunas y desparasitaciones)
let elegido = null;             // { fecha, hora, precio }
let siguiente = null;           // desde dónde pedir más días
let pedido = 0;                 // para ignorar respuestas viejas
let modo = null;                // 'dia' (un día elegido) o 'proximos'; null hasta que elige
const inputDia = form.elements.dia;
inputDia.min = hoyArgentina();
inputDia.max = diaArgentina(60);   // hasta 60 días adelante (DECISIONES.md, sección 1)
const horario = horarioDeAtencion();   // para decir qué días se atiende

/* ---------- Mascota ---------- */

async function cargarMascotas() {
  try {
    const { mascotas } = await api('/api/pacientes/mascotas');
    if (mascotas.length === 0) {
      estado.replaceChildren('Primero cargá a tu mascota en ', el('a', 'Mis mascotas', { href: '/cliente/mascotas.html' }), '.');
      return;
    }
    selectMascota.replaceChildren(...mascotas.map((m) => el('option', m.nombre, { value: m.id })));
    const pedida = new URLSearchParams(location.search).get('mascota');
    if (pedida && mascotas.some((m) => String(m.id) === pedida)) selectMascota.value = pedida;
    form.hidden = false;
    await cambioDeMascota();
  } catch {
    estado.textContent = 'No se pudieron cargar tus mascotas. Probá de nuevo en un momento.';
  }
}

async function cambioDeMascota() {
  calendario = null;
  document.querySelectorAll('.lista-plan').forEach((l) => l.replaceChildren());
  try {
    calendario = await api(`/api/pacientes/mascotas/${encodeURIComponent(selectMascota.value)}/calendario-sanitario`);
  } catch {
    calendario = null;
  }
  pintarCalendario();
  buscarHorarios();
}

/* ---------- Motivos y calendario ---------- */

const motivosMarcados = () => [...form.querySelectorAll('input[name="motivo"]:checked')].map((c) => c.value);
const planMarcados = (tipo) => [...document.querySelectorAll(`#campo-${tipo} input:checked`)].map((c) => Number(c.value));

// Lo que se puede dar: en el calendario sin dar, sin una dosis anterior sin dar y sin otro turno.
function sePuedeDar(item) {
  const sinDar = calendario.eventos.filter((e) => !e.fecha_aplicada);
  const evento = sinDar.find((e) => e.plan_sanitario_id === item.id);
  if (!evento || evento.turno) return null;
  const plan = new Map(calendario.plan.map((p) => [p.id, p]));
  const anterior = sinDar.some((e) => {
    const p = plan.get(e.plan_sanitario_id);
    return p && p.aplicacion === item.aplicacion && p.orden < item.orden;
  });
  return anterior ? null : evento;
}

function pintarCalendario() {
  $aviso.replaceChildren();
  const marcados = motivosMarcados();
  const nombre = selectMascota.selectedOptions[0]?.textContent ?? 'tu mascota';
  for (const [motivo, tipo] of Object.entries(MOTIVOS_DEL_CALENDARIO)) {
    const campo = document.getElementById('campo-' + tipo);
    const lista = campo.querySelector('.lista-plan');
    campo.hidden = !marcados.includes(motivo);
    if (campo.hidden) continue;

    if (!calendario || calendario.eventos.length === 0) {
      campo.hidden = true;
      $aviso.append(el('span', `La veterinaria todavía no cargó el calendario sanitario de ${nombre}: pedí una consulta general y te lo cargan.`, { class: 'campo-error' }));
      continue;
    }
    const antes = new Set(planMarcados(tipo));
    const items = calendario.plan.filter((p) => p.tipo === tipo).map((p) => [p, sePuedeDar(p)]).filter(([, e]) => e);
    if (items.length === 0) {
      lista.replaceChildren(el('p', motivo === 'VACUNACION'
        ? `${nombre} no tiene vacunas pendientes en su calendario.`
        : `${nombre} no tiene desparasitaciones pendientes en su calendario.`, { class: 'ayuda' }));
      continue;
    }
    lista.replaceChildren(...items.map(([p, evento]) => {
      const casilla = el('input', '', { type: 'checkbox', value: p.id });
      casilla.checked = antes.has(p.id) || items.length === 1;
      casilla.addEventListener('change', buscarHorarios);
      const label = el('label', '', { class: 'casilla' });
      const cuando = evento.estado === 'VENCIDO' ? `vencida el ${fechaCorta(evento.fecha_programada)}` : `le toca el ${fechaCorta(evento.fecha_programada)}`;
      label.append(casilla, ' ' + p.nombre, el('span', `(${cuando})`, { class: 'ayuda' }));
      return label;
    }));
  }
}

// Lo que se manda: una vacunación por cada vacuna marcada. null si falta elegir algo.
function motivosParaEnviar() {
  const lista = [];
  for (const motivo of motivosMarcados()) {
    const tipo = MOTIVOS_DEL_CALENDARIO[motivo];
    if (!tipo) { lista.push({ motivo }); continue; }
    const ids = planMarcados(tipo);
    if (ids.length === 0) return null;
    lista.push(...ids.map((id) => ({ motivo, plan_sanitario_id: id })));
  }
  return lista.length ? lista : null;
}

form.querySelectorAll('input[name="motivo"]').forEach((c) => c.addEventListener('change', () => { pintarCalendario(); buscarHorarios(); }));
selectMascota.addEventListener('change', cambioDeMascota);

/* ---------- Días y horarios ---------- */

function limpiarHorarios(texto = '') {
  document.getElementById('error-horarios').hidden = true;
  $dias.replaceChildren(...(texto ? [el('p', texto, { class: 'ayuda' })] : []));
  $masDias.hidden = true;
  document.getElementById('duracion').textContent = '';
  elegido = null;
  $resumen.hidden = true;
}

// Vuelve a buscar con lo que esté elegido: el día, o los más próximos. Sin motivos, nada.
async function buscarHorarios() {
  const motivos = motivosParaEnviar();
  if (!motivos) {
    limpiarHorarios('Elegí para qué es el turno (y, si es una vacunación o desparasitación, cuál) para ver los horarios libres.');
    return;
  }
  if (modo === 'dia' && inputDia.value) {
    await horariosDelDia(inputDia.value);
  } else if (modo === 'proximos') {
    limpiarHorarios('Buscando horarios libres…');
    await pedirDias(hoyArgentina(), true);
  } else {
    limpiarHorarios('Elegí un día para ver sus horarios libres, o mirá los turnos más próximos.');
  }
}

// Los horarios de un solo día. Si ese día no se atiende o ya no queda lugar, lo dice.
async function horariosDelDia(fecha) {
  if (fecha < inputDia.min || fecha > inputDia.max) {
    limpiarHorarios(`Elegí un día entre hoy y el ${fechaCorta(inputDia.max)}.`);
    return;
  }
  limpiarHorarios('Buscando horarios libres…');
  const { dias } = await horario;
  const diaSemana = new Date(fecha + 'T12:00:00Z').getUTCDay() || 7;   // 1 = lunes … 7 = domingo
  if (dias && !dias.includes(diaSemana)) {
    limpiarHorarios(`Ese día no se atiende: los turnos son ${textoDias(dias)}. Elegí otro día.`);
    return;
  }
  // Si mientras tanto cambió el motivo o el día, esta respuesta ya no vale: no se dice nada.
  if (!(await pedirDias(fecha, true, 1))) return;
  if (!$dias.querySelector('.dia-turnos')) {
    limpiarHorarios(`No quedan horarios libres el ${diaLargo(fecha).toLowerCase()}: elegí otro día o mirá los turnos más próximos.`);
  }
  $masDias.hidden = true;
}

inputDia.addEventListener('change', () => { modo = 'dia'; buscarHorarios(); });
document.getElementById('mas-proximos').addEventListener('click', () => { modo = 'proximos'; inputDia.value = ''; buscarHorarios(); });

// Devuelve false si llegó otra búsqueda después (cambió el motivo, la vacuna o el día): la respuesta
// vieja no se pinta, así los horarios siempre son los de la duración de los motivos marcados.
async function pedirDias(desde, deCero, dias = 7) {
  const yo = ++pedido;
  const codigos = motivosParaEnviar().map((m) => m.motivo).join(',');
  try {
    const r = await api(`/api/pacientes/turnos/disponibles?desde=${desde}&dias=${dias}&motivos=${encodeURIComponent(codigos)}`);
    if (yo !== pedido) return false;
    if (deCero) $dias.replaceChildren();
    document.getElementById('duracion').textContent = `El turno dura ${r.duracion} minutos.`;
    $dias.append(...r.dias.map(dia));
    siguiente = r.siguiente;
    $masDias.hidden = !siguiente;
    if (!$dias.querySelector('.dia-turnos') && dias > 1) {
      $dias.replaceChildren(el('p', siguiente ? 'No hay horarios libres en estos días.' : 'No hay horarios libres en los próximos 60 días.', { class: 'ayuda' }));
    }
    return true;
  } catch (e) {
    if (yo !== pedido) return false;
    $dias.replaceChildren(el('p', e.datos?.error ?? 'No se pudieron cargar los horarios. Probá de nuevo en un momento.', { class: 'campo-error' }));
    return false;
  }
}

function dia({ fecha, horarios }) {
  const caja = el('div', '', { class: 'dia-turnos' });
  caja.append(el('h3', diaLargo(fecha)));
  const botones = el('div', '', { class: 'horarios' });
  botones.append(...horarios.map(({ hora, precio }) => {
    const boton = el('button', '', { type: 'button', class: 'horario', 'aria-pressed': 'false', 'aria-label': `${diaLargo(fecha)} a las ${hora}` });
    boton.append(el('span', hora));
    if (precio?.descuento) boton.append(el('small', `${precio.descuento} % off`));
    boton.addEventListener('click', () => elegir({ fecha, hora, precio }, boton));
    return boton;
  }));
  caja.append(botones);
  return caja;
}

$masDias.addEventListener('click', () => { if (siguiente) pedirDias(siguiente, false); });

/* ---------- Confirmar ---------- */

let filasDelTurno = [];   // [título, valor] del horario elegido: el resumen y, al confirmar, «¡Listo!»
const detalle = (filas) => filas.filter(([, v]) => v).flatMap(([t, v]) => [el('dt', t), el('dd', v)]);

function elegir(turno, boton) {
  elegido = turno;
  $dias.querySelectorAll('.horario').forEach((b) => b.setAttribute('aria-pressed', String(b === boton)));
  const motivos = motivosParaEnviar().map((m) => {
    if (!m.plan_sanitario_id) return MOTIVOS_TURNO[m.motivo];
    const p = calendario.plan.find((x) => x.id === m.plan_sanitario_id);
    return `${MOTIVOS_TURNO[m.motivo]}: ${p?.nombre ?? ''}`;
  });
  filasDelTurno = [
    ['Mascota', selectMascota.selectedOptions[0].textContent],
    ['Para', motivos.join(' · ')],
    ['Cuándo', `${diaLargo(turno.fecha, true)} a las ${turno.hora}`],
    ['Precio de la consulta', turno.precio ? textoPrecio(turno.precio) : ''],
  ];
  document.getElementById('detalle-turno').replaceChildren(...detalle(filasDelTurno));
  $resumen.hidden = false;
  $resumen.scrollIntoView({ block: 'nearest' });
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!elegido) return;
  const boton = document.getElementById('confirmar');
  boton.disabled = true;
  try {
    const { turno } = await api('/api/pacientes/turnos', {
      metodo: 'POST',
      cuerpo: { mascota_id: Number(selectMascota.value), fecha: elegido.fecha, hora: elegido.hora, motivos: motivosParaEnviar() },
    });
    // Confirmado: queda solo «¡Listo!» con el detalle y los dos botones.
    form.hidden = true;
    for (const id of ['titulo', 'volver', 'estado']) document.getElementById(id).hidden = true;
    // El estado es el que devolvió Pacientes: Programado, como todo turno que todavía no se atendió.
    document.getElementById('texto-listo').textContent =
      `El turno de ${turno.mascota.nombre} quedó ${textoEstadoTurno(turno.estado).toLowerCase()}. Te llega el aviso por WhatsApp.`;
    const insignia = el('dd');
    insignia.append(el('span', textoEstadoTurno(turno.estado), { class: 'insignia' }));
    document.getElementById('detalle-listo').replaceChildren(
      ...detalle(filasDelTurno.map(([t, v]) => (t === 'Cuándo' ? [t, `${diaLargo(turno.fecha, true)} a las ${turno.hora}`] : [t, v]))),
      el('dt', 'Estado'), insignia);
    document.getElementById('listo').hidden = false;
  } catch (e) {
    // 409: otro lo sacó mientras tanto; 400: alguna regla (por ejemplo, la anticipación). El aviso va
    // arriba de los horarios, que se vuelven a pedir para elegir entre los que siguen libres.
    const campos = Object.values(e.datos?.campos ?? {});
    const mensaje = campos[0] ?? e.datos?.error ?? 'No se pudo pedir el turno. Probá de nuevo.';
    await buscarHorarios();
    const $error = document.getElementById('error-horarios');
    $error.textContent = mensaje;
    $error.hidden = false;
    $error.scrollIntoView({ block: 'nearest' });
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('otro-turno').addEventListener('click', () => {
  document.getElementById('listo').hidden = true;
  for (const id of ['titulo', 'volver', 'estado']) document.getElementById(id).hidden = false;
  form.hidden = false;
  buscarHorarios();
});

cargarMascotas();
