/**
 * horario-portada.js — El horario de atención de la portada (index.html, "¿Dónde nos encontramos?").
 *
 * Son las horas que configura la veterinaria (GET /api/pacientes/horario, público), las mismas que
 * usan los turnos y "Contactanos" de los paneles: una franja o dos (horario cortado). Si no se pueden
 * leer, queda lo del HTML.
 */
import { horarioDeAtencion, textoDias, textoHorario } from './horario.js';

const horario = await horarioDeAtencion();
document.getElementById('horario-texto').textContent = textoHorario(horario);
// Los días que se atiende (Configuración, devolución del 29/11).
const $dias = document.getElementById('horario-dias');
if ($dias) $dias.textContent = textoDias(horario.dias);
