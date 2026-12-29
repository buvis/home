// The one test harness for mods: stand-ins for the host modules and a fake element tree.
// A mod cannot run outside Herdr, so a test installs the host, sets what the host answers
// in `globalThis.__herdr`, then imports the real mod code.
//
//   import { installHost, expand, textOf } from "../tests/harness.mjs";
//   globalThis.__herdr = { theme: () => ({}), ... };   // each name a mod imports from "herdr"
//   const host = installHost({ kit: { Popover: ... } }); // before the first mod import
//   const { default: View } = await import("../mods/x/main.js");
//   host.deregister();                                    // optional: later imports load as usual
//
// "herdr" exports every name that a mod imports, and each call goes to `globalThis.__herdr[name]`.
// "gpui-kit" and "gpui-base" export `globalThis.__kit[name]`: the defaults below, else an element
// factory. A local import of a module that was loaded with `?case=<x>` loads fresh with the same query.
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const MODS = new URL("../mods/", import.meta.url);
const HOSTS = ["herdr", "gpui-kit", "gpui-base"];

// Every name that the top-level files of every mod import from a host module.
function scanNames() {
  const names = { herdr: new Set(), kit: new Set() };
  for (const dir of readdirSync(MODS, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const file of readdirSync(new URL(`${dir.name}/`, MODS)).filter((f) => f.endsWith(".js"))) {
      const text = readFileSync(new URL(`${dir.name}/${file}`, MODS), "utf8");
      for (const [, list, host] of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(herdr|gpui-kit|gpui-base)"/g)) {
        for (const item of list.split(",")) {
          const name = item.trim().split(/\s+/)[0];
          if (name) names[host === "herdr" ? "herdr" : "kit"].add(name);
        }
      }
    }
  }
  return names;
}

export const NODE = Symbol("node");

// A plain element: every builder call is recorded in `calls`, `child` and `children` fill `kids`,
// `on_*` handlers sit in `on`, and `when(cond, then)` runs `then`. The host's `when` drops a third argument
// without a word, so an else branch here is an error.
export function element(kind, extra = {}) {
  const node = { kind, ...extra, kids: [], on: {}, calls: [] };
  const proxy = new Proxy(node, {
    get(target, name) {
      if (name === NODE) return target;
      if (typeof name === "symbol" || name === "then") return undefined;
      return (...args) => {
        if (name === "child") target.kids.push(args[0]);
        else if (name === "children") target.kids.push(...Array.from(args[0] ?? []));
        else if (name === "when") {
          if (args.length > 2) throw new Error("when() of the host has no else branch");
          return args[0] ? args[1](proxy) : proxy;
        }
        else if (name.startsWith("on_")) target.on[name] = args.at(-1);
        else target.calls.push([name, args]);
        return proxy;
      };
    },
  });
  return proxy;
}

// A name with no default: callable, and every method on it, builds an element.
const anyElement = (name) => new Proxy(function () {}, {
  apply: (_t, _this, args) => element(name, { args }),
  get: (_t, key) => (key === "then" || typeof key === "symbol" ? undefined : (...args) => element(`${name}.${String(key)}`, { args })),
});

const inputState = ({ value } = {}) => ({
  text: value ?? "", handlers: {},
  value() { return this.text; }, set_value(v) { this.text = v; },
  focus() {}, blur() {}, set_selected_range() {},
  on(name, fn) { this.handlers[name] = fn; },
  fire(name, cx) { return this.handlers[name]?.({}, cx); },
});

const defaults = () => ({
  View: class View {},
  div: () => element("div"),
  v_flex: () => element("v_flex"),
  h_flex: () => element("h_flex"),
  svg: (path) => element("svg", { path }),
  image: (path) => element("image", { path }),
  Input: { new: (state) => element("input", { state }) },
  InputState: { new: inputState },
  ScrollHandle: { new: () => ({
    scroll_to_item() {}, viewport_size: () => ({ width: 0, height: 0 }),
    content_size: () => ({ width: 0, height: 0 }), offset: () => ({ x: 0, y: 0 }),
  }) },
});

export function installHost({ kit = {}, herdr } = {}) {
  const names = scanNames();
  const given = { ...defaults(), ...kit };
  globalThis.__kit = Object.fromEntries([...names.kit, ...Object.keys(given)].map((name) => [name, given[name] ?? anyElement(name)]));
  if (herdr) globalThis.__herdr = herdr;
  const sources = {
    herdr: [...names.herdr].map((n) => `export const ${n} = (...a) => globalThis.__herdr.${n}(...a);`).join("\n"),
    kit: [...names.kit].map((n) => `export const ${n} = globalThis.__kit.${n};`).join("\n"),
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (HOSTS.includes(specifier)) {
        const source = specifier === "herdr" ? sources.herdr : sources.kit;
        return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
      }
      const resolved = next(specifier, context);
      const query = context.parentURL?.startsWith("file:") ? new URL(context.parentURL).search : "";
      if (query.startsWith("?case=") && specifier.startsWith(".") && resolved.url.startsWith("file:")) {
        return { ...resolved, url: `${resolved.url.split("?")[0]}${query}` };
      }
      return resolved;
    },
  });
  return { deregister: () => hooks.deregister() };
}

export const TASK_ERRORS = [];
// Every native callback gets its own cx. Spawned bodies run at once; each timer fires once.
export function makeCx() {
  const spawn = (body) => {
    Promise.resolve().then(() => body(makeCx())).catch((e) => TASK_ERRORS.push(e));
    return { cancel() {} };
  };
  return {
    notify() {}, stop_propagation() {}, propagate() {}, bind_keys: () => 0, open_url() {},
    spawn,
    sleep: async () => {},
    timer: { every: (_ms, handler) => spawn(handler), after: (_ms, handler) => spawn(handler) },
    focus_handle: () => ({ focus() {}, is_focused: () => false }),
    theme: () => ({}),
    new(Class, props) { const view = new Class(props); view.init?.(props, makeCx()); return { [NODE]: { view } }; },
  };
}

// Expand a rendered value into plain nodes, rendering nested views.
export function expand(value) {
  if (value == null || value === false) return null;
  if (typeof value !== "object" && typeof value !== "function") return String(value);
  const node = value[NODE];
  if (!node) return String(value);
  if (node.view) return expand(node.view.render(makeCx()));
  return { ...node, kids: node.kids.map(expand).filter((k) => k !== null) };
}

export const textOf = (n) => (n == null ? "" : typeof n === "string" ? n : n.kids.map(textOf).join(" "));
export const walk = (n, out = []) => {
  if (n && typeof n === "object") { out.push(n); n.kids.forEach((k) => walk(k, out)); }
  return out;
};
export const norm = (n) => textOf(n).replace(/\s+/g, " ").trim();
export const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
export const hasSpinner = (n) => walk(n).some((k) => k.path === "mods/workspace-chrome/spinner.svg");
