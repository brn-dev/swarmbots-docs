export const tone = {
  on:["#dff7f5","#66c4be","#005e5b"], off:["#f5f7f6","#dee4e2","#798783"],
  obs:["#edf4fa","#aec4d6","#244f74"], value:["#fff0e3","#dbab86","#8b3e12"],
  history:["#f4edfc","#bdadd8","#60458e"], output:["#00827c","#006e6a","#fff"]
};
export function label(x,y,t,size=14,color="#314f4e",weight=500) {
  return '<text x="'+x+'" y="'+y+'" dominant-baseline="central" text-anchor="middle" fill="'+color+'" font-size="'+size+'" font-weight="'+weight+'">'+t+'</text>';
}
export function box(x,y,w,h,toneName,top,bottom="",size=15,detail="") {
  const [fill,border,ink]=tone[toneName];
  const center = y+h/2;
  const offset = detail ? 2*(size-5) : bottom ? size-5 : 0;
  return '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="8" fill="'+fill+'" stroke="'+border+'" stroke-width="1.25"/>'+
    label(x+w/2,center-offset,top,h<40?16:size,ink,650)+
    (bottom?label(x+w/2,detail?center:center+offset+1,bottom,size-2,ink):"")+
    (detail?label(x+w/2,center+offset,detail,size-2,ink):"");
}

export function nopUsesQFeatures(m) {
  return m.objective !== "ppo" && !m.shared;
}

// Keep the full architecture and the two focused diagrams consistent.
export function actorEncoder(m) {
  const [name, scope] = {
    local: ["Local MLP", "Per robot"],
    joint: ["Joint MLP", "All robot slots"],
  }[m.actor] || ["Self-attention", "Across robots"];
  if (m.memory) return [name, "+ per-agent " + m.memory];
  return [name, m.shared ? "Shared encoder" : scope];
}

export function criticEncoder(m) {
  const name = {
    joint:"Value MLP", attention:"Self-attention", original:"Self-attention",
    set:"Deep Set", gated:"Gated Deep Set",
  }[m.critic];
  if (m.objective !== "ppo") return [name, "+ joint action at t"];
  if (m.memory) return [name, "+ per-agent " + m.memory];
  return [name, m.critic === "joint" ? "All robot slots" : "Across robots"];
}

// Columns follow the forward pass. In a narrow article each row folds back
// on itself, keeping the encoder and the predictor on the same side.
function paths(m) {
  const onPolicy = m.objective === "ppo";
  const singleQ = m.objective === "ddpg";
  const deterministic = singleQ || m.objective === "td3";
  const local = m.actor === "local";
  const joint = m.actor === "joint";
  const policy = {
    qcx: ["QCX decoder", "Earlier actions at t"],
    original: ["MAT decoder", "Shifted actions at t"],
  }[m.actor] || ["Action head", joint ? "Per slot" : "Per robot"];
  const criticInputs = m.shared
    ? ["Additional inputs", joint ? "Privileged fields" : "Global + privileged"]
    : ["Observations", "Public + privileged"];
  const criticHead = joint ? ["Value head", "Scalar readout"]
    : m.critic === "original" ? ["Token values", "Mean over robots"]
    : onPolicy ? ["Value head", "Deep Set pooling"]
    : [singleQ ? "One Q head" : "Two Q heads", "Deep Set pooling"];

  const rows = [
    {title:"Actor", color:"on", nodes:[
      ["obs", "Public inputs", local ? "One robot + global" : "All robots + global"],
      [m.shared ? "obs" : "on", ...actorEncoder(m)],
      ["on", ...policy],
      ["output", "Joint action", deterministic ? "Deterministic" : "Sampled"],
    ]},
    {title:"Critic", color:"value", nodes:[
      ["obs", ...criticInputs],
      ["value", ...criticEncoder(m)],
      ["value", ...criticHead],
      ["value", onPolicy ? "Team V" : singleQ ? "Team Q" : "Team Q₁, Q₂", onPolicy ? "State value" : "Action value"],
    ]},
  ];
  if (!m.noNop) {
    const fromQ = nopUsesQFeatures(m);
    rows.push({title:"Next-observation prediction", color:"history", nodes:[
      ["obs", "Recorded actions", fromQ ? "t + 1, t + 2" : "t, t + 1, t + 2"],
      ["history", "Transition model", fromQ ? "Steps 2 and 3" : "Three steps"],
      ["history", "Prediction heads", "At each step"],
      ["history", "Observations", "Changes + flags"],
    ]});
  }
  return rows;
}

