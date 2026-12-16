const bridge = window.AstrBotPluginView;
const output = document.getElementById("output");
const subs = document.getElementById("subs");
const audit = document.getElementById("audit");
const kindSelect = document.getElementById("kind");

const context = await bridge.ready();
output.textContent = `已连接：${context.plugin_name || "astrbot_plugin_eveman"}\n`;

const configData = await bridge.apiGet("config");
const config = configData.config || {};
for (const input of document.querySelectorAll("input[data-key]")) {
  const value = config[input.dataset.key];
  if (value !== undefined && value !== null) input.value = String(value);
}
for (const [key, label] of Object.entries(configData.kinds || {})) {
  const option = document.createElement("option");
  option.value = key;
  option.textContent = label;
  kindSelect.appendChild(option);
}

async function refresh() {
  subs.textContent = JSON.stringify(await bridge.apiGet("subscriptions"), null, 2);
  audit.textContent = JSON.stringify(await bridge.apiGet("audit"), null, 2);
}
await refresh();

document.getElementById("save").addEventListener("click", async () => {
  const payload = {};
  for (const input of document.querySelectorAll("input[data-key]")) {
    const key = input.dataset.key;
    const raw = input.value;
    payload[key] = ["number", "int"].includes(typeof config[key]) || input.type === "number"
      ? Number(raw)
      : raw;
  }
  const result = await bridge.apiPost("config", payload);
  output.textContent = JSON.stringify(result, null, 2);
});

document.getElementById("preview").addEventListener("click", async () => {
  const result = await bridge.apiPost("preview", { kind: kindSelect.value });
  output.textContent = result.text || JSON.stringify(result, null, 2);
});

document.getElementById("refresh").addEventListener("click", refresh);
