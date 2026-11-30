// A retrospective viewer for the bundled, seeded simulation archives.
(() => {
  "use strict";
  const scenarios = ["operator_demo", "operator_demo_signal_loss"];
  const modes = ["normal", "radar_off", "all_off", "radar_off_bearing", "radar_off_eo",
    "radar_degraded", "single_loss", "radar_off_30s", "radar_off_30s_viso"];
  const script = document.currentScript;
  const archives = new URL(script.hasAttribute("data-static-archive") ? "../api/" : "archive/", script.src);
  function element(name, attrs, label) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (label !== undefined) node.textContent = label;
    return node;
  }
  async function open(svg, {scenario, count, mode}, onReady) {
    count = Number(count);
    if (!scenarios.includes(scenario) || ![3, 6, 10].includes(count) || !modes.includes(mode))
      throw new Error("Unknown synthetic archive");
    const filename = `tracks__${scenario}__42__${count}__${mode}.json`;
    const response = await fetch(new URL(filename, archives));
    if (!response.ok) throw new Error("Archive unavailable");
    const data = await response.json();
    if (data.synthetic !== true || data.origin !== "synthetic" || data.seed !== 42 ||
        data.scenario !== scenario || data.configured_entities !== count || data.mode !== mode ||
        !Array.isArray(data.frames) || !data.frames.length) throw new Error("Archive metadata mismatch");
    const {site, frames} = data;
    const listeners = new AbortController();
    const pointers = new Map();
    const radians = Math.PI / 180;
    let azimuth = 25 * radians;
    let elevation = 32 * radians;
    let width = 800, height = 480, scale = 1;
    let centerX = 400, centerY = 240;
    const xy = track => track.est ?? [track.x, track.y];
    let magnification = 1;
    let current;
    let suppressClick = false;
    let extent = Math.max(1, site.radius_m);
    const archivedPositions = [];
    for (const frame of frames) for (const track of frame.tracks) {
      if (!Number.isFinite(track.altitude_m)) continue;
      const [x,y] = xy(track);
      const uncertainty = track.ell?.[0] ?? 0;
      extent = Math.max(extent, Math.hypot(x-site.x,y-site.y) + uncertainty);
      archivedPositions.push([x-site.x,y-site.y,track.altitude_m,uncertainty]);
    }
    let fittedAngle, fittedElevation, bounds;
    function projectedBounds() {
      if (fittedAngle === azimuth && fittedElevation === elevation) return bounds;
      const ca = Math.cos(azimuth), sa = Math.sin(azimuth);
      const ce = Math.cos(elevation), se = Math.sin(elevation);
      let left = -site.radius_m, right = site.radius_m;
      let top = -site.radius_m * se, bottom = -top;
      for (const [dx,dy,z,r] of archivedPositions) {
        const x = dx*ca - dy*sa, ground = -(dx*sa + dy*ca)*se;
        left = Math.min(left,x-r);
        right = Math.max(right,x+r);
        top = Math.min(top,ground-z*ce,ground-r*se);
        bottom = Math.max(bottom,ground-z*ce,ground+r*se);
      }
      fittedAngle = azimuth;
      fittedElevation = elevation;
      return bounds = {left,right,top,bottom};
    }
    function point(x, y, z = 0) {
      const dx = x - site.x, dy = y - site.y;
      return [centerX + (dx * Math.cos(azimuth) - dy * Math.sin(azimuth)) * scale,
        centerY - ((dx * Math.sin(azimuth) + dy * Math.cos(azimuth)) *
          Math.sin(elevation) + z * Math.cos(elevation)) * scale];
    }
    function refresh() { if (current) show(...current); }
    function orbit(azimuthDegrees, elevationDegrees = 0) {
      azimuth += azimuthDegrees * radians;
      elevation = Math.min(80*radians, Math.max(10*radians, elevation + elevationDegrees*radians));
      refresh();
    }
    function zoom(factor) {
      magnification = Math.min(4, Math.max(0.5, magnification * factor));
      refresh();
    }
    function resetView() { azimuth = 25*radians; elevation = 32*radians; magnification = 1; refresh(); }
    const listen = (event, handler, options = {}) =>
      svg.addEventListener(event, handler, {...options, signal:listeners.signal});
    svg.setAttribute("tabindex","0");
    svg.style.touchAction = "none";
    listen("keydown", e => {
      const actions = {ArrowLeft:()=>orbit(-10), ArrowRight:()=>orbit(10),
        ArrowUp:()=>orbit(0,5), ArrowDown:()=>orbit(0,-5),
        "+":()=>zoom(1.2), "=":()=>zoom(1.2), "-":()=>zoom(1/1.2), Home:resetView};
      if (Object.hasOwn(actions,e.key)) { e.preventDefault(); actions[e.key](); }
    });
    listen("wheel", e => { e.preventDefault(); zoom(Math.exp(-Math.sign(e.deltaY)*0.08)); }, {passive:false});
    listen("pointerdown", e => {
      if (e.button !== 0) return;
      if (!pointers.size) suppressClick = false;
      pointers.set(e.pointerId, [e.clientX,e.clientY]);
    });
    function distance() {
      const [a,b] = [...pointers.values()];
      return Math.hypot(a[0]-b[0], a[1]-b[1]);
    }
    listen("pointermove", e => {
      const previous = pointers.get(e.pointerId);
      if (!previous) return;
      const delta = e.clientX - previous[0];
      const pinch = pointers.size === 2;
      if (!pinch && !suppressClick && Math.hypot(delta,e.clientY-previous[1]) < 4) return;
      const before = pinch && distance();
      pointers.set(e.pointerId, [e.clientX,e.clientY]);
      svg.setPointerCapture(e.pointerId);
      suppressClick = true;
      if (pinch && before) zoom(distance()/before);
      else orbit(delta * 0.45, (previous[1]-e.clientY) * 0.35);
    });
    for (const event of ["pointerup","pointercancel","lostpointercapture"]) {
      listen(event,e=>pointers.delete(e.pointerId));
    }
    listen("pointerleave", e => { if (!svg.hasPointerCapture(e.pointerId)) pointers.delete(e.pointerId); });
    function show(index, selectedId, onArchiveSelect) {
      current = [index, selectedId, onArchiveSelect];
      if (!Number.isInteger(index) || !frames[index]) throw new RangeError("Unknown archive frame");
      const frame = frames[index];
      const box = svg.getBoundingClientRect();
      width = box.width || 800;
      height = box.height || 480;
      const {left,right,top,bottom} = projectedBounds();
      const topMargin = Math.min(90,height*0.19), bottomMargin = Math.min(42,height*0.1);
      const sideMargin = width < 600 ? 16 : 45;
      const usableWidth = Math.max(1,width-2*sideMargin);
      const usableHeight = Math.max(1,height-topMargin-bottomMargin);
      scale = magnification * Math.min(usableWidth / (right-left), usableHeight / (bottom-top));
      centerX = (width - (left+right)*scale)/2;
      centerY = topMargin + usableHeight*0.62 - (top*0.38 + bottom*0.62)*scale;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      const layer = element("g", {});
      function line(a, b, color) {
        layer.append(element("line", {x1:a[0], y1:a[1], x2:b[0], y2:b[1], stroke:color}));
      }
      for (let n = -8; n <= 8; n++) {
        const offset = n * extent / 8;
        line(point(site.x + offset, site.y - extent), point(site.x + offset, site.y + extent), "#243444");
        line(point(site.x - extent, site.y + offset), point(site.x + extent, site.y + offset), "#243444");
      }
      const radius = site.radius_m * scale;
      const siteBlue = "#71b5ff";
      layer.append(element("ellipse", {cx:centerX, cy:centerY, rx:radius, ry:radius*Math.sin(elevation),
        fill:"none", stroke:siteBlue, "stroke-dasharray":"5 5"}));
      layer.append(element("path",{d:`M${centerX} ${centerY-6}l6 6-6 6-6-6z`,fill:siteBlue}),
        element("text",{x:centerX+10,y:centerY+18,fill:siteBlue,"font-size":12},site.name));
      const northAngle = Math.atan2(-Math.cos(azimuth)*Math.sin(elevation), -Math.sin(azimuth));
      const compassX = width-32, compassY = height-34;
      const northX = compassX + 16*Math.cos(northAngle), northY = compassY + 16*Math.sin(northAngle);
      line([compassX,compassY],[northX,northY],siteBlue);
      layer.append(element("text",{x:northX+3,y:northY,fill:siteBlue,"font-size":11},"N"));
      const labels = [];
      for (const track of frame.tracks) {
        if (!Number.isFinite(track.altitude_m)) continue;
        const project = t => point(...xy(t),t.altitude_m);
        const [groundX,groundY] = xy(track);
        const start = Math.max(0,index-30);
        const history = [];
        for (let i=start; i<=index; i++) {
          const prior = frames[i].tracks.find(t => t.id === track.id);
          if (Number.isFinite(prior?.altitude_m)) history.push(project(prior).join(","));
          else history.length = 0;
        }
        const color = track.id === selectedId ? "#ffd183" : "#80d8df";
        layer.append(element("polyline", {points:history.join(" "), fill:"none", stroke:color, opacity:0.6}));
        const [x,y] = project(track);
        if (track.ell) {
          const [major, minor, degrees] = track.ell;
          const angle = degrees * radians;
          const outline = [];
          for (let step = 0; step < 40; step++) {
            const phase = step * 2 * Math.PI / 40;
            const along = major * Math.cos(phase);
            const across = minor * Math.sin(phase);
            outline.push(point(groundX + along * Math.cos(angle) - across * Math.sin(angle),
              groundY + along * Math.sin(angle) + across * Math.cos(angle),
              0).join(","));
          }
          layer.append(element("polygon", {points:outline.join(" "), fill:"none",
            stroke:color, opacity:0.5}));
        }
        line(point(groundX,groundY), [x,y], "#879aa5");
        const group = element("g", {"aria-label":track.id});
        group.append(element("circle", {cx:x,cy:y,r:5,fill:color}));
        const overlap = labels.some(([lx,ly]) => Math.abs(x-lx)<64 && Math.abs(y-ly)<17);
        if (track.id === selectedId || (width >= 500 && !overlap)) {
          group.append(element("text",{x:x+8,y:y-5,fill:color,"font-size":13},track.id));
          labels.push([x,y]);
        }
        if (typeof onArchiveSelect === "function") {
          group.setAttribute("role","button");
          group.setAttribute("tabindex","0");
          group.addEventListener("click", () => { if (!suppressClick) onArchiveSelect(track.id); });
          group.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onArchiveSelect(track.id);
            }
          });
        }
        layer.append(group);
      }
      layer.append(element("text",{x:12,y:height-10,fill:"#aabdc8","font-size":12},
        width < 500 ? "Drag to orbit · Pinch to zoom" : "Drag to orbit · Scroll or pinch to zoom"));
      svg.replaceChildren(layer);
    }
    const resize = new ResizeObserver(refresh);
    resize.observe(svg);
    const outage = /^radar off (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?) s(?:,|$)/.exec(data.faults);
    const viewer = {
      radar_off: outage ? [[Number(outage[1]), Number(outage[2])]] : [],
      frame_hz: data.frame_hz,
      duration_s: data.duration_s,
      frames: frames.map(frame => ({
        t: frame.t,
        radar: frame.sources?.["radar-north"],
        tracks: frame.tracks.map(({id, altitude_m, status, priority}) =>
          ({id, altitude_m, status, priority}))
      })),
      show, orbit, zoom, resetView,
      dispose() { resize.disconnect(); listeners.abort(); pointers.clear(); current = undefined; }
    };
    onReady?.(viewer);
    return viewer;
  }
  window.ArchiveMap = Object.freeze({open});
})();
