import {tone, label, box, architecture, actorEncoder, criticEncoder, nopUsesQFeatures} from "./diagrams.js";
import {selection, updateLayers} from "./layers.js";

const $ = id => document.getElementById(id);
const models = JSON.parse($("model-data").textContent);
const intro = {
  PPO:"The SwarmBots implementation of proximal policy optimization (PPO) uses a single controller for the swarm. A multilayer perceptron reads the public observations in robot-slot order and produces one feature vector per robot.",
  MAPPO:"Multi-agent PPO (MAPPO) trains a local policy using a centralized estimate of team value. Each robot applies the same policy to its own observations and any public task variables.",
  MAT:"The multi-agent transformer (MAT) presets use PPO to optimize a team objective. They differ in how the actor combines observations across robots and whether it samples actions in parallel or in sequence.",
  MADDPG:"Multi-agent deep deterministic policy gradient (MADDPG) trains a deterministic policy that all robots share. A centralized critic estimates the value of the joint action for the team.",
  MATD3:"Multi-agent twin delayed deep deterministic policy gradient (MATD3) uses a deterministic local policy. Two critic heads estimate the value of the same joint action. The smaller estimate enters the training target.",
  TMATD3:"TMATD3 combines the TD3 update with an attention-based team critic. The two variants differ in whether each robot’s policy has access to the other robots’ public observations.",
  MASAC:"Multi-agent soft actor-critic (MASAC) trains a stochastic local policy on transitions from a replay buffer. Its centralized critic combines the robots’ observations and actions through a Deep Set encoder.",
  TMASAC:"Transformer-based multi-agent soft actor-critic (TMASAC) trains a stochastic policy on transitions from a replay buffer. A transformer in the critic combines the observations and actions of all active robots."
};
const decoding = {
  local:"The same multilayer perceptron processes each robot’s inputs separately. Other robots can influence those inputs through their effects on the environment, but the policy has no direct access to their local observations.",
  joint:"The encoder concatenates the observations in all robot slots, including padding, with the public task variables. Its input width therefore depends on the number of slots. Swapping two robots between slots can change how the encoder processes their observations. A shared head maps each output slot to an action distribution.",
  attention:"Self-attention combines observations across active robots to produce one feature vector per robot. A shared action head processes these vectors in parallel.",
  original:"The decoder shifts the action sequence by one position and inserts a zero token at the start. A causal mask restricts attention to earlier actions in the sequence. Observation features query the resulting representation. Once decoding is complete, the simulator applies all actions together.",
  qcx:"The query/context decoder (QCX) pairs each earlier action with the features of the robot that took it. The current robot queries these pairs, then attends to the public features of all active robots. The first robot has no earlier action to query. The simulator applies all actions together once decoding is complete."
};
const targets = {
  ppo:"The team value yields one advantage estimate per world and time step. MAPPO and MAT use this same advantage for all active robots and apply PPO clipping to each robot’s likelihood ratio separately.",
  ddpg:"The critic learns from recorded transitions using a discounted target computed with a slowly updated target actor and critic. The actor update differentiates the team value through the current actions of all active robots. During data collection, the policy adds noise to its actions for exploration.",
  td3:"TD3 adds noise to smooth the target actor’s actions and uses the smaller of the two target Q estimates for bootstrapping. By default, the actor updates once every two critic updates. Its gradient passes through the first Q head and the current actions of all active robots.",
  sac:"Soft actor-critic (SAC) samples the next action from the current policy and uses the smaller of two target Q estimates for bootstrapping. The actor objective balances the smaller online Q estimate against an entropy term. SwarmBots averages action log probabilities over the active robots."
};
function comparisons(m) {
  const key=m.key;
  const items=[];
  function row(id,label,txt) {
    if (key !== id) items.push([id,label,txt]);
  }
  if(m.family==="PPO" || m.family==="MAPPO") {
    row("ppo","PPO","A single encoder processes all robots’ observations. PPO clips one likelihood ratio for the joint action.");
    row("mappo__deepset_critic","MAPPO","The local actor and centralized critic have separate encoders. Value and prediction losses update the critic encoder.");
    row("mappo__shared","Shared MAPPO","Value and prediction losses also update the local actor encoder. The actor remains decentralized.");
    row("mat_dec","MAT-DEC","A local actor selects the actions. The critic uses attention to combine information across robots.");
  } else if(m.family==="MAT") {
    row("mat_dec","MAT-DEC","Each robot’s policy uses only its local observations and the public task variables.");
    row("mat_ind","MAT-IND","The actor combines observations across robots through attention and generates all actions in parallel.");
    row("mat_qcx","MAT-QCX","Each robot’s action can depend on earlier actions in the same control step.");
    row("mat_orig","Original MAT","The decoder uses shifted action tokens. The critic also differs in how it estimates team value from individual robot features.");
    if (key.includes("ind") || key.includes("qcx")) {
      const prefix=key.split("__")[0];
      row(prefix+"__shared","Shared encoder","Critic and prediction losses update the actor’s public observation encoder.");
      row(prefix+"__lstm","LSTM","The actor and critic each maintain a separate history."+(prefix==="mat_qcx"?" The recurrent decoder has one block and the feed-forward decoder has two.":""));
    }
  } else {
    const sac=m.objective==="sac";
    const team=sac?"TMASAC":"TMATD3";
    const base=sac?"MASAC":"MATD3";
    row(base.toLowerCase()+"__deepset_critic",base,"A local actor selects the actions. The centralized critic uses a Deep Set encoder.");
    row(team.toLowerCase()+"_dec",team+"-Dec","The local actor matches "+base+". The critic encoder uses attention across robots.");
    row(team.toLowerCase(),team,"Both actor and critic use attention across robots. The action heads operate in parallel.");
    if (sac) row("tmasac__shared","TMASAC · shared encoder","The actor, critic and prediction losses jointly train the public attention encoder.");
    if (sac) row("tmasac__slstm","TMASAC · sLSTM","The actor maintains a history across control steps. The critic receives a projection of the actor’s memory state.");
    else row("maddpg__deepset_critic","MADDPG","The critic has one Q head. The training update uses deterministic target actions without TD3’s delay or smoothing.");
  }
  $("related").replaceChildren(...items.map(([id,label,txt])=>{
    const button=document.createElement("button");
    button.className="related";
    button.innerHTML="<b>"+label+" ↑</b><span>"+txt+"</span>";
    button.onclick=()=>{selectModel(id); $("family").focus({preventScroll:true});window.scrollTo(0,0)};
    return button;
  }));
}

