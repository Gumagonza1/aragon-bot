// ⚙️ PARÁMETROS DE GENERACIÓN QUE GEMINI SIGUE ACEPTANDO
//
// Aviso de Google (oct-2026), para los modelos que vienen:
// - `thinkingBudget` ya no se traduce a `thinkingLevel`: responde 400 INVALID_ARGUMENT.
// - `temperature`, `topP` y `topK` responden error. Desde gemini-3.6-flash ya se
//   ignoraban (el modelo usa sus valores por defecto), así que quitarlos no cambia
//   nada en los 3.x.
//
// Por eso el bot no manda ninguno de los cuatro. El único control que queda es
// `thinkingLevel`, que solo existe de Gemini 3 en adelante: mandárselo a un 2.5
// también da 400 ("Thinking level is not supported for this model"). Se decide por
// la generación que dice el nombre del modelo, nunca comparando contra el .env.

const GENERACION_CON_THINKING_LEVEL = 3;
const NIVEL_RAZONAMIENTO = 'low';

function admiteThinkingLevel(modelo) {
  const generacion = /^gemini-(\d+)(?:[.-]|$)/.exec(String(modelo || ''));
  return Boolean(generacion) && Number(generacion[1]) >= GENERACION_CON_THINKING_LEVEL;
}

// Un 2.5 no recibe nada: razona por su cuenta (1-2 s más y unos cientos de tokens
// de pensamiento), pero sin parámetros que Google ya dio de baja.
function thinkingConfigPara(modelo, nivel = NIVEL_RAZONAMIENTO) {
  return admiteThinkingLevel(modelo) ? { thinkingLevel: nivel } : undefined;
}

module.exports = {
  admiteThinkingLevel,
  thinkingConfigPara,
  NIVEL_RAZONAMIENTO,
};