function caption(m) {
  if (m.memory) {
    const order = "In each recurrent layer, self-attention combines information across robots at the current step. The "+m.memory+" then updates a separate state for each robot.";
    if (m.objective === "ppo") return order+" The actor and critic maintain separate histories. The predictor uses critic features.";
    return order+" Only the actor is recurrent. The critic receives a projection of the detached actor state. The dashed arrow shows the action used during the actor update.";
  }
  if (m.objective !== "ppo") {
    const prediction = m.noNop ? "Next-observation prediction is disabled."
      : nopUsesQFeatures(m) ? "The first prediction uses projected critic features directly."
      : "The predictor starts from shared public features and uses a recorded joint action at each step.";
    return "The critic trains on recorded joint actions. The dashed arrow shows the policy action used for the actor update. "+prediction;
  }
  if (m.noNop) return "Next-observation prediction is disabled for this preset.";
  if (m.shared) return "The public encoder supplies features to the actor, the critic and the predictor. Only the critic receives privileged inputs.";
  return "The predictor receives critic features before they enter the value head. The actor uses a separate encoder that receives only public observations.";
}

function route(points, color, dashed=false) {
  const [x,y] = points.at(-1);
  const [u,v] = points.at(-2);
  const rotation = Math.atan2(y-v, x-u) * 180 / Math.PI;
  const ink = tone[color][2];
  return `<path d="M${points.join(" L")}" fill="none" stroke="${ink}" stroke-width="1.8"
    stroke-linejoin="round"${dashed ? ' stroke-dasharray="6 4"' : ""}/>
    <path d="M0 0l-8-4v8Z" fill="${ink}" transform="translate(${x} ${y}) rotate(${rotation})"/>`;
}

