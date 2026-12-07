const PEOPLE = {
  hector: {id:"hector", name:"Héctor", initials:"H", target:40, color:"#229ed0", soft:"#dff7ff", role:"Administrador"},
  crismar: {id:"crismar", name:"Crismar", initials:"C", target:40, color:"#d84f9d", soft:"#ffe0f2", role:"Administradora"},
  victoria: {id:"victoria", name:"Victoria", initials:"V", target:20, color:"#805bd6", soft:"#eee5ff", role:"Participante"}
};
const AREAS = {
  cocina:{label:"Cocina",icon:"🍽️"},
  bano:{label:"Baño",icon:"🧼"},
  lavandero:{label:"Lavandero",icon:"🧺"},
  sala:{label:"Sala",icon:"🛋️"},
  balcon:{label:"Balcón",icon:"🪴"},
  general:{label:"General",icon:"🏠"}
};
const STORE_KEY = "tareas-familiares-demo-v1";
let state = loadState();
let activeUser = localStorage.getItem("tf-active-user") || "hector";
let currentView = "home";
let taskFilter = "all";
let deferredInstallPrompt = null;
let reminderTimer = null;

function localDateTime(hours=18, minutes=0, offsetDays=0){
  const d = new Date(); d.setDate(d.getDate()+offsetDays); d.setHours(hours,minutes,0,0);
  const pad=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function toLocalInput(value){
  if(!value)return localDateTime(18);
  const d=new Date(value),pad=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function loadState(){
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw);
  } catch(e){}
  const seed = [
    {id:uid(),title:"Lavar los platos y dejar el fregadero limpio",area:"cocina",minutes:20,assignee:"crismar",assignmentMode:"random",visibility:"shared",childSafe:true,dueAt:localDateTime(18),recurrence:"daily",status:"pending",createdBy:"hector",createdAt:new Date().toISOString(),description:""},
    {id:uid(),title:"Ordenar la sala y acomodar los cojines",area:"sala",minutes:15,assignee:"victoria",assignmentMode:"random",visibility:"shared",childSafe:true,dueAt:localDateTime(17),recurrence:"daily",status:"pending",createdBy:"crismar",createdAt:new Date().toISOString(),description:""},
    {id:uid(),title:"Limpiar el baño",area:"bano",minutes:30,assignee:"hector",assignmentMode:"exclusive",visibility:"shared",childSafe:false,dueAt:localDateTime(19),recurrence:"weekly",status:"pending",createdBy:"crismar",createdAt:new Date().toISOString(),description:"Usar productos de limpieza siguiendo las instrucciones."},
    {id:uid(),title:"Separar la ropa por colores",area:"lavandero",minutes:15,assignee:"victoria",assignmentMode:"random",visibility:"shared",childSafe:true,dueAt:localDateTime(18,30),recurrence:"weekly",status:"pending",createdBy:"hector",createdAt:new Date().toISOString(),description:"Pedir ayuda si hay dudas."},
    {id:uid(),title:"Barrer el balcón",area:"balcon",minutes:15,assignee:"crismar",assignmentMode:"random",visibility:"shared",childSafe:true,dueAt:localDateTime(20),recurrence:"weekly",status:"pending",createdBy:"hector",createdAt:new Date().toISOString(),description:"No acercarse al borde ni subirse a sillas."}
  ];
  const s={tasks:seed,comments:[],reactions:[],reminders:{},demo:true};
  localStorage.setItem(STORE_KEY,JSON.stringify(s)); return s;
}
function uid(){return "t_"+Math.random().toString(36).slice(2,10)+Date.now().toString(36)}
function save(){localStorage.setItem(STORE_KEY,JSON.stringify(state))}
function person(id){return PEOPLE[id]||PEOPLE.hector}
function isAdmin(){return activeUser==="hector"||activeUser==="crismar"}
function canSee(task){return task.visibility==="shared" || isAdmin() || task.assignee===activeUser}
function visibleTasks(){return state.tasks.filter(canSee)}
function taskStatus(t){
  if(t.status==="completed") return "completed";
  if(t.dueAt && new Date(t.dueAt)<new Date()) return "overdue";
  return "pending";
}
function fmtDate(value,opts={weekday:"short",day:"numeric",month:"short"}){
  if(!value)return "Sin fecha";
  return new Date(value).toLocaleDateString("es-AR",opts);
}
function fmtTime(value){return value?new Date(value).toLocaleTimeString("es-AR",{hour:"2-digit",minute:"2-digit"}):"Sin hora"}
function escapeHTML(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function toast(message){
  const root=document.getElementById("toastRoot"),el=document.createElement("div");
  el.className="toast";el.textContent=message;root.appendChild(el);setTimeout(()=>el.remove(),3200);
}
function initials(id){return person(id).initials}
function memberAvatar(id){const p=person(id);return `<span class="member-avatar" style="background:${p.soft};color:${p.color}">${p.initials}</span>`}
function getWeekStart(date=new Date()){
  const d=new Date(date);d.setHours(0,0,0,0);const day=(d.getDay()+6)%7;d.setDate(d.getDate()-day);return d;
}
function isThisWeek(t){
  const d=new Date(t.dueAt||t.createdAt||Date.now()),start=getWeekStart(),end=new Date(start);end.setDate(end.getDate()+7);
  return d>=start&&d<end;
}
function weeklyTotals(){
  const totals={hector:0,crismar:0,victoria:0};
  state.tasks.filter(isThisWeek).forEach(t=>totals[t.assignee]=(totals[t.assignee]||0)+(Number(t.minutes)||0));
  return totals;
}
function assignRandom(minutes,childSafe){
  const candidates=childSafe?["hector","crismar","victoria"]:["hector","crismar"];
  const totals=weeklyTotals(),total=Object.values(totals).reduce((a,b)=>a+b,0);
  const projected=total+minutes;
  const weights=candidates.map(id=>{
    const target=projected*(person(id).target/100);
    return Math.max(0,target-(totals[id]||0));
  });
  let sum=weights.reduce((a,b)=>a+b,0);
  if(sum<=0){
    const ratios=candidates.map(id=>(totals[id]||0)/Math.max(1,person(id).target));
    const min=Math.min(...ratios);
    return candidates.filter((id,i)=>Math.abs(ratios[i]-min)<0.0001)[Math.floor(Math.random()*candidates.filter((id,i)=>Math.abs(ratios[i]-min)<0.0001).length)];
  }
  let r=Math.random()*sum;
  for(let i=0;i<candidates.length;i++){r-=weights[i];if(r<=0)return candidates[i]}
  return candidates[candidates.length-1];
}
function taskCard(t){
  const p=person(t.assignee),status=taskStatus(t),area=AREAS[t.area]||AREAS.general;
  const statusText=status==="completed"?"Completada":status==="overdue"?"Vencida":"Pendiente";
  const due=fmtDate(t.dueAt,{day:"numeric",month:"short"})+" · "+fmtTime(t.dueAt);
  return `<article class="task-card">
    <div class="task-symbol">${area.icon}</div>
    <div class="task-card-main">
      <div class="task-card-title"><strong>${escapeHTML(t.title)}</strong><span class="pill ${status}">${statusText}</span></div>
      <div class="task-details">${area.label} · ${t.minutes} min · ${due}<br>${t.visibility==="shared"?"Visible para todos":"Personal"} · ${t.childSafe?"Apta para Victoria":"Solo adultos"}</div>
      <div class="task-card-bottom"><span class="assignee">${memberAvatar(t.assignee)} ${p.name} · Responsable</span>
      ${status!=="completed"&&t.assignee===activeUser?`<button class="task-mini-btn done" data-evidence="${t.id}">＋ Evidencia y completar</button>`:""}
      ${status==="completed"?`<span class="small-muted">Terminada ${fmtDate(t.completedAt,{day:"numeric",month:"short"})}</span>`:""}
      ${isAdmin()?`<span class="admin-task-actions"><button class="task-mini-btn" data-edit-task="${t.id}">Editar</button><button class="task-mini-btn" data-delete-task="${t.id}">Eliminar</button></span>`:""}
      </div>
    </div>
  </article>`;
}
function render(){
  const root=document.getElementById("viewRoot");
  document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===currentView));
  document.querySelectorAll(".admin-only").forEach(b=>b.classList.toggle("hidden",!isAdmin()));
  const viewFns={home:renderHome,tasks:renderTasks,wall:renderWall,calendar:renderCalendar,stats:renderStats,admin:renderAdmin};
  if(currentView==="admin"&&!isAdmin())currentView="home";
  root.innerHTML=(viewFns[currentView]||renderHome)();
  document.getElementById("activeUserName").textContent=person(activeUser).name;
  document.getElementById("userAvatar").textContent=initials(activeUser);
  document.getElementById("activeUserSelect").value=activeUser;
  document.querySelector(".user-avatar").style.background=person(activeUser).soft;
  document.querySelector(".user-avatar").style.color=person(activeUser).color;
}
function heading(eyebrow,title,sub,button=""){
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p class="subtitle">${sub}</p></div>${button}</div>`;
}
function statCard(icon,label,value,foot,color="#397ed0",soft="#eaf2fc"){
  return `<div class="card stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon" style="color:${color};background:${soft}">${icon}</span></div><div class="stat-number">${value}</div><div class="stat-foot">${foot}</div></div>`;
}
function renderHome(){
  const tasks=visibleTasks(),pending=tasks.filter(t=>t.status!=="completed"),mine=pending.filter(t=>t.assignee===activeUser),done=tasks.filter(t=>t.status==="completed"),today=pending.filter(t=>new Date(t.dueAt).toDateString()===new Date().toDateString()).sort((a,b)=>new Date(a.dueAt)-new Date(b.dueAt));
  const totals=weeklyTotals(),total=Object.values(totals).reduce((a,b)=>a+b,0);
  const greeting=activeUser==="victoria"?"¡Hola, Victoria!":`¡Hola, ${person(activeUser).name}!`;
  const btn=isAdmin()?`<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>`:"";
  return `${heading("RESUMEN FAMILIAR",greeting,"¡Pequeñas tareas, grandes logros en equipo!",btn)}
    <section class="home-hero">
      <div class="hero-copy">
        <span class="hero-tag">✦ NUESTRO EQUIPO</span>
        <h2>¡En esta casa,<br>todos sumamos!</h2>
        <p>Nos ayudamos, compartimos y celebramos cada logro.</p>
        <div class="hero-chips"><span>💜 En familia</span><span>⭐ Paso a paso</span></div>
      </div>
      <img class="hero-illustration" src="./illustrations/family-home.svg" alt="Ilustración de una familia feliz frente a su casa">
      <span class="hero-sparkle sparkle-one">✦</span><span class="hero-sparkle sparkle-two">✳</span>
    </section>
    <div class="grid stats-grid">
      ${statCard("☑","Pendientes",pending.length,"En el espacio familiar")}
      ${statCard("◷","Mis tareas",mine.length,"Asignadas a ti","#c8872d","#fff4e4")}
      ${statCard("✓","Completadas",done.length,"En el historial","#199879","#e8f6f1")}
      ${statCard("◔","Esfuerzo semanal",total+" min","Tiempo estimado asignado","#7a68bd","#f0edfb")}
    </div>
    <div class="grid dashboard-grid">
      <section class="card">
        <div class="section-head"><div><h2>Lo que toca hoy <span class="title-sticker">☀️</span></h2><p>${fmtDate(new Date().toISOString(),{weekday:"long",day:"numeric",month:"long"})}</p></div><button class="text-link" data-view="tasks">Ver todas →</button></div>
        ${today.length?`<div class="task-list">${today.slice(0,6).map(t=>`<div class="task-row"><div class="task-symbol">${(AREAS[t.area]||AREAS.general).icon}</div><div class="task-copy"><strong>${escapeHTML(t.title)}</strong><small>${person(t.assignee).name} · ${fmtTime(t.dueAt)} · ${t.minutes} min</small></div><span class="pill ${taskStatus(t)}">${taskStatus(t)==="overdue"?"Vencida":"Pendiente"}</span>${t.assignee===activeUser?`<button class="task-mini-btn done" data-evidence="${t.id}">Hacer</button>`:""}</div>`).join("")}</div>`:`<div class="empty-state"><div class="emoji">🌿</div><strong>¡Todo tranquilo por ahora!</strong><p>No hay tareas pendientes para hoy.</p></div>`}
      </section>
      <section class="card balance-card">
        <div class="section-head"><div><h2>Equilibrio familiar <span class="title-sticker">🌈</span></h2><p>Distribución de esfuerzo esta semana</p></div></div>
        <div class="member-list">${Object.keys(PEOPLE).map(id=>{
          const p=person(id),pct=total?Math.round(totals[id]/total*100):0;
          return `<div><div class="member-line">${memberAvatar(id)}<div><div class="member-name">${p.name}</div><div class="member-meta">${totals[id]} min · objetivo ${p.target}%</div></div><div class="member-percent">${pct}%</div></div><div class="progress-track"><div class="progress-fill" style="width:${Math.min(100,pct)}%;background:${p.color}"></div></div></div>`;
        }).join("")}</div>
        <div class="hint">La distribución se calcula por minutos estimados, no por cantidad de tareas. Las tareas no aptas para Victoria se asignan únicamente a los adultos.</div>
      </section>
    </div>`;
}
function renderTasks(){
  const tasks=visibleTasks().sort((a,b)=>new Date(a.dueAt)-new Date(b.dueAt));
  const filtered=tasks.filter(t=>taskFilter==="all"||(taskFilter==="mine"&&t.assignee===activeUser)||(taskFilter==="pending"&&t.status!=="completed")||(taskFilter==="completed"&&t.status==="completed"));
  return `${heading("ORGANIZACIÓN","Mis tareas","Consulta responsables, fechas y evidencias.",isAdmin()?`<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>`:"")}
    <div class="filter-row">${[["all","Todas"],["mine","Asignadas a mí"],["pending","Pendientes"],["completed","Completadas"]].map(([v,l])=>`<button class="filter-chip ${taskFilter===v?"active":""}" data-filter="${v}">${l}</button>`).join("")}</div>
    <div class="task-list">${filtered.length?filtered.map(taskCard).join(""):`<div class="empty-state"><div class="emoji">🧹</div><strong>No hay tareas en esta vista</strong><p>Cuando haya nuevas actividades, aparecerán aquí.</p></div>`}</div>`;
}
function renderWall(){
  const posts=state.tasks.filter(t=>t.status==="completed"&&t.beforePhoto&&t.afterPhoto&&canSee(t)).sort((a,b)=>new Date(b.completedAt)-new Date(a.completedAt));
  return `${heading("MOMENTOS DEL HOGAR","Muro familiar","Un espacio para compartir los logros de la casa.")}
    ${posts.length?`<div class="feed-grid">${posts.map(t=>{
      const p=person(t.assignee),comments=state.comments.filter(c=>c.taskId===t.id),liked=state.reactions.some(r=>r.taskId===t.id&&r.userId===activeUser);
      return `<article class="card feed-card"><div class="feed-header">${memberAvatar(t.assignee)}<div><strong>${p.name}</strong><small>${fmtDate(t.completedAt,{day:"numeric",month:"long"})} · ${fmtTime(t.completedAt)}</small></div></div>
        <div class="feed-photos"><div class="feed-photo"><img src="${t.beforePhoto}" alt="Antes"><span>ANTES</span></div><div class="feed-photo"><img src="${t.afterPhoto}" alt="Después"><span>DESPUÉS</span></div></div>
        <div class="feed-body"><strong>${escapeHTML(t.title)}</strong><p>${escapeHTML(t.completionNote||"¡Una tarea más hecha en equipo!")}</p>
          <div class="feed-actions"><button class="${liked?"liked":""}" data-like="${t.id}">${liked?"♥":"♡"} ${state.reactions.filter(r=>r.taskId===t.id).length} Me gusta</button><button data-focus-comment="${t.id}">▢ ${comments.length} Comentarios</button></div>
          <div class="comment-list">${comments.slice(-3).map(c=>`<div class="comment"><strong>${person(c.userId).name}:</strong> ${escapeHTML(c.text)}</div>`).join("")}</div>
          <form class="comment-form" data-comment="${t.id}"><input name="comment" placeholder="Escribe un comentario..." maxlength="300" required><button>Publicar</button></form>
        </div></article>`;
    }).join("")}</div>`:`<div class="card empty-state"><div class="emoji">📸</div><strong>El muro está esperando sus primeras fotos</strong><p>Cuando alguien complete una tarea con fotos del antes y después, aparecerá aquí.</p></div>`}`;
}
function renderCalendar(){
  const tasks=visibleTasks().filter(t=>t.status!=="completed").sort((a,b)=>new Date(a.dueAt)-new Date(b.dueAt));
  const groups={};
  tasks.forEach(t=>{const key=new Date(t.dueAt).toDateString();(groups[key]??=[]).push(t)});
  const html=Object.entries(groups).map(([key,list])=>`<div class="day-group"><div class="day-label"><strong>${fmtDate(key,{weekday:"short",day:"numeric"})}</strong><small>${list.length} tareas</small></div><div class="day-tasks">${list.map(t=>`<div class="calendar-task"><span>${(AREAS[t.area]||AREAS.general).icon}</span><div><strong>${escapeHTML(t.title)}</strong><small>${person(t.assignee).name} · ${t.minutes} min</small></div><span class="spacer"></span><span class="pill ${taskStatus(t)}">${fmtTime(t.dueAt)}</span></div>`).join("")}</div></div>`).join("");
  return `${heading("PLANIFICACIÓN","Calendario familiar","Próximas tareas y horarios.")}<div class="card"><div class="calendar-list">${html||`<div class="empty-state"><div class="emoji">🗓️</div><strong>Sin tareas programadas</strong><p>Las nuevas actividades aparecerán en este calendario.</p></div>`}</div></div>`;
}
function renderStats(){
  const totals=weeklyTotals(),total=Object.values(totals).reduce((a,b)=>a+b,0),tasks=state.tasks.filter(isThisWeek),completed=tasks.filter(t=>t.status==="completed").length;
  return `${heading("SEGUIMIENTO","Estadísticas","Una visión transparente del esfuerzo familiar.")}
    <div class="grid stats-grid">${statCard("◷","Minutos asignados",total,"Esta semana")}${statCard("✓","Tareas terminadas",completed,"De "+tasks.length+" asignadas","#199879","#e8f6f1")}${statCard("↗","Cumplimiento",tasks.length?Math.round(completed/tasks.length*100)+"%":"0%","Tareas completadas","#7a68bd","#f0edfb")}${statCard("♧","Integrantes",3,"Dos administradores y una participante","#c8872d","#fff4e4")}</div>
    <div class="grid stats-panels">
      <section class="card"><h2>Distribución real</h2><p class="subtitle">Porcentaje del tiempo estimado asignado esta semana.</p>
        ${Object.keys(PEOPLE).map(id=>{const p=person(id),pct=total?Math.round(totals[id]/total*100):0;return `<div class="distribution-row"><div class="distribution-head"><span>${p.name} <small>· objetivo ${p.target}%</small></span><span>${pct}% · ${totals[id]} min</span></div><div class="distribution-bar"><span style="width:${pct}%;background:${p.color}"></span></div></div>`}).join("")}
      </section>
      <section class="card"><h2>Reglas de equilibrio</h2><div class="hint">Objetivo familiar: 40% Héctor, 40% Crismar y 20% Victoria, medido por minutos estimados.</div><hr class="soft"><p class="small-muted">• La asignación aleatoria favorece a quien tenga mayor déficit frente a su objetivo.</p><p class="small-muted">• Las tareas no aptas para Victoria solo se asignan a adultos.</p><p class="small-muted">• Las tareas exclusivas cuentan dentro de la carga de su responsable.</p><p class="small-muted">• Las cifras de este prototipo son locales y demostrativas.</p></section>
    </div>`;
}
function renderAdmin(){
  if(!isAdmin())return renderHome();
  return `${heading("PANEL DE CONTROL","Administración","Héctor y Crismar pueden gestionar las tareas.",`<button class="primary-btn" data-action="new-task">＋ Nueva tarea</button>`)}
    <div class="grid admin-grid">
      <section class="card"><div class="section-head"><div><h2>Crear una actividad</h2><p>Define cómo se asignará y cuándo debe hacerse.</p></div><span class="pill completed">Administrador</span></div>
        ${taskFormHTML("adminTaskForm")}
      </section>
      <section class="card"><h2>Reglas de asignación</h2><div class="member-list">${Object.keys(PEOPLE).map(id=>{const p=person(id);return `<div class="member-line">${memberAvatar(id)}<div><div class="member-name">${p.name}</div><div class="member-meta">${p.role}</div></div><div class="member-percent">${p.target}%</div></div>`}).join("")}</div>
        <div class="hint">Una tarea compartida es visible para todos, pero tiene un solo responsable. Una tarea personal solo la ve su responsable y los administradores.</div>
        <hr class="soft"><h3>Protección de Victoria</h3><p class="small-muted">Las tareas marcadas como “Solo adultos” nunca se asignarán aleatoriamente a Victoria. Si una tarea se asigna exclusivamente a Victoria, debe marcarse como apta para ella.</p>
      </section>
    </div>`;
}
function taskFormHTML(id){
  return `<form id="${id}" class="form-grid">
    <div class="field full"><label for="taskTitle">Nombre de la tarea</label><input id="taskTitle" name="title" placeholder="Ej. Limpiar la cocina" required maxlength="100"></div>
    <div class="field"><label>Área del hogar</label><select name="area">${Object.entries(AREAS).map(([k,v])=>`<option value="${k}">${v.icon} ${v.label}</option>`).join("")}</select></div>
    <div class="field"><label>Tiempo estimado</label><select name="minutes"><option value="10">10 minutos</option><option value="15">15 minutos</option><option value="20" selected>20 minutos</option><option value="30">30 minutos</option><option value="45">45 minutos</option><option value="60">1 hora</option><option value="90">1 hora y media</option></select></div>
    <div class="field"><label>Visibilidad</label><select name="visibility"><option value="shared">Compartida · visible para todos</option><option value="personal">Personal · responsable y admins</option></select></div>
    <div class="field"><label>Asignación</label><select name="assignmentMode" class="assignment-mode"><option value="random">Aleatoria ponderada</option><option value="exclusive">Exclusiva de una persona</option></select></div>
    <div class="field exclusive-field hidden"><label>Responsable exclusivo</label><select name="assignee"><option value="hector">Héctor</option><option value="crismar">Crismar</option><option value="victoria">Victoria</option></select></div>
    <div class="field"><label>Fecha y hora límite</label><input type="datetime-local" name="dueAt" value="${localDateTime(18)}" required></div>
    <div class="field"><label>Repetición</label><select name="recurrence"><option value="none">No se repite</option><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option></select></div>
    <div class="field full"><label>Instrucciones (opcional)</label><textarea name="description" placeholder="Detalles para realizar la tarea de forma segura..."></textarea></div>
    <div class="field full"><label class="checkline"><input type="checkbox" name="childSafe" checked> Esta tarea es apropiada para Victoria (12 años). No marcar si implica químicos, herramientas peligrosas, alturas, calor o cargas pesadas.</label></div>
    <div class="field full"><button class="primary-btn" type="submit">Crear y asignar tarea →</button><p class="small-muted">La asignación aleatoria utiliza el tiempo estimado y la carga semanal de cada integrante.</p></div>
  </form>`;
}
function openNewTaskModal(){
  if(!isAdmin())return;
  document.getElementById("modalRoot").innerHTML=`<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2 id="modalTitle">Nueva tarea</h2></div><button class="close-btn" data-close-modal>×</button></div>${taskFormHTML("newTaskForm")}</div></div>`;
}
function addTask(form){
  const fd=new FormData(form),title=String(fd.get("title")||"").trim(),minutes=Number(fd.get("minutes")),childSafe=fd.get("childSafe")==="on",mode=fd.get("assignmentMode");
  if(!title)return;
  let assignee;
  if(mode==="exclusive"){
    assignee=fd.get("assignee");
    if(assignee==="victoria"&&!childSafe){toast("Esta tarea no puede asignarse a Victoria. Márcala como apta solo si es segura.");return}
  }else assignee=assignRandom(minutes,childSafe);
  const values={title,area:fd.get("area"),minutes,assignee,assignmentMode:mode,visibility:fd.get("visibility"),childSafe,dueAt:new Date(fd.get("dueAt")).toISOString(),recurrence:fd.get("recurrence"),description:String(fd.get("description")||"")};
  const editId=form.dataset.editTaskId;
  if(editId){
    const existing=state.tasks.find(t=>t.id===editId);
    if(!existing)return;
    Object.assign(existing,values);
    toast(`Tarea actualizada. Responsable: ${person(assignee).name}.`);
  }else{
    state.tasks.push({id:uid(),...values,status:"pending",createdBy:activeUser,createdAt:new Date().toISOString()});
    toast(`Tarea asignada a ${person(assignee).name}.`);
  }
  save();document.getElementById("modalRoot").innerHTML="";currentView="tasks";render();
}

function openEditTaskModal(taskId){
  if(!isAdmin())return;
  const t=state.tasks.find(x=>x.id===taskId);if(!t)return;
  document.getElementById("modalRoot").innerHTML=`<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2>Editar tarea</h2></div><button class="close-btn" data-close-modal>×</button></div>${taskFormHTML("editTaskForm")}</div></div>`;
  const form=document.getElementById("editTaskForm");form.dataset.editTaskId=t.id;
  form.elements.title.value=t.title;form.elements.area.value=t.area;form.elements.minutes.value=String(t.minutes);form.elements.visibility.value=t.visibility;form.elements.assignmentMode.value=t.assignmentMode;form.elements.assignee.value=t.assignee;form.elements.dueAt.value=toLocalInput(t.dueAt);form.elements.recurrence.value=t.recurrence||"none";form.elements.description.value=t.description||"";form.elements.childSafe.checked=!!t.childSafe;
  updateAssignmentField(form);
}
function deleteTask(taskId){
  if(!isAdmin())return;
  const t=state.tasks.find(x=>x.id===taskId);if(!t)return;
  if(!window.confirm(`¿Eliminar la tarea “${t.title}”?`))return;
  state.tasks=state.tasks.filter(x=>x.id!==taskId);state.comments=state.comments.filter(x=>x.taskId!==taskId);state.reactions=state.reactions.filter(x=>x.taskId!==taskId);save();render();toast("Tarea eliminada.");
}

function openEvidenceModal(taskId){
  const t=state.tasks.find(x=>x.id===taskId);if(!t||t.assignee!==activeUser)return;
  document.getElementById("modalRoot").innerHTML=`<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">EVIDENCIA FOTOGRÁFICA</div><h2>Completar tarea</h2><p class="subtitle">${escapeHTML(t.title)}</p></div><button class="close-btn" data-close-modal>×</button></div>
    <form id="evidenceForm" data-task-id="${t.id}">
      <div class="photo-upload-grid">
        <div class="photo-upload"><div>📷</div><strong>Foto del antes</strong><small>Cómo estaba el espacio</small><input type="file" name="before" accept="image/*" capture="environment" required><img class="preview-img" alt="Vista previa antes"></div>
        <div class="photo-upload"><div>✨</div><strong>Foto del después</strong><small>Cómo quedó al terminar</small><input type="file" name="after" accept="image/*" capture="environment" required><img class="preview-img" alt="Vista previa después"></div>
      </div>
      <div class="field" style="margin-top:14px"><label>Comentario para la familia (opcional)</label><textarea name="note" maxlength="300" placeholder="¡Listo! La cocina quedó limpia."></textarea></div>
      <p class="small-muted">Las dos fotografías son necesarias para completar la tarea. En este prototipo se guardan localmente en este dispositivo.</p>
      <button class="primary-btn" style="width:100%;margin-top:10px" type="submit">Publicar evidencia y completar</button>
    </form></div></div>`;
}
function compressImage(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=reject;
    reader.onload=()=>{
      const img=new Image();img.onerror=reject;
      img.onload=()=>{
        const max=1000,scale=Math.min(1,max/Math.max(img.width,img.height)),canvas=document.createElement("canvas");
        canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);
        canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
        resolve(canvas.toDataURL("image/jpeg",.68));
      };
      img.src=reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function completeTask(form){
  const task=state.tasks.find(t=>t.id===form.dataset.taskId),fd=new FormData(form),before=fd.get("before"),after=fd.get("after");
  if(!task||!before?.size||!after?.size){toast("Debes adjuntar las dos fotografías.");return}
  const submit=form.querySelector("button[type=submit]");submit.disabled=true;submit.textContent="Procesando fotografías…";
  try{
    task.beforePhoto=await compressImage(before);task.afterPhoto=await compressImage(after);
    task.completionNote=String(fd.get("note")||"");task.status="completed";task.completedAt=new Date().toISOString();
    if(task.recurrence&&task.recurrence!=="none"){
      const next=new Date(task.dueAt);
      if(task.recurrence==="daily")next.setDate(next.getDate()+1);
      if(task.recurrence==="weekly")next.setDate(next.getDate()+7);
      if(task.recurrence==="monthly")next.setMonth(next.getMonth()+1);
      const copy={...task,id:uid(),status:"pending",dueAt:next.toISOString(),createdAt:new Date().toISOString(),completedAt:null,beforePhoto:null,afterPhoto:null,completionNote:null};
      state.tasks.push(copy);
    }
    save();document.getElementById("modalRoot").innerHTML="";currentView="wall";render();toast("¡Tarea completada y publicada en el muro!");
  }catch(e){submit.disabled=false;submit.textContent="Publicar evidencia y completar";toast("No se pudieron procesar las fotos. Intenta con imágenes más pequeñas.")}
}
function postComment(taskId,text){
  const value=text.trim();if(!value)return;
  state.comments.push({id:uid(),taskId,userId:activeUser,text:value,createdAt:new Date().toISOString()});save();render();
}
function toggleLike(taskId){
  const idx=state.reactions.findIndex(r=>r.taskId===taskId&&r.userId===activeUser);
  if(idx>=0)state.reactions.splice(idx,1);else state.reactions.push({taskId,userId:activeUser});
  save();render();
}
function updateAssignmentField(form){
  const mode=form.querySelector(".assignment-mode"),field=form.querySelector(".exclusive-field");
  if(mode&&field)field.classList.toggle("hidden",mode.value!=="exclusive");
}
function showNotification(title,body){
  if("Notification" in window&&Notification.permission==="granted"){
    navigator.serviceWorker?.ready.then(reg=>reg.showNotification(title,{body,icon:"./icons/icon-192.png",badge:"./icons/icon-192.png"})).catch(()=>new Notification(title,{body}));
  }
}
function checkReminders(){
  if(!("Notification" in window)||Notification.permission!=="granted")return;
  const now=Date.now();
  state.tasks.filter(t=>t.status==="pending"&&t.assignee===activeUser&&t.dueAt).forEach(t=>{
    const diff=new Date(t.dueAt).getTime()-now;
    const key=t.id;
    if(diff<=15*60*1000&&diff>0&&!state.reminders[key+"_15"]){
      state.reminders[key+"_15"]=true;save();showNotification("Tarea próxima",`${t.title} · vence a las ${fmtTime(t.dueAt)}.`);
    }else if(diff<=0&&!state.reminders[key+"_due"]){
      state.reminders[key+"_due"]=true;save();showNotification("Tarea pendiente",`${t.title} está vencida.`);
    }
  });
}
async function enableNotifications(){
  if(!("Notification" in window)){toast("Este navegador no admite notificaciones.");return}
  const permission=await Notification.requestPermission();
  if(permission==="granted"){toast("Notificaciones activadas en este dispositivo.");checkReminders()}
  else toast("No se concedió permiso para notificaciones.");
}
function setView(view){currentView=view;render();window.scrollTo({top:0,behavior:"smooth"})}
document.addEventListener("click",e=>{
  const nav=e.target.closest("[data-view]");if(nav){setView(nav.dataset.view);return}
  const action=e.target.closest("[data-action]");if(action?.dataset.action==="new-task"){openNewTaskModal();return}
  const evidence=e.target.closest("[data-evidence]");if(evidence){openEvidenceModal(evidence.dataset.evidence);return}
  const edit=e.target.closest("[data-edit-task]");if(edit){openEditTaskModal(edit.dataset.editTask);return}
  const del=e.target.closest("[data-delete-task]");if(del){deleteTask(del.dataset.deleteTask);return}
  const filter=e.target.closest("[data-filter]");if(filter){taskFilter=filter.dataset.filter;render();return}
  const like=e.target.closest("[data-like]");if(like){toggleLike(like.dataset.like);return}
  const focus=e.target.closest("[data-focus-comment]");if(focus){document.querySelector(`[data-comment="${focus.dataset.focusComment}"] input`)?.focus();return}
  if(e.target.matches("[data-close-modal]")){document.getElementById("modalRoot").innerHTML="";return}
});
document.addEventListener("change",e=>{
  if(e.target.id==="activeUserSelect"){
    activeUser=e.target.value;localStorage.setItem("tf-active-user",activeUser);render();return;
  }
  if(e.target.matches(".assignment-mode"))updateAssignmentField(e.target.form);
  if(e.target.matches('input[type="file"]')){
    const file=e.target.files?.[0],preview=e.target.parentElement.querySelector(".preview-img");
    if(file&&preview){preview.src=URL.createObjectURL(file);preview.style.display="block"}
  }
});
document.addEventListener("submit",e=>{
  if(e.target.id==="newTaskForm"||e.target.id==="adminTaskForm"||e.target.id==="editTaskForm"){e.preventDefault();addTask(e.target);return}
  if(e.target.id==="evidenceForm"){e.preventDefault();completeTask(e.target);return}
  if(e.target.matches("[data-comment]")){e.preventDefault();postComment(e.target.dataset.comment,new FormData(e.target).get("comment"));return}
});
document.getElementById("notificationBtn").addEventListener("click",enableNotifications);
document.getElementById("installBtn").addEventListener("click",async()=>{
  if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;document.getElementById("installBtn").classList.add("hidden");
});
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstallPrompt=e;document.getElementById("installBtn").classList.remove("hidden")});
window.addEventListener("load",()=>{
  if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
  render();checkReminders();reminderTimer=setInterval(checkReminders,60000);
});
