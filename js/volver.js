/**
 * volver.js — A qué página volver después de iniciar sesión o de registrarse (?volver=).
 *
 * Ejemplo: «Pedir turno» sin sesión lleva a /login/login.html?volver=/cliente/pedir-turno.html; al
 * entrar (o al crear la cuenta) se sigue a esa página. Al cargarse, agrega ?volver= a los enlaces al
 * registro de la página, así el destino no se pierde si la persona todavía no tiene cuenta.
 *
 * Solo se aceptan direcciones de este mismo sitio: tienen que empezar con una sola "/". Así nadie
 * puede armar un enlace de login que, después de entrar, lleve a otro sitio ("//sitio-falso.com" o
 * "https://..."), que podría hacerse pasar por HuellaVet.
 */
export function destinoAnterior() {
  const volver = new URLSearchParams(window.location.search).get('volver');
  return volver && /^\/(?![\/\\])/.test(volver) ? volver : null;
}

const destino = destinoAnterior();
if (destino) {
  document.querySelectorAll('a[href^="/registros/"]').forEach((a) => {
    a.href = a.getAttribute('href').split('?')[0] + '?volver=' + encodeURIComponent(destino);
  });
}
