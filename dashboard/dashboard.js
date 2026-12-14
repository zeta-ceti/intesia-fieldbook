"use strict";

const $ = id => document.getElementById(id);
const data = JSON.parse($("fieldbook-data").textContent);
const records = new Map(data.records.map(item => [item.id, item]));
const nodes = new Map();
const caption = {intent: "意図を含む", successor: "後継関係", inherits: "判断の引継ぎ", shared: "出典の共有"};
const directed = edge => edge.kind === "successor" || edge.kind === "inherits";
const outcomes = {adopted: "採用", declined: "不採用", deferred: "見送り"};
const formatDate = new Intl.DateTimeFormat("ja-JP", {dateStyle: "medium", timeStyle: "short"});
const shownDate = value => value ? formatDate.format(new Date(value)) : "日時不明";
const tabs = [...document.querySelectorAll('[role="tab"]')];
const graph = $("graph");
const camera = {mode: "2d", yaw: 25, pitch: -15, x: 0, y: 0, zoom: 1};
const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
let motion = !motionPreference.matches;
let visible = [];
let visibleNodes = new Map();
let visibleEdges = new Map();
let neighbors = new Map();
let selection = null;
let currentView = "records";
let drag = null;
let nodeLayers = new Map();
let edgeLayers = new Map();
let listPage = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function action(text, handler, className = "detail-action") {
  const button = el("button", text, className);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function tags(record) {
  const box = el("span", null, "tags");
  const type = record.subtype || "分類なし";
  box.append(el("span", type, "tag tag-" + type));
  if (record.next) box.append(el("span", "後継あり", "tag tag-past"));
  return box;
}

function dateLabel(value) {
  const node = el(value ? "time" : "span", shownDate(value), "muted");
  if (value) node.dateTime = value;
  return node;
}

function localDay(value) {
  if (!value) return "";
  const date = new Date(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, "0")).join("-");
}

function metric(label, value) {
  const box = el("div");
  box.append(el("dt", label), el("dd", value.toLocaleString()));
  $("metrics").append(box);
}

for (const record of records.values()) {
  nodes.set(record.id, {id: record.id, kind: "cdr", record, text: record.title});
  for (const intent of record.intents) {
    nodes.set(intent.id, {...intent, kind: "intent", record});
  }
}

const edges = data.edges.map((edge, index) => ({...edge, id: "edge-" + index}));
$("project").textContent = data.project;
$("snapshot").append("生成日時 ", dateLabel(data.at));
metric("CDR", records.size);
metric("後継あり", data.records.filter(r => r.next).length);
metric("意図", nodes.size - records.size);
metric("出典を共有する組", edges.filter(edge => edge.kind === "shared").length);

function showView(name) {
  currentView = name;
  document.querySelector(".workbench").dataset.view = name;
  document.querySelector(".inspector").hidden = name === "timeline";
  for (const tab of tabs) {
    const active = tab.id === "tab-" + name;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute("aria-controls")).hidden = !active;
  }
  if (name === "graph") projectGraph();
  if (name === "timeline") timeline.render(visible, visibleEdges);
}

function selectItem(item) {
  if (!visibleNodes.has(item) && !visibleEdges.has(item)) return;
  selection = item;
  if (currentView === "records") {
    const id = visibleNodes.get(item)?.record.id;
    const index = orderedList().findIndex(record => record.id === id);
    if (index >= 0 && Math.floor(index / pageSize()) !== listPage) {
      listPage = Math.floor(index / pageSize());
      renderList();
    }
  }
  updateSelection();
  renderDetail();
  if (matchMedia("(max-width: 56rem)").matches) {
    $("detail-label").scrollIntoView({block: "start", behavior: "instant"});
  }
}

function updateSelection() {
  document.querySelectorAll("[data-selection]").forEach(button => {
    button.setAttribute("aria-current", button.dataset.selection === selection);
  });
  for (const [id, layer] of [...nodeLayers, ...edgeLayers]) {
    layer.group.classList.toggle("selected", id === selection);
    layer.group.setAttribute("aria-pressed", id === selection);
  }
}

function linkedButton(title, id, className) {
  const button = action(title, () => selectItem(id), className);
  button.dataset.selection = id;
  return button;
}

