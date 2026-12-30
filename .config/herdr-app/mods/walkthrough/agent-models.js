// sync-lib: copy of lib/agent-models.js sha256:8c48262f4727ab00c0d9d7d29750d596b392c0c47aabcd9a6f9ae25121108a80. Edit the source, then run bin/sync-lib.
// Shared by the native pickers, plan runner and the command-line adapters.
// A $name refers to one model ID. A role can also reuse a complete profile pair.
const map = (object, fn) => Object.fromEntries(Object.entries(object).map(([k, v]) => [k, fn(v)]));
export function resolveModels(config) {
  function model(key) {
    const id = typeof key === "string" && key.startsWith("$") ? config.models?.[key.slice(1)] : key;
    if (typeof id !== "string" || !/^\w[\w.[\]/:-]*$/.test(id) || id === "auto")
      throw Error("Invalid model in plan-runner.json: " + key);
    return id;
  }
  function pair(value) {
    if (!Array.isArray(value) || value.length !== 2 || !["low","medium","high","xhigh","max"].includes(value[1]))
      throw Error("Invalid model or effort in plan-runner.json: " + value);
    return [model(value[0]), value[1]];
  }
  const profiles = map(config.profiles, level => map(level, pair));
  const roles = map(config.roles ?? {}, value => {
    if (typeof value !== "string") return pair(value);
    const [level, agent] = value.split(".");
    const match = profiles[level]?.[agent];
    if (!Array.isArray(match) || value !== level + "." + agent) throw Error("Unknown profile: " + value);
    return match;
  });
  const judge = config.judge?.map(j => ({ ...j, model: pair([j.model, j.effort])[0] }));
  const prd = map(config.prd ?? {}, pair);
  const picker_models = map(config.picker_models ?? {}, list => list.map(model));
  const picker_efforts = Object.fromEntries(Object.entries(config.picker_efforts ?? {}).map(([key, levels]) => {
    if (!Array.isArray(levels) || !levels.length || levels.some(level => !["low","medium","high","xhigh"].includes(level)))
      throw Error("Invalid picker efforts for " + key);
    return [model(key), levels];
  }));
  for (const [name, [id, effort]] of Object.entries(roles)) {
    if (picker_efforts[id] && !picker_efforts[id].includes(effort))
      throw Error("Unsupported effort for " + name);
  }
  return { ...config, profiles, roles, judge, prd, picker_models, picker_efforts };
}
