const $ = id => document.getElementById(id);
const diagrams = JSON.parse($("layer-data").textContent);
const sizes = new Set(diagrams.map(d => d.slug));
const roles = [
  ["actor", "Actor"], ["critic", "Critic"], ["shared_encoder", "Shared"], ["next_obs_prediction", "NOP"]
];
const format = n => n.toLocaleString("en-US");
let current;

for (const slug of sizes) {
  const label = slug.replace(/-(\d+)L$/, " · $1 layers");
  $("size").add(new Option(label, slug));
}
$("size").parentElement.hidden = !sizes.size;

// The original gallery stored the full scale name and variant in the fragment.
export function selection(models) {
  const url = new URL(location.href);
  if (url.hash.includes("/") || /%2f/i.test(url.hash)) {
    let legacy = "";
    try { legacy = decodeURIComponent(url.hash.slice(1)); } catch { /* Invalid bookmark. */ }
    const [scale, variant] = legacy.split("/");
    const slug = scale.split(" ")[0];
    if (sizes.has(slug) && models.some(m => m.key === variant)) {
      url.searchParams.set("variant", variant);
      url.searchParams.set("size", slug);
    }
    url.hash = "layers";
    history.replaceState(null, "", url);
  }
  const size = url.searchParams.get("size");
  $("size").value = sizes.has(size) ? size : "5M-2L";
  const key = url.searchParams.get("variant");
  return models.some(m => m.key === key) ? key : "mat_qcx";
}

export function updateLayers(variant) {
  const data = diagrams.find(d => d.variant === variant && d.slug === $("size").value);
  const link = $("architecture-count");
  link.hidden = !data;
  $("layer-unavailable").hidden = Boolean(data);
  $("layer-figure").hidden = $("layer-files").hidden = !data;
  if (!data) return;
  const total = format(data.main_parameters + data.nop_parameters) + " parameters";
  link.textContent = total + " on WallEasy →";
  if ($("layer-view").hidden || data === current) return;
  current = data;
  const base = "/policy-diagrams/" + data.slug + "/" + variant;
  $("total").textContent = total + " on WallEasy";
  $("breakdown").replaceChildren(...roles.map(([role, label]) => {
    const item = document.createElement("div");
    item.className = role;
    const count = document.createElement("strong");
    count.textContent = format(data.role_parameters[role]);
    item.append(label, count);
    return item;
  }));
  $("layer-svg").href = base + ".svg";
  $("layer-dot").href = base + ".dot";
  $("layer-mermaid").href = base + ".mmd";
  const image = $("layer-image");
  image.alt = variant + " · " + data.slug + " layers and parameter counts on WallEasy";
  image.width = data.width;
  image.height = data.height;
  image.src = $("layer-svg").href;
}

const panel = $("layer-scroll");
const large = $("layer-large");
let factor = 1;
function zoom(next) {
  const x = (panel.scrollLeft + panel.clientWidth / 2) / factor;
  const y = (panel.scrollTop + panel.clientHeight / 2) / factor;
  const fit = panel.clientWidth / current.width;
  factor = Math.min(2, Math.max(Math.min(fit, 1), next));
  large.width = Math.round(current.width * factor);
  large.height = Math.round(current.height * factor);
  $("zoom-actual").textContent = Math.round(factor * 100) + "%";
  $("zoom-in").disabled = factor >= 2;
  $("zoom-out").disabled = factor <= fit;
  panel.scrollTo(x * factor - panel.clientWidth / 2, y * factor - panel.clientHeight / 2);
}
function openDiagram() {
  $("layer-name").textContent = current.variant + " · " + current.slug;
  large.src = $("layer-image").src;
  large.alt = $("layer-image").alt;
  $("layer-dialog").showModal();
  zoom(1);
  panel.scrollTo(0,0);
}
$("layer-preview").onclick = $("expand-layers").onclick = openDiagram;
$("close-layers").onclick = () => $("layer-dialog").close();
$("zoom-in").onclick = () => zoom(factor * 1.25);
$("zoom-out").onclick = () => zoom(factor / 1.25);
$("zoom-actual").onclick = () => zoom(1);
$("zoom-fit").onclick = () => zoom(panel.clientWidth / current.width);

panel.onpointerdown = e => {
  if (e.pointerType !== "mouse" || e.button !== 0 || e.target !== large) return;
  panel.setPointerCapture(e.pointerId);
  const x = panel.scrollLeft + e.clientX, y = panel.scrollTop + e.clientY;
  panel.onpointermove = move => panel.scrollTo(x - move.clientX, y - move.clientY);
};
panel.onlostpointercapture = () => { panel.onpointermove = null; };