const pageSize = () => Number($("page-size").value);
const orderedList = () => [...visible.filter(r => r.at).reverse(), ...visible.filter(r => !r.at)];

function renderList() {
  const list = $("record-list");
  const previousFocus = document.activeElement;
  list.replaceChildren();
  list.scrollTop = 0;
  const ordered = orderedList();
  const pages = Math.ceil(ordered.length / pageSize());
  listPage = Math.max(0, Math.min(listPage, pages - 1));
  const first = listPage * pageSize();
  for (const record of ordered.slice(first, first + pageSize())) {
    const button = linkedButton(null, record.id, "record-button");
    button.append(el("strong", record.title), tags(record), dateLabel(record.at));
    list.append(button);
  }
  if (!visible.length) list.append(el("p", "該当するCDRがありません。", "empty"));
  $("page-status").value = pages ? `${listPage + 1} / ${pages}ページ` : "0ページ";
  $("prev-page").disabled = listPage === 0;
  $("next-page").disabled = listPage + 1 >= pages;
  if (previousFocus?.disabled && previousFocus.closest(".pagination")) {
    const fallback = previousFocus === $("next-page") ? $("prev-page") : $("next-page");
    (fallback.disabled ? $("page-size") : fallback).focus();
  }
}

function changePage(change) {
  listPage += change;
  renderList();
  const first = $("record-list").querySelector("[data-selection]");
  selection = first?.dataset.selection ?? null;
  updateSelection();
  renderDetail();
}

function heading(group, title, text) {
  group.append(el("h4", title));
  if (text) group.append(el("p", text, "muted"));
}

function citation(group, field) {
  const fieldGroup = el("div", null, "field-group");
  fieldGroup.append(el("strong", field.field), el("blockquote", field.value), el("p", field.source, "muted"));
  group.append(fieldGroup);
}

function recordLink(group, id, name) {
  if (!records.has(id)) return;
  if (visibleNodes.has(id)) group.append(linkedButton(name + "　" + records.get(id).title, id));
  else group.append(el("p", name + "　" + records.get(id).title + "（絞り込み対象外）", "muted"));
}