export function architecture(m, {compact=false, download=false}={}) {
  const rows = paths(m);
  const name = m.family+" · "+m.label;
  const note = caption(m);
  const offPolicy = m.objective !== "ppo";
  const width = compact ? 392 : 864;
  const centers = compact ? [91,281,281,91] : [112,331,555,771];
  const widths = compact ? [166,166,166,166] : [176,184,188,148];
  const levels = compact ? [70,308,574] : [77,236,429];
  const half = compact ? 30 : 34;
  const fold = compact ? 86 : 0;
  const height = levels[rows.length-1] + fold + half + 16;
  const encoderX = centers[1];
  const actorBottom = levels[0] + half;
  const criticTop = levels[1] - half;
  const body = [];
  const connect = (points, color, dashed) => body.push(route(points, color, dashed));
  const tag = (x,y,text,color) => body.push(label(x,y,text,compact ? 13 : 15,tone[color][2],600));

  for (const [i,row] of rows.entries()) {
    const top = levels[i];
    const y = top - half - 22;
    const left = compact ? 9 : 25;
    const ink = tone[row.color][2];
    body.push(`<rect x="${left}" y="${y-7}" width="4" height="14" rx="2" fill="${ink}"/>
      <text x="${left+12}" y="${y}" dominant-baseline="central" fill="${ink}" font-size="14"
      font-weight="700" letter-spacing="${compact ? 0.4 : 1.25}">${row.title.toUpperCase()}</text>`);
    for (const [j, [color, title, detail]] of row.nodes.entries()) {
      const cy = top + (j > 1 ? fold : 0);
      const cx = centers[j];
      const w = widths[j];
      body.push(box(cx-w/2, cy-half, w, 2*half, color, title, detail, compact ? 15 : 17));
      if (j === 3) continue;
      if (compact && j === 1) {
        connect([[cx,cy+half],[cx,cy+fold-half-2]], row.color);
      } else {
        const dir = compact && j === 2 ? -1 : 1;
        connect([[cx+dir*w/2,cy],[centers[j+1]-dir*(widths[j+1]/2+2),cy]],row.color);
      }
    }
  }

  if (m.shared) {
    if (compact) {
      connect([[364,levels[0]],[382,levels[0]],[382,levels[1]],[366,levels[1]]],"obs");
    } else {
      connect([[encoderX,actorBottom],[encoderX,criticTop-2]],"obs");
    }
  }
  if (offPolicy) {
    // At the actor update the policy action replaces the replay action.
    const actionX = centers[3];
    const toX = compact ? encoderX-59 : encoderX+40;
    const bend = compact ? 216 : 150;
    connect([[actionX,actorBottom+fold],[actionX,bend],[toX,bend],[toX,criticTop-2]],"value",true);
    tag((actionX+toX)/2,bend-14,"Actor update only","value");
    if (m.memory) {
      if (compact) {
        connect([[364,levels[0]],[382,levels[0]],[382,levels[1]-14],[366,levels[1]-14]],"on");
        tag(303,239,"Actor state","on");
        tag(303,260,"projection","on");
      } else {
        connect([[encoderX-32,actorBottom],[encoderX-32,criticTop-2]],"on");
        tag(183,150,"Actor state projection","on");
      }
    }
  }

  if (!m.noNop) {
    const projectionY = compact ? 479 : 310;
    const projectionHalf = 16;
    const nextTop = levels[2]-half;
    if (compact) {
      const source = m.shared ? [[382,levels[1]]] : [[364,levels[1]+14],[382,levels[1]+14]];
      if (m.shared) body.push(`<circle cx="382" cy="${levels[1]}" r="3.5" fill="${tone.obs[2]}"/>`);
      connect([...source,[382,projectionY],[encoderX+82,projectionY]],"history");
    } else if (m.shared) {
      const fork = actorBottom+31;
      body.push(`<circle cx="${encoderX}" cy="${fork}" r="3.5" fill="${tone.obs[2]}"/>`);
      connect([[encoderX,fork],[9,fork],[9,projectionY],[encoderX-82,projectionY]],"history");
    } else {
      connect([[encoderX,levels[1]+half],[encoderX,projectionY-projectionHalf-2]],"history");
    }
    body.push(`<rect x="${encoderX-80}" y="${projectionY-projectionHalf}" width="160" height="32"
      rx="16" stroke="${tone.history[1]}" fill="${tone.history[0]}"/>`);
    tag(encoderX,projectionY,"Feature projection","history");
    connect([[encoderX,projectionY+projectionHalf],[encoderX,nextTop-2]],"history");
    if (nopUsesQFeatures(m)) {
      const split = projectionY + 36;
      const branch = compact
        ? [[382,split],[382,levels[2]+fold],[366,levels[2]+fold]]
        : [[centers[2],split],[centers[2],nextTop-2]];
      body.push(`<circle cx="${encoderX}" cy="${split}" r="3.5" fill="${tone.history[2]}"/>`);
      connect([[encoderX,split],...branch],"history");
      tag(compact ? 341 : 451,split-12,"Step 1","history");
    }
  }

  const titleHeight = download ? 50 : 0;
  const description = rows.map(r => r.title + ". " + r.nodes.map(([,a,b]) => a+", "+b).join(". ")).join(". ");
  const svg = `<svg viewBox="0 0 ${width} ${height+titleHeight}" xmlns="http://www.w3.org/2000/svg"
     role="img" font-family="Segoe UI, Arial, sans-serif" ${download ? `width="${width}" height="${height+titleHeight}"` : ""}>
    <title>${name} · Full architecture</title><desc>${description}. ${note}</desc>
    ${download ? `<rect width="100%" height="100%" fill="#fff"/><text x="24" y="34" fill="#142e31" font-size="23" font-weight="700">${name}</text>` : ""}
    <g transform="translate(0 ${titleHeight})">${body.join("")}</g>
  </svg>`;
  return {svg, name, note, width, height};
}
