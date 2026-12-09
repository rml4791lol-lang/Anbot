// A table read that sees only the keys the table holds itself. Ids that come from outside
// (a request body, a tool argument, a name a model gives) go through this, so "__proto__"
// and other inherited names read as "not there" instead of returning Object.prototype.

export const own = (table, key) => (table != null && Object.hasOwn(table, key) ? table[key] : undefined)
