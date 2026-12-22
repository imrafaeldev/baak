// Check that every Portuguese interface text has an English counterpart with the same placeholders.
//
// The Portuguese catalog is `T` in src/i18n.ts plus the API value label maps (STATUS_LABEL and friends).
// English overrides are the `Object.assign(T.<section>, …)` and `Object.assign(<MAP>, …)` calls in
// src/i18n.ts and src/i18n/en.ts. Every leaf must exist on both sides, and functions must use the same
// parameters, so a translation never drops a value the Portuguese text shows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "@babel/parser";

const files = ["../src/i18n.ts", "../src/i18n/en.ts"].map((path) => {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  return { source, tree: parse(source, { sourceType: "module", plugins: ["typescript"] }) };
});
const MAPS = new Set(["STATUS_LABEL", "NODE_TYPE_LABEL", "RELATION_LABEL", "RELATION_INVERSE_LABEL", "SOURCE_KIND_LABEL", "ROLE_LABEL", "HISTORY_LABEL", "SUSPICION_LABEL", "OPERATION_LABEL", "NATURE_LABEL", "DIRECTION_LABEL"]);
const original = new Map();
const english = new Map();

function unwrap(node) {
  return node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression" ? unwrap(node.expression) : node;
}

function key(property) {
  return property.key.name ?? String(property.key.value);
}

function leaves(node, path, result) {
  node = unwrap(node);
  if (node.type === "ObjectExpression") {
    for (const property of node.properties) leaves(property.value, `${path}.${key(property)}`, result);
    return;
  }
  let parameters = null;
  if (node.type === "ArrowFunctionExpression") {
    const used = new Set();
    function collect(current) {
      if (!current || typeof current !== "object") return;
      if (current.type === "Identifier") used.add(current.name);
      for (const value of Object.values(current)) {
        if (Array.isArray(value)) value.forEach(collect);
        else if (value && typeof value === "object") collect(value);
      }
    }
    collect(node.body);
    parameters = node.params.map((parameter) => {
      const binding = parameter.type === "AssignmentPattern" ? parameter.left : parameter;
      assert.equal(binding.type, "Identifier", `Unsupported parameter in ${path}`);
      return used.has(binding.name);
    });
  } else if (node.type === "ArrayExpression") {
    // Pairs such as [value, label]: keep the shape so a row is never dropped.
    parameters = node.elements.map((element) => (element?.type === "ArrayExpression" ? element.elements.length : 1));
  }
  result.set(path, parameters);
}

function visit(node, source) {
  if (!node || typeof node !== "object") return;
  if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
    if (node.id.name === "T") {
      for (const property of unwrap(node.init).properties) leaves(property.value, key(property), original);
    } else if (MAPS.has(node.id.name)) {
      leaves(node.init, node.id.name, original);
    }
  }
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression" &&
      node.callee.object.name === "Object" && node.callee.property.name === "assign") {
    const target = source.slice(node.arguments[0].start, node.arguments[0].end);
    if (target.startsWith("T.")) leaves(node.arguments[1], target.slice(2), english);
    else if (MAPS.has(target)) leaves(node.arguments[1], target, english);
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => visit(child, source));
    else if (value && typeof value === "object") visit(value, source);
  }
}

for (const { tree, source } of files) visit(tree, source);
assert.ok(original.size > 0, "Portuguese catalog was not found");
const missing = [...original.keys()].filter((path) => !english.has(path));
const extra = [...english.keys()].filter((path) => !original.has(path));
const arity = [...original.keys()].filter((path) => english.has(path) && JSON.stringify(original.get(path)) !== JSON.stringify(english.get(path)));
assert.deepEqual({ missing, extra, arity }, { missing: [], extra: [], arity: [] });
console.log(`Catalog parity passed for ${original.size} entries (all screens and API labels)`);
