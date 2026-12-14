"use strict";

function createTimeline({el, svg, action, shownDate, caption, directed, cleanMarkdown, citation, nodes, motionPreference}) {
  const stage = document.getElementById("timeline");
  const drawer = document.getElementById("timeline-drawer");
  const detail = document.getElementById("timeline-detail");
  const diagramModes = [...document.querySelectorAll("[data-timeline-mode]")];
  const modeNames = {vertical: "縦型Gitログ", horizontal: "横型タイムライン", dual: "判断と意図の二段グラフ"};
  const motionButton = document.getElementById("timeline-motion");
  let mode = "vertical";
  let moving = !motionPreference.matches;
  let selected = null;
  let stageWidth = 0;
  let records = [], links = new Map(), incoming = new Map(), outgoing = new Map();
  let marks = new Map();

  function setMotion(value) {
    moving = value;
    stage.classList.toggle("timeline-moving", moving);
    motionButton.setAttribute("aria-pressed", moving);
  }

  function clip(value, limit) {
    const chars = Array.from(value.replace(/\s+/g, " "));
    return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
  }

  function text(parent, x, y, value, className, anchor = "start") {
    const label = svg("text", {x, y, class: className, "text-anchor": anchor});
    label.textContent = value;
    parent.append(label);
  }

  function addMark(graph, group, id, label) {
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.setAttribute("aria-label", label);
    const title = svg("title");
    title.textContent = label;
    group.append(title);
    function activate() {
      if (nodes.has(id) && selected === id) closeDetail();
      else select(id);
    }
    group.addEventListener("click", activate);
    group.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      activate();
    });
    graph.append(group);
    marks.set(id, group);
  }

  function selectionPath() {
    const path = new Set();
    function follow(start, adjacency, end) {
      const visited = new Set();
      const queue = [start];
      while (queue.length) {
        const id = queue.pop();
        if (visited.has(id)) continue;
        visited.add(id);
        path.add(id);
        for (const edge of adjacency.get(id) || []) {
          path.add(edge.id);
          queue.push(edge[end]);
        }
      }
    }
    const edge = links.get(selected);
    if (edge && directed(edge)) {
      path.add(edge.id);
      follow(edge.from, incoming, "from");
      follow(edge.to, outgoing, "to");
    } else {
      const owners = edge ? [nodes.get(edge.from).record.id, nodes.get(edge.to).record.id]
        : selected ? [nodes.get(selected).record.id] : [];
      for (const id of owners) {
        follow(id, incoming, "from");
        follow(id, outgoing, "to");
      }
    }
    return path;
  }

  function updateHighlight() {
    const path = selectionPath();
    stage.classList.toggle("timeline-has-selection", selected !== null);
    for (const [id, mark] of marks) {
      mark.classList.toggle("timeline-related", path.has(id) || path.has(nodes.get(id)?.record.id));
      mark.setAttribute("aria-pressed", id === selected);
    }
  }

  function select(id) {
    selected = id;
    updateHighlight();
    renderDetail();
  }

  function closeDetail() {
    const prior = marks.get(selected) || marks.get(nodes.get(selected)?.record.id);
    select(null);
    (prior || stage).focus({preventScroll: true});
  }

  function renderCard(record, label, intent) {
    const card = el("article", null, "timeline-card");
    card.append(el("p", label + " · " + shownDate(record.at), "muted"));
    const heading = el("h4");
    heading.append(action(record.title, () => select(record.id), "timeline-card-link"));
    card.append(heading);
    const summary = record.markdown.split(/^## /m)[0].split("\n\n").slice(2).join("\n\n");
    if (summary) card.append(el("p", cleanMarkdown(summary)));
    card.append(el("h5", "記録された意図"));
    for (const item of intent ? [intent] : record.intents) {
      if (item.fields.length) {
        for (const field of item.fields) citation(card, field);
      } else {
        card.append(el("blockquote", item.text));
      }
    }
    if (!record.intents.length) card.append(el("p", "意図の記録なし", "muted"));
    return card;
  }

  function renderDetail() {
    drawer.hidden = selected === null;
    if (drawer.hidden) return;
    const edge = links.get(selected);
    const node = nodes.get(selected);
    document.getElementById("timeline-detail-heading").textContent = edge ? caption[edge.kind] : node.kind === "intent" ? "意図の詳細" : "判断の詳細";
    const cards = el("div", null, "timeline-cards");
    if (edge) {
      const from = nodes.get(edge.from), to = nodes.get(edge.to);
      const labels = edge.kind === "successor" ? ["旧CDR", "後継CDR"] :
        edge.kind === "inherits" ? ["引継ぎ元", "引継ぎ先"] : ["一方の意図", "もう一方の意図"];
      cards.append(renderCard(from.record, labels[0], from.kind === "intent" ? from : null),
        renderCard(to.record, labels[1], to.kind === "intent" ? to : null));
      const sources = edge.sources?.length ? el("p", "共有出典 " + edge.sources.length + "件 · " + edge.sources.join(" ／ "), "timeline-shared-note") : null;
      detail.replaceChildren(...[sources, cards].filter(Boolean));
    } else {
      cards.append(renderCard(node.record, "選択したCDR", node.kind === "intent" ? node : null));
      detail.replaceChildren(cards);
    }
    detail.scrollTop = 0;
  }

  // Reserve branch lanes until their target is drawn, reusing lanes when a branch ends.
  function assignLanes() {
    const order = new Map(records.map((record, index) => [record.id, index]));
    const pending = new Map();
    const lanes = new Map();
    function freeLane() {
      const used = new Set(pending.values());
      let lane = 0;
      while (used.has(lane)) lane++;
      return lane;
    }
    for (const [index, record] of records.entries()) {
      const lane = pending.get(record.id) ?? freeLane();
      lanes.set(record.id, lane);
      pending.delete(record.id);
      const forwards = (outgoing.get(record.id) || []).filter(edge => order.get(edge.to) > index)
        .sort((a, b) => order.get(a.to) - order.get(b.to));
      for (const [offset, edge] of forwards.entries()) {
        if (!pending.has(edge.to)) pending.set(edge.to, offset === 0 ? lane : freeLane());
      }
    }
    return lanes;
  }

  function definition(graph) {
    const defs = svg("defs");
    for (const kind of ["successor", "inherits"]) {
      const marker = svg("marker", {id: "timeline-arrow-" + kind, viewBox: "0 0 9 8", refX: 8, refY: 4,
        markerWidth: 9, markerHeight: 8, markerUnits: "userSpaceOnUse", orient: "auto"});
      marker.append(svg("path", {d: "M0 0L9 4L0 8Z", class: "timeline-arrow " + kind}));
      defs.append(marker);
    }
    graph.append(defs);
  }

  function drawEdge(graph, edge, path) {
    const group = svg("g", {class: "timeline-edge " + edge.kind});
    const primary = svg("path", {d: path, class: "timeline-route"});
    group.append(primary, svg("path", {d: path, class: "timeline-hit"}));
    if (directed(edge)) {
      primary.setAttribute("marker-end", "url(#timeline-arrow-" + edge.kind + ")");
      group.append(svg("path", {d: path, class: "timeline-trace", pathLength: 160}));
    }
    const relation = directed(edge) ? " → " : " ・ ";
    addMark(graph, group, edge.id, caption[edge.kind] + " ／ " + nodes.get(edge.from).text + relation + nodes.get(edge.to).text);
  }

  function verticalPath(from, to) {
    const [x, y] = from, [X, Y] = to;
    const sign = Math.sign(Y - y) || 1;
    const bend = sign * Math.min(26, Math.abs(Y - y) / 3);
    return `M${x} ${y + 8 * sign} V${y + bend} C${x} ${y + bend * 2} ${X} ${y + bend * 2} ${X} ${y + bend * 2.6} V${Y - 9 * sign}`;
  }

  function horizontalPath(from, to) {
    const [x, y] = from, [X, Y] = to;
    const side = Math.sign(X - x) || 1;
    const start = x + 82 * side, end = X - 86 * side;
    const middle = (start + end) / 2;
    return `M${start} ${y} C${middle} ${y} ${middle} ${Y} ${end} ${Y}`;
  }

  function drawDecision(graph, record, point, boxX, width) {
    const [x, y] = point;
    const group = svg("g", {class: "timeline-node"});
    if (mode === "vertical") {
      group.append(svg("circle", {cx: x, cy: y, r: 6, class: "timeline-dot"}));
      group.append(svg("rect", {x: boxX, y: y - 29, width: width - boxX - 20, height: 59, class: "timeline-box"}));
      text(group, boxX + 14, y - 6, shownDate(record.at), "timeline-label");
      text(group, boxX + 172, y - 6, clip(record.title, 34), "timeline-title");
      const intent = record.intents[0];
      const preview = intent ? clip(intent.text, 42) + (record.intents.length > 1 ? " ＋" + (record.intents.length - 1) + "件" : "") : "意図の記録なし";
      text(group, boxX + 14, y + 17, preview, "timeline-label");
    } else {
      group.append(svg("rect", {x: x - 82, y: y - 27, width: 164, height: 54, class: "timeline-box"}));
      text(group, x, y - 5, clip(record.title, 10), "timeline-title", "middle");
      text(group, x, y + 16, shownDate(record.at), "timeline-label", "middle");
    }
    addMark(graph, group, record.id, "CDR ／ " + record.title);
  }

  function drawIntents(graph, positions, start, width) {
    graph.append(svg("path", {d: `M18 ${start - 25} H${width - 18}`, class: "timeline-rule"}));
    text(graph, 18, start - 8, "各CDRに記録された意図", "timeline-label");
    const placements = new Map();
    for (const record of records) {
      const [x, y] = positions.get(record.id);
      record.intents.forEach((intent, index) => {
        const Y = start + 35 + index * 64;
        placements.set(intent.id, [x, Y]);
        const link = index ? `M${x - 70} ${y + 28} H${x - 87} V${Y} H${x - 78}` : `M${x} ${y + 28} V${Y - 23}`;
        graph.append(svg("path", {d: link, class: "timeline-membership"}));
      });
    }
    for (const edge of links.values()) {
      if (edge.kind !== "shared") continue;
      const [x, y] = placements.get(edge.from), [X, Y] = placements.get(edge.to);
      const depth = Math.max(y, Y) + 56;
      drawEdge(graph, edge, `M${x} ${y + 22} C${x} ${depth} ${X} ${depth} ${X} ${Y + 22}`);
    }
    for (const [id, [x, y]] of placements) {
      const intent = nodes.get(id);
      const chars = Array.from(intent.text);
      const group = svg("g", {class: "timeline-node timeline-intent"});
      group.append(svg("rect", {x: x - 78, y: y - 22, width: 156, height: 44, class: "timeline-box"}));
      text(group, x, y - 3, chars.slice(0, 10).join(""), "timeline-title", "middle");
      if (chars.length > 10) text(group, x, y + 15, clip(chars.slice(10).join(""), 10), "timeline-label", "middle");
      addMark(graph, group, id, "意図 ／ " + intent.text);
    }
  }

  function drawGraph() {
    marks = new Map();
    if (!records.length) {
      stage.replaceChildren(el("p", "該当するCDRがありません。", "empty"));
      return;
    }
    const lanes = assignLanes();
    const laneCount = Math.max(...lanes.values()) + 1;
    const vertical = mode === "vertical", dual = mode === "dual";
    const boxX = 48 + laneCount * 25;
    stageWidth = stage.clientWidth;
    const width = vertical ? Math.max(920, boxX + 710, stageWidth) : Math.max(680, 90 + 188 * records.length);
    const intentStart = 97 + laneCount * 75;
    const intentCount = Math.max(1, ...records.map(record => record.intents.length));
    const height = vertical ? Math.max(185, 48 + records.length * 77) : dual ? intentStart + 64 * intentCount + 55 : 70 + laneCount * 75;
    const positions = new Map(records.map((record, index) => [record.id,
      vertical ? [27 + lanes.get(record.id) * 25, 66 + index * 77] : [101 + index * 188, 59 + lanes.get(record.id) * 75]]));
    const graph = svg("svg", {viewBox: `0 0 ${width} ${height}`, width, height, role: "group",
      "aria-label": modeNames[mode], class: vertical ? "timeline-svg vertical" : "timeline-svg"});
    definition(graph);
    text(graph, vertical ? boxX + 14 : 18, 22, vertical ? "記録日時・判断・意図" : "記録日時 →", "timeline-label");
    if (!vertical) {
      for (let i = 0; i < laneCount; i++) {
        const y = 91 + i * 75;
        graph.append(svg("path", {d: `M18 ${y} H${width - 18}`, class: "timeline-rule"}));
      }
    }
    for (const edge of links.values()) {
      if (directed(edge)) drawEdge(graph, edge, (vertical ? verticalPath : horizontalPath)(positions.get(edge.from), positions.get(edge.to)));
    }
    if (dual) drawIntents(graph, positions, intentStart, width);
    for (const record of records) drawDecision(graph, record, positions.get(record.id), boxX, width);
    stage.replaceChildren(graph);
    updateHighlight();
  }

  function render(nextRecords, nextLinks) {
    records = nextRecords;
    links = nextLinks;
    incoming = new Map(records.map(record => [record.id, []]));
    outgoing = new Map(records.map(record => [record.id, []]));
    for (const edge of links.values()) {
      if (!directed(edge)) continue;
      outgoing.get(edge.from).push(edge);
      incoming.get(edge.to).push(edge);
    }
    const visibleIds = new Set(records.flatMap(record => [record.id, ...record.intents.map(intent => intent.id)]));
    if (!visibleIds.has(selected) && !links.has(selected)) selected = null;
    drawGraph();
    renderDetail();
  }

  for (const button of diagramModes) {
    button.addEventListener("click", () => {
      mode = button.dataset.timelineMode;
      for (const option of diagramModes) option.setAttribute("aria-pressed", option === button);
      for (const key of document.querySelectorAll("[data-dual-legend]")) key.hidden = mode !== "dual";
      drawGraph();
      const selectedMark = marks.get(selected) || marks.get(nodes.get(selected)?.record.id);
      if (selectedMark) selectedMark.scrollIntoView({block: "nearest", inline: "nearest"});
    });
  }
  document.getElementById("timeline-close").addEventListener("click", closeDetail);
  drawer.addEventListener("keydown", event => { if (event.key === "Escape") closeDetail(); });
  motionButton.addEventListener("click", () => setMotion(!moving));
  motionPreference.addEventListener("change", event => setMotion(!event.matches));
  new ResizeObserver(() => {
    if (mode === "vertical" && records.length && stage.clientWidth && stage.clientWidth !== stageWidth) drawGraph();
  }).observe(stage);
  setMotion(moving);
  return {render};
}
