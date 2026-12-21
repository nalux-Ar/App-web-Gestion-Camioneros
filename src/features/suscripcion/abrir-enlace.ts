/**
 * Abre un enlace (ya validado) en ESTA misma pestaña. En un archivo aparte para que las pruebas lo reemplacen: jsdom no sabe navegar.
 * Mercado Pago pide volver a Elan, y en el celular una pestaña nueva se pierde: por eso no se usa `target="_blank"`.
 */
export function abrirEnLaMismaPestana(enlace: string): void {
  window.location.assign(enlace);
}