function renderRecord(group, record) {
  $("detail-kind").textContent = "CDR";
  group.append(tags(record), el("h3", record.title), dateLabel(record.at));
  group.append(el("p", (outcomes[record.outcome] || record.outcome) + " ／ " + record.topic, "muted"));
  const headings = ["判断の根拠発言", "理由", "適用条件"];
  const intro = record.markdown.split(/^## /m)[0].split("\n\n").slice(2).join("\n\n");
  if (intro) {
    heading(group, "判断の要約");
    group.append(el("p", cleanMarkdown(intro)));
  }
  for (const title of headings) {
    const content = record.markdown.split(/^## /m).find(part => part.startsWith(title + "\n"));
    if (!content) continue;
    heading(group, title);
    const lines = content.split("\n").slice(1).filter(line => line.startsWith("> "));
    if (lines.length) group.append(el("blockquote", cleanMarkdown(lines.map(line => line.slice(2)).join("\n"))));
    else group.append(el("p", content.split("\n").slice(1).find(line => line.trim() && !line.startsWith("後継元")) || "記載なし", "muted"));
  }
  heading(group, "意図", record.intents.length ? "" : "意図の記録なし");
  for (const intent of record.intents) group.append(linkedButton(intent.text, intent.id));
  if (record.previous) recordLink(group, record.previous, "旧CDR");
  if (record.next) recordLink(group, record.next, "後継CDR →");
  for (const id of record.inherits) recordLink(group, id, "引継ぎ元");
  for (const edge of edges) {
    if (edge.kind === "inherits" && edge.from === record.id) recordLink(group, edge.to, "引継ぎ先 →");
  }
  appendSources(group, record.sources);
  const original = el("details");
  original.append(el("summary", "Markdown本文を表示"), el("pre", record.markdown));
  group.append(original);
}

function cleanMarkdown(text) {
  return text.replace(/\\([\\`*_{}\[\]<>()#+!.|~&-])/g, "$1");
}

function appendSources(group, sources) {
  if (!sources.length) return;
  heading(group, "出典");
  const list = el("ul");
  for (const source of sources) list.append(el("li", source));
  group.append(list);
}

function renderNode(group, node) {
  if (node.kind === "cdr") {
    renderRecord(group, node.record);
    if (currentView === "graph") appendConnections(group, node);
    return;
  }
  $("detail-kind").textContent = "意図";
  group.append(el("h3", node.text), el("p", node.id, "muted"));
  recordLink(group, node.record.id, "所属するCDR");
  heading(group, "意図の原文と出典");
  for (const field of node.fields) citation(group, field);
  if (currentView === "graph") appendConnections(group, node);
}

function appendConnections(group, node) {
  heading(group, "直接のつながり", `${neighbors.get(node.id).size}件`);
  for (const edge of visibleEdges.values()) {
    if (edge.from !== node.id && edge.to !== node.id) continue;
    const other = nodes.get(edge.from === node.id ? edge.to : edge.from);
    group.append(linkedButton(caption[edge.kind] + "　" + other.text, edge.id));
  }
}

function renderEdge(group, edge) {
  const first = nodes.get(edge.from), second = nodes.get(edge.to);
  const title = caption[edge.kind];
  $("detail-kind").textContent = "関係";
  group.append(el("h3", title));
  const fromLabel = edge.kind === "successor" ? "旧CDR　" : edge.kind === "inherits" ? "引継ぎ元　" : "";
  const toLabel = edge.kind === "successor" ? "後継CDR →　" : edge.kind === "inherits" ? "引継ぎ先 →　" : "";
  group.append(linkedButton(fromLabel + first.text, first.id));
  group.append(linkedButton(toLabel + second.text, second.id));
  if (edge.kind === "shared") {
    group.append(el("p", `共有出典 ${edge.sources.length}件`, "muted"));
    for (const source of edge.sources) {
      heading(group, source);
      for (const [side, node] of [["一方", first], ["もう一方", second]]) {
        group.append(el("p", side + "の意図 ／ " + node.record.title, "muted"));
        for (const field of node.fields.filter(entry => entry.source === source)) citation(group, field);
      }
    }
  } else if (directed(edge)) {
    const frame = el("iframe", null, "archify-frame");
    frame.title = "Archify：" + title;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.addEventListener("load", syncFrameTheme);
    const diagram = JSON.parse($("archify-sequence").textContent);
    frame.srcdoc = edge.kind === "inherits"
      ? diagram.replaceAll("CDRの後継関係", "判断の引継ぎ").replaceAll("旧CDR", "引継ぎ元")
        .replaceAll("後継CDR", "引継ぎ先").replaceAll("判断を更新", "判断を引き継ぐ")
      : diagram;
    group.append(frame);
  }
}

function syncFrameTheme() {
  const frame = document.querySelector(".archify-frame");
  frame?.contentWindow?.postMessage({fieldbookTheme: document.documentElement.dataset.themeMode}, "*");
}

document.addEventListener("ui-theme-change", syncFrameTheme);

function renderDetail() {
  const group = $("detail");
  group.replaceChildren();
  $("detail-kind").textContent = "";
  if (visibleEdges.has(selection)) renderEdge(group, visibleEdges.get(selection));
  else if (visibleNodes.has(selection)) renderNode(group, visibleNodes.get(selection));
  else group.append(el("p", "表示できる記録がありません。", "muted"));
}

function option(group, item, title) {
  group.setAttribute("role", "button");
  group.setAttribute("tabindex", "0");
  group.setAttribute("aria-label", title);
  const hint = svg("title");
  hint.textContent = title;
  group.append(hint);
  group.addEventListener("click", () => selectItem(item));
  group.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    selectItem(item);
  });
}

function mountGraph() {
  const defs = svg("defs");
  for (const [kind, color] of [["successor", "flow"], ["inherits", "intent"]]) {
    const arrow = svg("marker", {id: "arrow-" + kind, orient: "auto", markerWidth: 9, markerHeight: 9, refX: 8, refY: 4, markerUnits: "userSpaceOnUse"});
    arrow.append(svg("path", {d: "M0 0 L9 4 L0 8 Z", fill: `var(--fb-${color})`}));
    defs.append(arrow);
  }
  graph.replaceChildren(defs);
  edgeLayers = new Map();
  nodeLayers = new Map();
  for (const edge of visibleEdges.values()) {
    const group = svg("g", {class: "g-option"});
    const weight = edge.sources?.length || 0;
    const line = svg("line", {class: "g-edge " + edge.kind});
    const hit = svg("line", {class: "g-hit"});
    const glow = weight ? svg("line", {class: "g-line-glow", "stroke-width": 3 + Math.min(weight, 7) * 2}) : null;
    if (glow) {
      glow.style.setProperty("--glow", Math.min(0.9, .25 + weight * .15));
      line.style.strokeWidth = Math.min(6, 1.3 + weight * .75);
      group.append(glow);
    }
    if (directed(edge)) line.setAttribute("marker-end", `url(#arrow-${edge.kind})`);
    group.append(line, hit);
    option(group, edge.id, caption[edge.kind] + (weight ? ` ${weight}件` : "") + " ／ " + nodes.get(edge.from).text + " ／ " + nodes.get(edge.to).text);
    graph.append(group);
    edgeLayers.set(edge.id, {group, marks: [line, hit, glow].filter(Boolean)});
  }
  for (const node of visibleNodes.values()) {
    const labelLength = visibleNodes.size > 24 ? 12 : node.kind === "cdr" ? 22 : 16;
    const size = node.kind === "cdr" ? 13 : 8;
    const group = svg("g", {class: "g-node " + node.kind});
    const count = neighbors.get(node.id).size;
    if (count) {
      const halo = svg("circle", {class: "halo", r: size + 4 + Math.min(9, count), "stroke-width": 2 + Math.min(count, 6)});
      halo.style.setProperty("--glow", Math.min(.95, .34 + count * .1));
      group.append(halo);
    }
    group.append(node.kind === "cdr"
      ? svg("rect", {class: "core", x: -size, y: -size, width: size * 2, height: size * 2})
      : svg("circle", {class: "core", r: size}));
    const label = svg("text", {class: "g-label", "text-anchor": "middle", y: size + 20});
    const letters = Array.from(node.text);
    label.textContent = letters.slice(0, labelLength).join("") + (letters.length > labelLength ? "…" : "");
    if (visibleNodes.size <= 45 || node.kind === "cdr") group.append(label);
    option(group, node.id, (node.kind === "cdr" ? "CDR" : "意図") + " ／ " + node.text + ` ／ 直接のつながり ${count}件`);
    graph.append(group);
    nodeLayers.set(node.id, {group, size, label, owner: node.kind === "intent" ? node.record.id : null});
  }
  $("graph-count").textContent = `${visibleNodes.size}ノード ／ ${visibleEdges.size}本`;
  $("graph-empty").hidden = !!visibleNodes.size;
  layoutNodes();
}

function layoutNodes() {
  const radius = visible.length > 1 ? Math.min(235, 100 + visible.length * 21) : 0;
  visible.forEach((record, index) => {
    const angle = Math.PI * 2 * index / visible.length - Math.PI / 2;
    const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius * .75;
    const z = Math.sin(index * 2.1 + .2) * 105;
    nodeLayers.get(record.id).position = [x, y, z];
    record.intents.forEach((intent, number) => {
      const spread = Math.min(Math.PI * 1.6, record.intents.length - 1);
      const offset = record.intents.length > 1 ? spread * (number / (record.intents.length - 1) - .5) : 0;
      const theta = angle + offset;
      const reach = 61 + (number % 3) * 17;
      nodeLayers.get(intent.id).position = [x + Math.cos(theta) * reach, y + Math.sin(theta) * reach,
        z + Math.cos(number * 1.7 + index) * 75];
    });
  });
}

function projectGraph() {
  if (currentView !== "graph") return;
  if (camera.mode === "3d") {
    const backdrop = $("graph-stage").style;
    backdrop.setProperty("--vanish-x", `${50 + 14 * Math.sin(camera.yaw * Math.PI / 180)}%`);
    backdrop.setProperty("--horizon", `${48 + camera.pitch * .22}%`);
    backdrop.setProperty("--floor-tilt", `${63 - camera.pitch * .2}deg`);
  }
  const yaw = camera.yaw * Math.PI / 180, pitch = camera.pitch * Math.PI / 180;
  const projected = [];
  for (const layer of nodeLayers.values()) {
    let [x, y, z] = layer.position, scale = 1;
    if (camera.mode === "3d") {
      [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
      [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
      scale = 730 / (730 - z);
    }
    layer.point = [480 + camera.x + x * scale * camera.zoom, 295 + camera.y + y * scale * camera.zoom];
    layer.scale = scale;
    layer.group.setAttribute("transform", `translate(${layer.point.join(" ")}) scale(${scale})`);
    projected.push({z, group: layer.group});
  }
  for (const [id, layer] of edgeLayers) {
    const edge = visibleEdges.get(id);
    const left = nodeLayers.get(edge.from), right = nodeLayers.get(edge.to);
    const [x1, y1] = left.point, [x2, y2] = right.point;
    const distance = Math.hypot(x2 - x1, y2 - y1) || 1;
    const dx = (x2 - x1) / distance, dy = (y2 - y1) / distance;
    const clip = directed(edge) ? Math.min(right.size * right.scale * 1.35, distance / 2) : 0;
    for (const line of layer.marks) {
      line.setAttribute("x1", x1); line.setAttribute("y1", y1);
      line.setAttribute("x2", x2 - dx * clip); line.setAttribute("y2", y2 - dy * clip);
    }
  }
  for (const layer of nodeLayers.values()) {
    if (!layer.owner) continue;
    const owner = nodeLayers.get(layer.owner);
    const direction = layer.point[0] - owner.point[0];
    const width = 15 * Array.from(layer.label.textContent).length * layer.scale;
    const room = direction < 0 ? layer.point[0] : 960 - layer.point[0];
    const anchor = Math.abs(direction) < 18 || room < width + 24 ? "middle" : direction > 0 ? "start" : "end";
    layer.label.setAttribute("text-anchor", anchor);
    layer.label.setAttribute("x", anchor === "middle" ? 0 : (layer.size + 7) * Math.sign(direction));
    layer.label.setAttribute("y", anchor === "middle" ? (layer.point[1] > owner.point[1] ? layer.size + 19 : -layer.size - 9) : 5);
  }
  // Paint distant nodes first so intersections express the current depth order.
  const focused = document.activeElement;
  for (const layer of projected.sort((first, second) => first.z - second.z)) graph.append(layer.group);
  if (focused && graph.contains(focused)) focused.focus({preventScroll: true});
}

function filterRecords() {
  const word = $("query").value.trim().toLocaleLowerCase();
  const subtype = $("subtype").value;
  const status = $("status").value;
  const from = $("date-from").value, to = $("date-to").value;
  const invalid = !!(from && to && from > to);
  $("period-error").hidden = !invalid;
  for (const id of ["date-from", "date-to"]) $(id).setAttribute("aria-invalid", invalid);
  visible = invalid ? [] : data.records.filter(record => {
    const day = localDay(record.at);
    return (!from && !to || day && (!from || day >= from) && (!to || day <= to)) &&
    (!subtype || (record.subtype || "-") === subtype) &&
    (!status || status === (record.next ? "past" : "current")) &&
    (!word || [record.title, record.topic, record.markdown, ...record.sources].some(text => text.toLocaleLowerCase().includes(word)));
  });
  visibleNodes = new Map();
  for (const record of visible) {
    visibleNodes.set(record.id, nodes.get(record.id));
    for (const intent of record.intents) visibleNodes.set(intent.id, nodes.get(intent.id));
  }
  visibleEdges = new Map(edges.filter(edge => visibleNodes.has(edge.from) && visibleNodes.has(edge.to)).map(edge => [edge.id, edge]));
  neighbors = new Map([...visibleNodes.keys()].map(id => [id, new Set()]));
  for (const edge of visibleEdges.values()) {
    neighbors.get(edge.from).add(edge.to);
    neighbors.get(edge.to).add(edge.from);
  }
  listPage = 0;
  if (currentView === "records" || !visibleNodes.has(selection) && !visibleEdges.has(selection)) selection = orderedList()[0]?.id;
  $("result-count").value = `表示 ${visible.length} / ${data.records.length}件`;
  $("export-cdr").disabled = visible.length === 0;
  $("export-message").hidden = true;
  renderList();
  if (currentView === "timeline") timeline.render(visible, visibleEdges);
  mountGraph();
  updateSelection();
  renderDetail();
  projectGraph();
}

function setMotion(value) {
  motion = value;
  graph.classList.toggle("animated", motion);
  $("motion").setAttribute("aria-pressed", motion);
}

function setMode(mode) {
  camera.mode = mode;
  $("graph-stage").dataset.mode = mode;
  $("mode-2d").setAttribute("aria-pressed", mode === "2d");
  $("mode-3d").setAttribute("aria-pressed", mode === "3d");
  $("rotation-control").hidden = mode === "2d";
  camera.x = 0;
  camera.y = 0;
  projectGraph();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => {
    showView(tab.id.slice(4));
    renderDetail();
  });
  tab.addEventListener("keydown", event => {
    const moves = {ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1};
    if (!(event.key in moves)) return;
    event.preventDefault();
    tabs[moves[event.key]].focus();
    tabs[moves[event.key]].click();
  });
}

$("filters").addEventListener("submit", event => event.preventDefault());
$("filters").addEventListener("reset", () => requestAnimationFrame(filterRecords));
$("query").addEventListener("input", filterRecords);
$("subtype").addEventListener("change", filterRecords);
$("status").addEventListener("change", filterRecords);
$("date-from").addEventListener("change", filterRecords);
$("date-to").addEventListener("change", filterRecords);
$("export-cdr").addEventListener("click", () => {
  const message = $("export-message");
  try {
    const guide = JSON.parse($("cdr-import-guide").textContent);
    downloadCdrZip(visible, guide, localDay(data.at));
    message.textContent = `CDR ${visible.length}件のZIPのダウンロードを開始しました。`;
  } catch (error) {
    message.textContent = "ZIPを作成できませんでした。 " + error.message;
  }
  message.hidden = false;
});
$("page-size").addEventListener("change", () => { listPage = 0; changePage(0); });
$("prev-page").addEventListener("click", () => changePage(-1));
$("next-page").addEventListener("click", () => changePage(1));
$("mode-2d").addEventListener("click", () => setMode("2d"));
$("mode-3d").addEventListener("click", () => setMode("3d"));
$("motion").addEventListener("click", () => setMotion(!motion));
motionPreference.addEventListener("change", event => setMotion(!event.matches));
$("zoom").addEventListener("input", event => { camera.zoom = Number(event.target.value); projectGraph(); });
$("rotation").addEventListener("input", event => { camera.yaw = Number(event.target.value); projectGraph(); });
$("graph-reset").addEventListener("click", () => {
  Object.assign(camera, {yaw: 25, pitch: -15, x: 0, y: 0, zoom: 1});
  $("rotation").value = camera.yaw;
  $("zoom").value = camera.zoom;
  projectGraph();
});
graph.addEventListener("pointerdown", event => {
  if (event.button !== 0 || event.target.closest('[role="button"]')) return;
  drag = {id: event.pointerId, x: event.clientX, y: event.clientY};
  graph.setPointerCapture(event.pointerId);
});
graph.addEventListener("pointermove", event => {
  if (drag?.id !== event.pointerId) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (camera.mode === "3d") {
    camera.yaw = ((camera.yaw + dx * .6 + 540) % 360) - 180;
    camera.pitch = Math.max(-85, Math.min(85, camera.pitch - dy * .45));
    $("rotation").value = camera.yaw;
  } else {
    const box = graph.getBoundingClientRect();
    const scale = Math.min(box.width / 960, box.height / 590);
    camera.x += dx / scale;
    camera.y += dy / scale;
  }
  drag.x = event.clientX; drag.y = event.clientY;
  projectGraph();
});
graph.addEventListener("lostpointercapture", () => { drag = null; });
const timeline = createTimeline({el, svg, action, shownDate, caption, directed, cleanMarkdown, citation, nodes, motionPreference});
filterRecords();
setMotion(motion);
