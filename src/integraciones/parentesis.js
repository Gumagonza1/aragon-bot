// 🧩 LO QUE VA ENTRE PARÉNTESIS EN UN RENGLÓN DEL PEDIDO
//
// Ahí viaja todo lo que la cocina tiene que saber: la pieza del combo, la
// carne, la verdura, la bolsa aparte, las tortillas doradas. La IA a veces
// anida paréntesis:
//
//   - 2 Combo aniversario (Planchada y taco, mixto (asada y adobada), con todo,
//     en diferente bolsa, 1 tortilla dorada cada uno, cebolla curtida)
//
// La regex /\(([^)]+)\)/ se detenía en el primer ")" y lo que seguía no llegaba
// al ticket: la nota del #4751 (25-sep-2026) quedó en "Planchada y taco, mixto
// asada y adobada", sin la bolsa aparte, las tortillas ni la cebolla curtida.

/**
 * Los grupos entre paréntesis de primer nivel, con los de adentro aplanados.
 *
 *   "Combo (a, b (c y d), e) (f)"  →  ["a, b c y d, e", "f"]
 *
 * Un paréntesis que nunca se cierra llega hasta el final del renglón: es mejor
 * mandar de más a la cocina que perder una instrucción.
 *
 * @param {string} texto  un renglón del pedido
 * @returns {string[]}
 */
function gruposEntreParentesis(texto) {
    const grupos = [];
    let nivel = 0;
    let actual = '';
    for (const c of String(texto || '')) {
        if (c === '(') {
            nivel++;
        } else if (c === ')') {
            if (nivel === 0) continue;   // ")" suelto: no abre ni cierra nada
            nivel--;
            if (nivel === 0) {
                grupos.push(actual);
                actual = '';
            }
        } else if (nivel > 0) {
            actual += c;
        }
    }
    if (nivel > 0) grupos.push(actual);
    return grupos.map(g => g.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

module.exports = { gruposEntreParentesis };