const sub = ["₀","₁","₂","₃","₄"];
let focus=3;
let m;
function arrow(x,y,x2,y2,kind="on"){
  const color=tone[kind][2];
  const d=x2>x?"l-6-4v8Z":"l-4-6h8Z";
  return '<path d="M'+x+' '+y+' L'+x2+' '+y2+'" stroke="'+color+'" stroke-width="1.7"/><path d="M'+x2+' '+y2+d+'" fill="'+color+'"/>';
}
function graph(target,width,height,svg){
  $(target).innerHTML='<svg viewBox="0 0 '+width+' '+height+'" xmlns="http://www.w3.org/2000/svg">'+svg+'</svg>';
}
function policyForm(model) {
  const local = model.actor === "local";
  if (["ddpg", "td3"].includes(model.objective)) return local ? "local-map" : "joint-map";
  if (["qcx", "original"].includes(model.actor)) return "causal";
  return local ? "local" : "parallel";
}
function drawActor(){
  const local=m.actor==="local", causal=policyForm(m)==="causal";
  const mobile=$("actor").clientWidth < 610;
  const [encoder,extra]=actorEncoder(m);
  const decoder=m.actor==="qcx"?"QCX decoder":m.actor==="original"?"MAT decoder":"Action head";
  const prev=Array.from({length:focus-1},(_,i)=>"a"+sub[i+1]);
  const active=causal && prev.length>0;
  const name="a"+sub[focus], idx=sub[focus];
  const data = (x,y) => [1,2,3,4].map((n,i)=>box(x+i*38,y,32,32,local&&focus!==n?"off":"obs","o"+sub[n])).join("")+box(x+158,y,32,32,"obs","g");
  const head=causal?"Position "+focus:m.actor==="joint"?"Slot "+focus:"Robot "+focus;
  const action=m.objective==="ddpg" || m.objective==="td3"?"Action":"Sample";
  const condition=active?prev.join("  ·  "):"None";
  let svg="";
  if(!mobile) {
    svg+=label(100,16,"Public observations",14)+label(311,16,"Encoder")+label(501,16,"Action generation")+label(669,16,action);
    svg+=data(5,57)+arrow(201,73,230,73)+box(236,43,150,60,"on",encoder,extra)+arrow(390,73,418,73);
    svg+=box(424,43,154,60,"on",decoder,head)+arrow(583,73,618,73)+box(623,50,92,46,"output",name);
    if(causal) {
      svg+=box(424,139,154,38,active?"value":"off",condition);
      svg+=label(303,158,"Earlier actions this step",14,tone.value[2],600);
      if(active)svg+='<path d="M501 136V111" stroke="#8b3e12" stroke-width="1.7"/><path d="M501 107l-4 7h8Z" fill="#8b3e12"/>';
    }
    graph("actor",720,causal?188:118,svg);
  } else {
    svg+=label(158,14,"Public observations")+data(63,31)+arrow(158,66,158,85);
    svg+=box(64,90,188,51,"on",encoder,extra);
    if(causal) {
      svg+=box(6,172,140,51,active?"value":"off","Earlier actions",condition);
      if(active)svg+=arrow(150,198,174,198,"value");
      svg+=box(178,172,132,51,"on",decoder,head);
      svg+='<path d="M158 144V155H244V165" stroke="'+tone.on[2]+'" fill="none" stroke-width="1.7"/><path d="M244 169l-4-6h8Z" fill="'+tone.on[2]+'"/>';
      svg+=arrow(244,226,244,244)+box(178,249,132,37,"output",action+" "+name);
    }else{
      svg+=arrow(158,144,158,165)+box(64,169,188,51,"on",decoder,head)+arrow(158,224,158,243)+box(95,248,126,37,"output",action+" "+name);
    }
    graph("actor",316,295,svg);
  }
  for (const example of document.querySelectorAll("[data-robot]")) {
    example.hidden = Number(example.dataset.robot) !== focus;
  }
  const msg=local?"Robot "+focus+" uses its own observation o"+idx+" and any public task variables g. The other robots’ local observations are excluded.":"The joint input o includes all four robots’ public observations and any shared task variables g.";
  const previous = prev.length > 1 ? prev.slice(0,-1).join(", ")+" and "+prev.at(-1) : prev[0];
  const prior=active?" The decoder also receives "+previous+" from this control step.":causal?" Robot 1 acts first, so there is no earlier action to condition on.":" All four actions can be produced in parallel.";
  const history=m.memory?" The "+m.memory+" carries information from earlier control steps in each robot’s own state.":"";
  $("desc").textContent=msg+history+prior;
}
function drawValue(){
  const on=m.objective==="ppo";
  const mobile=$("value").clientWidth<610;
  const info=m.shared?"Shared features":"Public observations";
  const privateInputs=m.shared && m.critic!=="joint"?"+ global and privileged inputs":"+ privileged inputs";
  const extra=on?"":m.memory?"+ joint action + projected actor state":"+ joint action";
  const [enc,scope]=criticEncoder(m);
  const readout=on?"Team V":m.objective==="ddpg"?"Team Q":"Team Q₁, Q₂";
  const head=m.critic==="original"?"Pooled token values":m.critic==="joint"?"One scalar":on||m.objective==="ddpg"?"One pooled head":"Two pooled heads";
  const critic=on?scope:m.objective==="ddpg"?"Action-conditioned":"Shared by both Q heads";
  const height=extra?84:mobile?52:60;
  let svg=box(mobile?40:5,mobile?5:4,236,height,"obs",info,privateInputs,15,extra);
  if(!mobile){
    const y=extra?46:34;
    svg+=arrow(246,y,288,y,"value")+box(294,y-29,172,58,"value",enc,critic)+arrow(472,y,515,y,"value")+box(520,y-29,194,58,"value",readout,head);
    graph("value",720,extra?92:68,svg);
  } else {
    const y=extra?92:60;
    svg+=arrow(158,y,158,y+20,"value")+box(50,y+25,216,52,"value",enc,critic);
    svg+=arrow(158,y+80,158,y+100,"value")+box(50,y+105,216,52,"value",readout,head);
    graph("value",316,y+164,svg);
  }
}
function drawArchitecture() {
  const graph = $("architecture-graph");
  const compact = graph.clientWidth < 630;
  const {svg, name, note} = architecture(m, {compact});
  graph.classList.toggle("compact", compact);
  $("architecture-name").textContent = name;
  graph.innerHTML = svg;
  $("architecture-caption").textContent = note;
}
$("expand").onclick = () => {
  const {svg, name, width, height} = architecture(m);
  $("expanded-name").textContent = name;
  const graph = $("expanded-graph");
  graph.innerHTML = svg;
  graph.style.setProperty("--fit-width", `calc((94dvh - 106px) * ${width/height})`);
  $("architecture-view").showModal();
  graph.scrollTo(0,0);
};
$("close-architecture").onclick = () => $("architecture-view").close();
for (const button of document.querySelectorAll(".save-diagram")) {
  button.onclick = () => {
    const {svg} = architecture(m, {download:true});
    const url = URL.createObjectURL(new Blob([svg], {type:"image/svg+xml;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = m.key+"-architecture.svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
}
function draw() {
  updateLayers(m.key);
  if (!$("overview").hidden) drawArchitecture();
  drawActor();
  drawValue();
}
function syncSelection(key) {
  const url = new URL(location.href);
  url.searchParams.set("variant", key);
  if ($("size").value) url.searchParams.set("size", $("size").value);
  if (!["#execution", "#factorization", "#losses", "#prediction"].includes(url.hash)) {
    url.hash = $("overview").hidden ? "layers" : "architecture";
  }
  history.replaceState(null, "", url);
}
function showEquations(model) {
  const form = policyForm(model);
  const preset = model.family + " · " + model.label;
  $("policy-preset").textContent = preset;
  $("policy-memory").hidden = !model.memory;
  for (const part of document.querySelectorAll("[data-policy]")) {
    part.hidden = !part.dataset.policy.split(" ").includes(form);
  }
  const terms = new Set([model.objective, model.noNop ? "no-nop" : "nop"]);
  if (model.objective === "ppo") terms.add(model.family === "PPO" ? "joint" : "per-robot");
  else terms.add("replay");
  if (form === "causal") terms.add("causal");
  if (model.memory) terms.add("recurrent");
  $("loss-preset").textContent = preset;
  for (const part of document.querySelectorAll("[data-loss]")) {
    part.hidden = !part.dataset.loss.split(" ").some(term => terms.has(term));
  }
}
function selectModel(key, syncUrl=true){
  if (syncUrl) syncSelection(key);
  m=models.find(model=>model.key===key);
  $("family").value=m.family;
  $("model").replaceChildren(...models.filter(model=>model.family===m.family).map(model=>new Option(model.label,model.key)));
  $("model").value=key;
  $("model").disabled=$("model").options.length===1;
  $("key").textContent=key;
  $("lead").textContent=intro[m.family];
  for (const link of $("papers").querySelectorAll("[data-source]")) {
    link.hidden = link.dataset.source !== m.family && link.dataset.source !== m.memory;
  }
  const on=m.objective==="ppo";
  const shared=m.shared&&m.family!=="PPO";
  showEquations(m);
  $("actor-text").textContent=decoding[m.actor]+(m.actor==="qcx"?(m.memory?" The recurrent preset has one QCX block.":" The feed-forward preset has two QCX blocks."):"");
  let crit={joint:"The value head combines the shared public features with privileged inputs.",set:"The critic pools messages from the active robots and combines the pooled message with each robot’s own features.",gated:"A learned gate in the critic encoder determines which features of the pooled message each robot receives. The final value heads use ungated Deep Set interactions.",attention:"Attention allows each robot’s critic features to depend on the other active robots. A Deep Set readout pools the resulting features.",original:"The critic predicts a value for each robot token and averages these predictions to estimate team value."}[m.critic];
  if(shared) crit+=" The actor encoder supplies the public features. The private critic branch also receives public task variables and privileged fields.";
  if(!on)crit+=" The critic trains on the recorded joint action."+(m.objective==="ddpg"?"":" Both Q heads share an encoder that conditions on this action.");
  $("critic-caption").textContent=crit;
  $("objective").textContent=m.family==="PPO"?"PPO compares the likelihood of the joint action under the new and old policies. It multiplies the active robots’ likelihood ratios before clipping. For example, three ratios of 1.1 and a fourth of 1 give a joint ratio of 1.331. MAPPO and MAT clip each robot’s ratio separately.":targets[m.objective];
  if (shared && !on) $("objective").textContent+=" The actor loss differentiates Q only through the sampled action. The critic optimizer applies the combined gradient to the public encoder once per update.";
  $("memory").hidden=!m.memory;
  if (m.memory) {
    const state="Within each layer, robots share "+m.memory+" weights and keep separate states.";
    $("memory").textContent=state+(on
      ? " The actor and critic have independent recurrent weights and states. Action selection requires only the actor’s history and public observations."
      : " The feedforward critic receives a projection of the detached actor state from the last layer. The critic loss trains this projection without propagating gradients through the actor’s memory.");
  }
  if (m.noNop) {
    $("nop").textContent="This preset disables next-observation prediction (NOP) and preserves the actor and critic architectures.";
  } else {
    const source = m.shared
      ? "Policy, value and prediction losses all update the shared public encoder."
      : "The prediction loss updates the critic encoder. The actor encoder is separate.";
    const steps = !nopUsesQFeatures(m)
      ? "The transition model starts from projected encoder features and processes one recorded joint action per step."
      : "The critic features already include the recorded action at time t. The predictor uses their projection for its first prediction at t + 1. The transition model then uses the actions at t + 1 and t + 2 to predict the next two steps.";
    $("nop").textContent = source+" By default, the predictor estimates changes in public observations and the values of binary flags over the next three steps. "+steps+" Future observations provide the training targets. The actor selects actions independently of the predictor.";
  }
  comparisons(m);
  draw();
}
for(const family of new Set(models.map(m=>m.family)))$("family").add(new Option(family,family));
$("size").onchange=()=>{
  syncSelection(m.key);
  updateLayers(m.key);
};
$("family").onchange=()=>selectModel($("family").value==="MAT"?"mat_ind":models.find(m=>m.family===$("family").value).key);
$("model").onchange=()=>selectModel($("model").value);
for(const button of document.querySelectorAll(".pick button"))button.onclick=()=>{
  focus=Number(button.textContent);
  for(const other of document.querySelectorAll(".pick button"))other.setAttribute("aria-pressed",String(other===button));
  drawActor();
};
function restoreView() {
  const key = selection(models);
  const layers = location.hash === "#layers" || location.hash === "#details";
  $("architecture").setAttribute("aria-current", String(!layers));
  $("layers").setAttribute("aria-current", String(layers));
  $("overview").hidden = layers;
  $("lead").hidden = layers;
  $("layer-view").hidden = !layers;
  if (key !== m?.key) selectModel(key, false);
  else draw();
}
$("methods").hidden = false;
restoreView();
window.addEventListener("popstate", restoreView);
new ResizeObserver(draw).observe($("content"));
