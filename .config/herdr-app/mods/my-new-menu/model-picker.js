// sync-lib: copy of lib/model-picker.js sha256:e5e7368ff2df92de99bb246e68d8219e7908835df124649cfbcef60091db7f84. Edit the source, then run bin/sync-lib.
// One instance per popup. Nothing here writes a plan, an agent setting or a later launch.
import { appHome, home, readTextFile, exec, notify } from "herdr";
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";

const LEVELS = ["light", "standard", "deep"];
const EFFORTS = ["low", "medium", "high", "xhigh"];
const agentOf = (key) => key.replace(/-direct$/, "");
const supported = (key) => ["codex", "claude", "kiro", "copilot", "pi"].includes(agentOf(key));
const valid = (model, effort) => typeof model === "string" && /^\w[\w.[\]/:-]*$/.test(model) && EFFORTS.includes(effort);

// Only replace model options. In particular keep permission flags and Copilot's final -i.
export function withModel(key, argv, { model, effort } = {}) {
  const agent = agentOf(key);
  if (!supported(key) || (model === undefined && effort === undefined)) return argv;
  if (!valid(model, effort)) throw new Error("Invalid model or effort for " + agent);
  const codex = agent === "codex";
  const flag = ({ pi: "--thinking", copilot: "--reasoning-effort" })[agent] ?? "--effort";
  const flags = codex ? ["-m", model, "-c", 'model_reasoning_effort="' + effort + '"'] : ["--model", model, flag, effort];
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === "--model" || (codex ? word === "-m" : word === flag)) { i++; continue; }
    if (word.startsWith("--model=") || (!codex && word.startsWith(flag + "="))) continue;
    if (codex && ["-c", "--config"].includes(word) && /^(model|model_reasoning_effort)\s*=/.test(argv[i + 1])) { i++; continue; }
    if (codex && /^--config=(model|model_reasoning_effort)\s*=/.test(word)) continue;
    out.push(word);
  }
  if (codex && !out.includes("--no-daemon")) out.push("--no-daemon");
  out.splice(agent === "copilot" && out.at(-1) === "-i" ? -1 : out.length, 0, ...flags);
  return out;
}

// The runner's Pi profiles are paid fallbacks. Start with the target machine's local Pi model.
async function localPi(on) {
  const root = on ? (await exec("sh", ["-c", 'printf %s "$HOME"'], { on })).stdout : home();
  const settings = JSON.parse(await readTextFile(root + "/.pi/agent/settings.json", { on }) ?? "{}");
  if (/^llamacpp\d*$/.test(settings.defaultProvider) && valid(settings.defaultModel, "medium"))
    return settings.defaultProvider + "/" + settings.defaultModel;
  return null;
}

export class ModelPicker {
  constructor(resolveModels, cx, on, { profile = "standard", agent } = {}, includePi = true) {
    this.profile = profile === "local" ? "light" : profile;
    this.agent = agent;
    this.overrides = new Map();
    cx.spawn(async (cx) => {
      try {
        const config = resolveModels(JSON.parse(await readTextFile(appHome() + "/plan-runner.json")));
        if (!config?.profiles?.[this.profile]) throw new Error("Check profiles in plan-runner.json");
        this.profiles = config.profiles;
        this.extra = config.picker_models;
        this.efforts = config.picker_efforts;
        if (!includePi) { cx.notify(); return; }
        this.localEffort = config.local?.effort ?? "medium";
        cx.notify();
        this.local = await localPi(on);
      } catch (e) {
        this.failed = true;
        notify({ title: "Cannot read agent models", body: String(e.message ?? e), level: "error" });
      }
      cx.notify();
    });
  }

  value(key) {
    if (this.overrides.has(key)) return this.overrides.get(key);
    const agent = agentOf(key);
    if (agent === this.agent?.agent) return { model: this.agent.model, effort: this.agent.effort };
    if (agent === "pi") return valid(this.local, this.localEffort) ? { model: this.local, effort: this.localEffort } : null;
    const pair = this.profiles?.[this.profile]?.[agent];
    return Array.isArray(pair) && valid(...pair) ? { model: pair[0], effort: pair[1] } : null;
  }

  ready(key) { return !supported(key) || Boolean(this.value(key)); }

  effortsFor(key, model) {
    return this.efforts?.[model] ?? (agentOf(key) === "kiro" ? ["high", "xhigh"] : EFFORTS);
  }

  options(key, field) {
    const agent = agentOf(key);
    if (field === "effort") return this.effortsFor(key, this.value(key)?.model);
    const models = LEVELS.map((level) => this.profiles?.[level]?.[agent]?.[0]);
    const extra = this.extra?.[agent];
    if (Array.isArray(extra)) models.splice(agent === "codex" ? 1 : models.length, 0, ...extra);
    if (agent === "pi") models.unshift(this.local);
    if (agent === this.agent?.agent) models.push(this.agent.model);
    return [...new Set(models.filter((name) => valid(name, "medium")))];
  }

  cycle(key, field) {
    const value = this.value(key);
    if (!value && !(key === "pi" && field === "model" && this.local === null)) return;
    const options = this.options(key, field);
    if (!options.length) return;
    const next = options[(options.indexOf(value?.[field]) + 1) % options.length];
    const updated = { ...(value ?? { effort: "medium" }), [field]: next };
    const allowed = this.effortsFor(key, updated.model);
    const effort = allowed.find(e => EFFORTS.indexOf(e) >= EFFORTS.indexOf(updated.effort)) ?? allowed.at(-1);
    this.overrides.set(key, { ...updated, effort });
  }

  controls(key, t, disabled, focus) {
    if (!supported(key)) return [];
    const value = this.value(key) ?? (key === "pi" && this.local === null && this.options(key, "model").length
      ? { model: "Choose OpenRouter model", effort: "medium" } : null);
    if (!value) {
      const loading = !this.failed && (!this.profiles || (key === "pi" && this.local === undefined));
      return [div().text_color(t.dim).text_size(11).child(loading ? "Loading models…" : "No model configured")];
    }
    return ["model", "effort"].map((field) => {
      const label = value[field], options = this.options(key, field);
      const short = label.replace(/^llamacpp\d*\/[^/]+\//, "").replace(/^openrouter\/anthropic\//, "OpenRouter / ");
      return h_flex().id("pick-" + key + "-" + field).flex_none().w(field === "model" ? 205 : 68).h(22)
        .items_center().justify_center().rounded(4).border_1().border_color(t.border).bg(t.raised)
        .text_size(11).text_color(t.foreground).tooltip(label + "\nClick to change " + field + " · " + options.join(", "))
        .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.border_color(t.accent)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (disabled) return;
          focus?.();
          this.cycle(key, field);
          cx.notify();
        }).child(div().min_w(0).truncate().child(short));
    });
  }
}
