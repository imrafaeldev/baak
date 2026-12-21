// Check the translated catalog sections used by the initial user journey.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "@babel/parser";

const source = readFileSync(new URL("../src/i18n.ts", import.meta.url), "utf8");
const tree = parse(source, { sourceType: "module", plugins: ["typescript"] });
const sections = new Set(["app", "nav", "ui", "errors", "projects", "home", "search", "config"]);
const original = new Map();
const english = new Map();

function unwrap(node) {
  return node?.type === "TSAsExpression" ? unwrap(node.expression) : node;
}

function key(property) {
  return property.key.name ?? property.key.value;
}

function leaves(node, path, result) {
  node = unwrap(node);
  if (node.type === "ObjectExpression") {
    for (const property of node.properties) leaves(property.value, `${path}.${key(property)}`, result);
  } else {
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
    }
    result.set(path, parameters);
  }
}

function visit(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "VariableDeclarator" && node.id.name === "T") {
    for (const property of unwrap(node.init).properties) {
      if (sections.has(key(property))) leaves(property.value, key(property), original);
    }
  }
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression" &&
      node.callee.object.name === "Object" && node.callee.property.name === "assign") {
    const target = source.slice(node.arguments[0].start, node.arguments[0].end);
    if (target.startsWith("T.") && sections.has(target.split(".")[1])) {
      leaves(node.arguments[1], target.slice(2), english);
    }
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") visit(value);
  }
}

visit(tree);
assert.ok(original.size > 0, "Portuguese catalog was not found");
const missing = [...original.keys()].filter((path) => !english.has(path));
const extra = [...english.keys()].filter((path) => !original.has(path));
const arity = [...original.keys()].filter((path) => english.has(path) && JSON.stringify(original.get(path)) !== JSON.stringify(english.get(path)));
assert.deepEqual({ missing, extra, arity }, { missing: [], extra: [], arity: [] });
console.log(`Catalog parity passed for ${original.size} initial-journey entries`);
