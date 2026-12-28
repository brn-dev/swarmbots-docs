import {tone, label, box, architecture} from "./diagrams.js";
import {selection, updateLayers} from "./layers.js";

const $ = id => document.getElementById(id);
const models = JSON.parse($("model-data").textContent);
const intro = {
  PPO:"Proximal policy optimization (PPO) treats the swarm as a single controller. A multilayer perceptron reads the public observations in robot-slot order and produces a feature vector for each robot.",
  MAPPO:"Multi-agent PPO (MAPPO) learns a local controller using a centralized estimate of team value. Every robot runs the same policy using its own observations and any public task information.",
  MAT:"The multi-agent transformer (MAT) presets use PPO to optimize a team objective. They differ in how observations are combined and whether actions are sampled in parallel or in sequence.",
  MADDPG:"Multi-agent deep deterministic policy gradient (MADDPG) learns a deterministic controller for each robot with shared weights. A centralized critic estimates one value for the entire joint action.",
  MATD3:"Multi-agent twin delayed deep deterministic policy gradient (MATD3) uses a local deterministic actor. Two estimates of the same team action value enter the training target.",
  TMATD3:"TMATD3 combines the TD3 update with an attention-based team critic. The two actor variants differ in whether each robot can condition its action on the other robots’ public observations.",
  MASAC:"Multi-agent soft actor-critic (MASAC) learns a stochastic local controller from replay. Its centralized critic combines the robots’ observations and actions through a Deep Set encoder.",
  TMASAC:"Transformer-based multi-agent soft actor-critic (TMASAC) learns a stochastic policy from replay. A transformer in the critic combines information about all active robots and their actions."
};
const decoding = {
  local:"A multilayer perceptron processes each robot separately. Sharing its weights across robots gives each robot the same decision rule. Another robot’s local observation can influence this robot through the environment over time, but there is no direct input path at the current step.",
  joint:"The joint encoder concatenates the padded robot slots and public task variables. A shared head maps each output slot to its action distribution. The encoder’s input width depends on the number of slots, and interchanging two slots can change how their observations are processed.",
  attention:"Self-attention mixes information across active robots. Each robot then has a separate feature vector, which the same action head processes in parallel. The features can reflect the whole swarm even though the head takes no other robot’s sampled action as input.",
  original:"The decoder shifts the action sequence by one position, starting with a zero token. A causal mask limits attention to actions already available in the sequence. Observation features query the resulting representation. All actions reach the simulator together after decoding.",
  qcx:"The query/context decoder (QCX) pairs each earlier action with the corresponding robot’s features. The current robot queries these pairs and then attends to the public features of all active robots. The first robot has no earlier action to query. The simulator advances only after the entire joint action has been assembled."
};
const targets = {
  ppo:"The team value supplies one advantage estimate per world and time step. MAPPO and MAT apply the PPO clipping rule separately to each active robot’s likelihood ratio, using the same team advantage.",
  ddpg:"The critic fits a discounted target from replay using a slowly updated target actor and critic. The actor update differentiates the team value through all active robots’ current actions together. Exploration noise is added during data collection.",
  td3:"TD3 smooths the target actor’s actions with noise and uses the smaller target Q estimate for the bootstrap. Actor updates use the first Q head and, by default, occur once every two critic updates. Gradients pass through the current actions of all active robots.",
  sac:"Soft actor-critic (SAC) samples the next action from the current policy and uses the smaller of two target Q estimates in the bootstrap. The actor balances the smaller online Q estimate against an entropy term. SwarmBots averages action log probabilities over the active robots."
};
function comparisons(m) {
  const key=m.key;
  const items=[];
  function row(id,label,txt) {
    if (key !== id) items.push([id,label,txt]);
  }
  if(m.family==="PPO" || m.family==="MAPPO") {
    row("ppo","PPO","A joint observation encoder and a joint likelihood ratio change both the model and the update.");
    row("mappo__deepset_critic","MAPPO","Local decisions with separate actor and critic encoders. Value and prediction losses update the critic encoder.");
    row("mappo__shared","Shared MAPPO","Value and prediction losses also train the local actor encoder. The actor remains decentralized.");
    row("mat_dec","MAT-DEC","A per-robot actor with attention in the critic instead of Deep Set communication.");
  } else if(m.family==="MAT") {
    row("mat_dec","MAT-DEC","Remove cross-robot attention from the actor. Each robot receives only its own local inputs and the public task variables.");
    row("mat_ind","MAT-IND","Keep observation attention and produce every action in parallel.");
    row("mat_qcx","MAT-QCX","Each robot can also condition on earlier actions from the same control step.");
    row("mat_orig","Original MAT","The decoder uses shifted action tokens. Its critic also has a different value readout, so this comparison changes more than decoding.");
    if (key.includes("ind") || key.includes("qcx")) {
      const prefix=key.split("__")[0];
      row(prefix+"__shared","Shared encoder","Critic and prediction losses update the actor’s public representation.");
      row(prefix+"__lstm","LSTM","Add temporal memory to the actor and critic."+(prefix==="mat_qcx"?" The recurrent decoder also has one block instead of two.":""));
    }
  } else {
    const sac=m.objective==="sac";
    const team=sac?"TMASAC":"TMATD3";
    const base=sac?"MASAC":"MATD3";
    row(base.toLowerCase()+"__deepset_critic",base,"A per-robot actor and a centralized Deep Set critic encoder.");
    row(team.toLowerCase()+"_dec",team+"-Dec","The same local actor as "+base+" with cross-robot attention in the critic encoder.");
    row(team.toLowerCase(),team,"Cross-robot attention in the actor as well as the critic. The action heads operate in parallel.");
    if (sac) row("tmasac__slstm","TMASAC · sLSTM","Temporal memory changes the actor and gives the critic an additional input.");
    else row("maddpg__deepset_critic","MADDPG","One Q head and a deterministic target action, without TD3’s delay or smoothing.");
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
function drawActor(){
  const local=m.actor==="local", causal=m.actor==="qcx" || m.actor==="original";
  const mobile=$("actor").clientWidth < 610;
  const encoder=local?"Local MLP":m.actor==="joint"?"Joint MLP":"Self-attention";
  const decoder=m.actor==="qcx"?"QCX decoder":m.actor==="original"?"MAT decoder":"Action head";
  const prev=Array.from({length:focus-1},(_,i)=>"a"+sub[i+1]);
  const active=causal && prev.length>0;
  const name="a"+sub[focus], idx=sub[focus];
  const data = (x,y) => [1,2,3,4].map((n,i)=>box(x+i*38,y,32,32,local&&focus!==n?"off":"obs","o"+sub[n])).join("")+box(x+158,y,32,32,"obs","g");
  const extra=m.memory?"with "+m.memory+" history":local?"One robot":m.actor==="joint"?"Flattened slots":"Across robots";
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
  const msg=local?"Robot "+focus+" uses its own observation o"+idx+" and any public task variables g. The other robots’ local observations are excluded.":"All four robots’ public observations and any shared task variables g can influence "+name+".";
  const previous = prev.length > 1 ? prev.slice(0,-1).join(", ")+" and "+prev.at(-1) : prev[0];
  const prior=active?" The decoder also receives "+previous+" from this control step.":causal?" Robot 1 acts first, so there is no earlier action to condition on.":" All four actions can be produced in parallel.";
  $("desc").textContent=msg+prior;
}
function drawValue(){
  const on=m.objective==="ppo";
  const mobile=$("value").clientWidth<610;
  const info=m.shared?"Public features":"Public observations";
  const extra=(on?"":"Joint action")+(m.memory&&!on?" + actor state":"");
  const enc={joint:"Value MLP",attention:"Self-attention",original:"Self-attention",set:"Deep Set",gated:"Gated Deep Set"}[m.critic];
  const readout=on?"Team V":m.objective==="ddpg"?"Team Q":"Team Q₁, Q₂";
  const head=m.critic==="original"?"Pooled token values":m.critic==="joint"?"One scalar":on||m.objective==="ddpg"?"One pooled head":"Two pooled heads";
  const critic=m.memory&&on?"with LSTM history":on?"Centralized critic":"One Q encoder";
  let svg="";
  if(!mobile){
    svg+=box(5,4,236,extra?84:60,"obs",info,"+ privileged inputs");
    if(extra)svg+=label(123,76,"+ "+extra,13,tone.obs[2]);
    const y=extra?46:34;
    svg+=arrow(246,y,288,y,"value")+box(294,y-29,172,58,"value",enc,critic)+arrow(472,y,515,y,"value")+box(520,y-29,194,58,"value",readout,head);
    graph("value",720,extra?92:68,svg);
  } else {
    svg+=box(40,5,236,extra?84:52,"obs",info,"+ privileged inputs");
    if(extra) svg+=label(158,77,"+ "+extra,13,tone.obs[2]);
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
  url.hash = $("overview").hidden ? "layers" : "architecture";
  history.replaceState(null, "", url);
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
  const on=m.objective==="ppo";
  const shared=m.shared&&m.family!=="PPO";
  const causal=["qcx","original"].includes(m.actor);
  $("actor-text").textContent=decoding[m.actor]+(m.actor==="qcx"?(m.memory?" The recurrent preset has one QCX block.":" The feed-forward preset has two QCX blocks."):"");
  let crit={joint:"The shared public features feed the value head together with the privileged inputs.",set:"The critic pools messages from the active robots and combines the pooled result with each robot’s own features.",gated:"A learned gate controls how much of the pooled message each robot receives. Only the encoder uses these gates. The final value heads use ordinary Deep Set interactions.",attention:"Attention lets each robot’s critic features depend on the other active robots. A Deep Set readout pools the resulting features.",original:"The critic predicts a value for each robot token and pools these predictions to estimate one team value."}[m.critic];
  if(shared) crit+=" Public features come from the actor encoder. The critic also receives public task variables and privileged fields in its private branch.";
  if(!on)crit+=" Critic fitting uses the recorded joint action."+(m.objective==="ddpg"?"":" The two Q heads share the same action-conditioned encoder.");
  $("critic-caption").textContent=crit;
  $("objective").textContent=m.family==="PPO"?"PPO compares the old and new likelihood of the whole joint action. It multiplies the active robots’ probability ratios before clipping. With three ratios of 1.1 and a fourth of 1, the joint ratio is 1.331. MAPPO and MAT apply clipping to each robot’s ratio separately.":targets[m.objective];
  if (causal) $("objective").textContent+=" A robot’s likelihood in an autoregressive decoder is conditional on the earlier recorded actions.";
  $("memory").hidden=!m.memory;
  $("memory").textContent=on?"The actor and critic maintain separate histories across control steps. The actor can run without the privileged critic.":(m.memory==="sLSTM"?"The actor uses headwise sLSTM memory.":"The actor uses dense LSTM memory.")+" The critic receives a projection of the detached actor state. The critic loss can train the projection without propagating through the actor’s memory. This comparison therefore also changes the critic’s inputs.";
  if (m.noNop) {
    $("nop").textContent="This preset disables next-observation prediction (NOP). The actor and critic retain their main architecture.";
  } else {
    const source = m.shared
      ? "Policy, value and prediction losses all update the shared public encoder."
      : "The prediction loss updates the critic encoder. The actor encoder is separate.";
    const steps = on
      ? "The transition model starts from the projected features and processes one recorded joint action per step."
      : "The critic features already include the recorded action at time t. Their projection provides the first prediction at t + 1. The transition model then uses the actions at t + 1 and t + 2 to predict the following two steps.";
    $("nop").textContent = source+" By default, the predictor estimates changes in public observations and the values of binary flags over three steps. "+steps+" Future observations serve as training targets. Action selection does not require the predictor.";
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
  $("layer-view").hidden = !layers;
  if (key !== m?.key) selectModel(key, false);
  else draw();
}
$("methods").hidden = false;
restoreView();
window.addEventListener("popstate", restoreView);
new ResizeObserver(draw).observe($("content"));
