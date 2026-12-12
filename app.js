
import { supabase, SUPABASE_URL } from "./supabase-client.js";

const APP_URL = "https://somoseskemacreativo-dev.github.io/tareas-familiares/";
const FUNCTION_NAME = "family-access";
const EVIDENCE_BUCKET = "family-evidence";
const AREAS = {
  cocina: { label: "Cocina", icon: "🍽️" },
  bano: { label: "Baño", icon: "🧼" },
  lavandero: { label: "Lavandero", icon: "🧺" },
  sala: { label: "Sala", icon: "🛋️" },
  balcon: { label: "Balcón", icon: "🪴" },
  dormitorio: { label: "Dormitorio", icon: "🛏️" },
  oficina: { label: "Oficina", icon: "💻" },
  general: { label: "General", icon: "🏠" }
};
const COLORS = ["#229ed0", "#d84f9d", "#805bd6", "#249b76", "#d68a26"];
const SOFT = ["#dff7ff", "#ffe0f2", "#eee5ff", "#ddf6eb", "#fff0c9"];
const SAFE_PROFILE_FIELDS = "id,household_id,auth_user_id,full_name,age,role,avatar_path,is_active,is_admin,approval_status,workload_target";

let session = null;
let activeProfile = null;
let householdId = null;
let householdName = "Nuestro hogar";
let state = { profiles: [], pendingProfiles: [], tasks: [], occurrences: [], participants: [], comments: [], reactions: [], settings: { mood: "color", notifications_enabled: true } };
let currentView = "home";
let taskFilter = "all";
let authTab = localStorage.getItem("tf-last-profile-code") ? "login" : "register";
let realtimeChannel = null;
let refreshTimer = null;
let deferredInstallPrompt = null;
let reminderTimer = null;
let loading = false;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function escapeHTML(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
  });
}
function toast(message) {
  const root = $("#toastRoot");
  if (!root) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  root.appendChild(el);
  window.setTimeout(() => el.remove(), 3500);
}
function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
}
function profileById(id) {
  return state.profiles.find(profile => profile.id === id) || null;
}
function profileColor(id) {
  const index = Math.max(0, state.profiles.findIndex(profile => profile.id === id));
  return COLORS[index % COLORS.length];
}
function profileSoft(id) {
  const index = Math.max(0, state.profiles.findIndex(profile => profile.id === id));
  return SOFT[index % SOFT.length];
}
function memberAvatar(id, sizeClass = "") {
  const profile = profileById(id);
  if (!profile) return '<span class="member-avatar ' + sizeClass + '">?</span>';
  return '<span class="member-avatar ' + sizeClass + '" style="background:' + profileSoft(id) + ';color:' + profileColor(id) + '">' + escapeHTML(initials(profile.full_name)) + '</span>';
}
function isAdmin() {
  return !!activeProfile && activeProfile.is_admin === true;
}
function localDateTime(hours = 18, minutes = 0, offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  date.setHours(hours, minutes, 0, 0);
  const pad = number => String(number).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}
function toLocalInput(value) {
  if (!value) return localDateTime(18);
  const date = new Date(value);
  const pad = number => String(number).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}
function fmtDate(value, options = { weekday: "short", day: "numeric", month: "short" }) {
  if (!value) return "Sin fecha";
  return new Date(value).toLocaleDateString("es-AR", options);
}
function fmtTime(value) {
  return value ? new Date(value).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" }) : "Sin hora";
}
function getWeekStart(date = new Date()) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}
function getTaskItems() {
  return state.occurrences.map(occurrence => {
    const task = state.tasks.find(item => item.id === occurrence.task_id);
    if (!task) return null;
    if(task.is_active===false&&occurrence.status!=="approved")return null;
    const participants = state.participants.filter(item => item.occurrence_id === occurrence.id);
    return Object.assign({}, task, {
      occurrenceId: occurrence.id,
      dueAt: occurrence.due_at,
      flexibleTime: !!occurrence.flexible_time,
      reassignedBy: occurrence.reassigned_by,
      reassignedAt: occurrence.reassigned_at,
      status: occurrence.status,
      participants,
      myParticipant: participants.find(item => item.profile_id === activeProfile.id) || null
    });
  }).filter(Boolean).sort((a, b) => new Date(a.dueAt || 0) - new Date(b.dueAt || 0));
}
function taskTimeLabel(item){return item.flexibleTime?(item.repeat_hours&&item.repeat_hours<24?"Flexible · hasta "+fmtTime(item.dueAt):"Cualquier hora"):fmtTime(item.dueAt);}
function taskUrgency(item,now=Date.now()){
 const key=statusKey(item);
 if(key==="overdue")return 0;
 if(key==="in_progress"||key==="needs_changes")return 1;
 if(key==="submitted")return 4;
 if(key==="completed"||key==="cancelled")return 5;
 const d=item.dueAt?new Date(item.dueAt):null;
 return d&&d.toDateString()===new Date(now).toDateString()?2:3;
}
function compareTaskPriority(a,b){
 return (Date.parse(a.dueAt)||Infinity)-(Date.parse(b.dueAt)||Infinity)||Number(a.priority||2)-Number(b.priority||2)||String(a.title).localeCompare(String(b.title),"es");
}
function isTaskLate(item){return !!item.dueAt&&Date.parse(item.dueAt)<Date.now()&&!["approved","submitted","cancelled","skipped"].includes(item.status);}
function statusKey(item) {
  if (item.status === "approved") return "completed";
  if (item.status === "submitted") return "submitted";
  if (item.status === "needs_changes") return "needs_changes";
  if (item.status === "in_progress") return "in_progress";
  if (item.status === "cancelled" || item.status === "skipped") return "cancelled";
  if (item.dueAt && new Date(item.dueAt).getTime() < Date.now()) return "overdue";
  return "pending";
}
function statusLabel(key) {
  return ({
    completed: "Aprobada",
    submitted: "En revisión",
    needs_changes: "Requiere cambios",
    in_progress: "En curso",
    overdue: "Vencida",
    cancelled: "Cancelada",
    pending: "Pendiente"
  })[key] || "Pendiente";
}
function formatLoadUnits(value) {
  return Number(value || 0).toLocaleString("es-AR", { maximumFractionDigits: 1 });
}
function weeklyTotals() {
  const totals = {};
  state.profiles.forEach(profile => totals[profile.id] = 0);
  const start = getWeekStart();
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  state.occurrences.filter(occ => {
    const due = new Date(occ.due_at || 0);
    return due >= start && due < end && !["cancelled","skipped"].includes(occ.status) && (occ.status==="approved"||state.tasks.some(t=>t.id===occ.task_id&&t.is_active!==false));
  }).forEach(occ => {
    state.participants.filter(participant => participant.occurrence_id === occ.id && participant.status !== "declined").forEach(participant => {
      totals[participant.profile_id] = (totals[participant.profile_id] || 0) + Number(participant.effort_share || 0);
    });
  });
  return totals;
}
function taskTitle(item) {
  return escapeHTML(item.title || "Tarea familiar");
}
function isTwoAdultCollaboration(task,participants){
 return task?.assignment_mode==="collaborative"&&participants.length===2&&participants.every(p=>profileById(p.profile_id)?.role==="adult");
}
function sharedAdultOccurrence(occurrenceId){
 const o=state.occurrences.find(x=>x.id===occurrenceId);
 return !!o&&isTwoAdultCollaboration(state.tasks.find(x=>x.id===o.task_id),state.participants.filter(x=>x.occurrence_id===occurrenceId));
}
function canReview(participant) {
  const o=state.occurrences.find(x=>x.id===participant.occurrence_id);
  return !!activeProfile && activeProfile.role === "adult" && participant.status === "submitted" && participant.profile_id !== activeProfile.id && !!o && !["approved","cancelled","skipped"].includes(o.status) && !sharedAdultOccurrence(participant.occurrence_id);
}
function showLoading(message = "Conectando con el espacio familiar…") {
  $("#authRoot").hidden = false;
  $(".app-shell").hidden = true;
  $(".mobile-nav").hidden = true;
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares</span></div></div><div class="empty-state"><div class="emoji">🌈</div><strong>' + escapeHTML(message) + '</strong><p>Estamos preparando tu espacio.</p></div></div></div>';
}
function showAppShell() {
  $("#authRoot").hidden = true;
  $(".app-shell").hidden = false;
  $(".mobile-nav").hidden = false;
}
function renderAuth(message = "", messageType = "info") {
  $("#authRoot").hidden = false; $(".app-shell").hidden = true; $(".mobile-nav").hidden = true;
  const tabs = [["login","Entrar"],["register","Crear perfil"]];
  let form = "";
  if (authTab === "register") {
    form = '<form id="profileRegisterForm" class="form-grid"><div class="field full"><label for="registerName">Nombre y apellido</label><input id="registerName" name="full_name" autocomplete="name" placeholder="Héctor" required minlength="2" maxlength="80"></div><div class="field"><label for="registerAge">Edad</label><input id="registerAge" name="age" type="number" min="1" max="120" value="18" required></div><div class="field"><label for="registerPin">Crea tu PIN personal</label><input id="registerPin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="new-password" placeholder="4 a 8 dígitos" required></div><div class="field full"><label for="registerHousehold">Nombre del hogar (solo para el primer perfil)</label><input id="registerHousehold" name="household_name" value="Nuestro hogar" maxlength="80"></div><div class="field full"><button class="primary-btn" type="submit">Crear mi perfil →</button></div></form>';
  } else {
    form = '<form id="profileLoginForm" class="form-grid"><div class="field full"><label for="profileCode">Código de perfil (6 dígitos)</label><input id="profileCode" name="login_code" inputmode="numeric" autocomplete="username" maxlength="6" pattern="[0-9]{6}" placeholder="000000" value="' + escapeHTML(localStorage.getItem("tf-last-profile-code") || "") + '" required></div><div class="field full"><label for="profilePin">PIN personal</label><input id="profilePin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" minlength="4" maxlength="8" pattern="[0-9]{4,8}" placeholder="••••" required></div><div class="field full"><button class="primary-btn" type="submit">Entrar a mi hogar →</button></div></form>';
  }
  const notice = message ? '<div class="auth-notice ' + (messageType === "error" ? "error" : "success") + '">' + escapeHTML(message) + '</div>' : "";
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares · nuestro equipo</span></div></div><div class="eyebrow">UN HOGAR, UN EQUIPO</div><h1>Organizarnos también es cosa de familia.</h1><p class="subtitle">Entra con tu código personal o solicita crear un perfil familiar. No necesitas correo electrónico.</p><div class="auth-tabs">' + tabs.map(tab => '<button type="button" data-auth-tab="' + tab[0] + '" class="' + (authTab === tab[0] ? "active" : "") + '">' + tab[1] + '</button>').join("") + '</div>' + notice + form + '<div class="auth-foot">🔒 Los perfiles nuevos requieren aprobación del administrador. Tu código y PIN son personales: guárdalos y no los compartas.</div></div></div>';
}
function renderRegistrationStatus(profile, isFirstProfile) {
  $("#authRoot").hidden = false; $(".app-shell").hidden = true; $(".mobile-nav").hidden = true;
  const title = isFirstProfile ? "¡Tu hogar ya tiene administrador!" : "Solicitud enviada";
  const description = isFirstProfile ? "Este es el primer perfil del hogar y tiene permisos de administrador. Guarda tu código para volver a entrar desde cualquier dispositivo." : "Tu perfil quedó pendiente de aprobación. El administrador debe autorizar tu ingreso. Cuando te apruebe, podrás entrar con este código y tu PIN.";
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares · nuestro equipo</span></div></div><div class="eyebrow">' + (isFirstProfile ? "ADMINISTRADOR INICIAL" : "APROBACIÓN FAMILIAR") + '</div><h1>' + title + '</h1><p class="subtitle">' + description + '</p><div class="child-code">' + escapeHTML(profile.login_code) + '</div><p><strong>' + escapeHTML(profile.full_name) + '</strong> · ' + Number(profile.age) + ' años</p><button class="secondary-btn" id="copyRegistrationCode" data-code="' + escapeHTML(profile.login_code) + '">Copiar código de perfil</button><button class="primary-btn" id="backToProfileLogin" style="width:100%;margin-top:12px">Volver al acceso</button><div class="auth-foot">El PIN no se puede mostrar ni recuperar. Guárdalo en un lugar seguro.</div></div></div>';
}
function showProfileCodeModal(profile) {
  $("#modalRoot").innerHTML = '<div class="modal-backdrop"><div class="modal"><div class="eyebrow">GUARDA TU ACCESO</div><h2>Perfil creado correctamente</h2><p class="subtitle">Este es tu código personal. Lo necesitarás junto con tu PIN para entrar desde otro dispositivo.</p><div class="child-code">' + escapeHTML(profile.login_code) + '</div><button class="primary-btn" id="copyProfileCode" data-code="' + escapeHTML(profile.login_code) + '">Copiar código de perfil</button><button class="secondary-btn" id="closeProfileCode" style="margin-left:8px">Listo</button></div></div>';
}
async function getFunctionErrorMessage(result, fallback) {
  if (result && result.data && result.data.error) return result.data.error;
  const context = result && result.error && result.error.context;
  if (context && typeof context.clone === "function") {
    try {
      const body = await context.clone().json();
      if (body && body.error) return body.error;
    } catch (_) {}
  }
  return result && result.error && result.error.message ? result.error.message : fallback;
}
async function handleProfileLogin(form) {
  const data = new FormData(form); const button = form.querySelector('button[type="submit"]');
  button.disabled = true; button.textContent = "Validando tu perfil…";
  const response = await supabase.functions.invoke(FUNCTION_NAME,{body:{action:"profile_login",login_code:String(data.get("login_code")||"").trim(),pin:String(data.get("pin")||"")}});
  if(response.error||!response.data||!response.data.token_hash){renderAuth(await getFunctionErrorMessage(response,"No se pudo validar el perfil. Comprueba el código y el PIN."),"error");return;}
  localStorage.setItem("tf-last-profile-code",String(data.get("login_code")||"").trim());
  const verified=await supabase.auth.verifyOtp({token_hash:response.data.token_hash,type:"magiclink"});
  if(verified.error){renderAuth("No se pudo iniciar la sesión. Inténtalo otra vez.","error");return;}
  await bootstrapApp();
}
async function handleProfileRegister(form) {
  const data=new FormData(form);const button=form.querySelector('button[type="submit"]');
  button.disabled=true;button.textContent="Creando perfil seguro…";
  const response=await supabase.functions.invoke(FUNCTION_NAME,{body:{action:"create_profile",full_name:String(data.get("full_name")||"").trim(),age:Number(data.get("age")),pin:String(data.get("pin")||""),household_name:String(data.get("household_name")||"Nuestro hogar").trim()}});
  if(response.error||!response.data||!response.data.profile){renderAuth(await getFunctionErrorMessage(response,"No se pudo crear el perfil."),"error");return;}
  const profile=response.data.profile;localStorage.setItem("tf-last-profile-code",profile.login_code);
  if(response.data.is_first_profile&&response.data.token_hash){
    const verified=await supabase.auth.verifyOtp({token_hash:response.data.token_hash,type:"magiclink"});
    if(!verified.error){await bootstrapApp();showProfileCodeModal(profile);return;}
  }
  renderRegistrationStatus(profile,response.data.is_first_profile===true);
}
async function bootstrapApp() {
  if (loading) return;
  loading = true;
  showLoading();
  try {
    const sessionResult = await supabase.auth.getSession();
    session = sessionResult.data.session;
    if (!session) { activeProfile=null; householdId=null; showSignedOut(); return; }
    const profileResult = await supabase.from("profiles").select(SAFE_PROFILE_FIELDS).eq("auth_user_id",session.user.id).eq("is_active",true).eq("approval_status","approved").maybeSingle();
    if(profileResult.error) throw profileResult.error;
    if(!profileResult.data){await supabase.auth.signOut();session=null;activeProfile=null;householdId=null;showSignedOut();return;}
    activeProfile=profileResult.data;householdId=activeProfile.household_id;
    const householdResult=await supabase.from("households").select("id,name").eq("id",householdId).single();
    if(householdResult.error) throw householdResult.error;
    householdName=householdResult.data.name||"Nuestro hogar";
    await loadFamilyData();showAppShell();applyMood();updateHeader();setupRealtime();render();checkReminders();preparePush();consumePushLink();
    if(reminderTimer)window.clearInterval(reminderTimer);
    reminderTimer=window.setInterval(checkReminders,60000);
  } catch(error) {
    console.error("Tareas Familiares:",error);showLoading("No se pudo conectar con la base de datos.");
    $("#authRoot").innerHTML='<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares</span></div></div><div class="auth-notice error">'+escapeHTML(error.message||"Error de conexión.")+'</div><p class="subtitle">Comprueba tu conexión e inténtalo de nuevo.</p><button class="primary-btn" id="retryConnection">Reintentar</button><button class="text-link" id="logoutFromError">Volver al acceso</button></div></div>';
  } finally {loading=false;}
}
function showSignedOut() {
  closeTaskModal();pushActive=false;pushKey=null;pushRegistration=null;
  $("#viewRoot").innerHTML="";state.favors=[];state.notifications=[];
  if (realtimeChannel) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  if (reminderTimer) {
    window.clearInterval(reminderTimer);
    reminderTimer = null;
  }
  authTab = localStorage.getItem("tf-last-profile-code") ? "login" : "register";
  state.pendingProfiles = [];
  renderAuth();
}
async function loadFamilyData() {
  const pendingQuery = isAdmin()
    ? supabase.from("profiles").select("id,full_name,age,role,created_at,approval_status").eq("household_id",householdId).eq("approval_status","pending").order("created_at")
    : Promise.resolve({data:[],error:null});
  const queries = await Promise.all([
    supabase.from("profiles").select(SAFE_PROFILE_FIELDS).eq("household_id",householdId).eq("is_active",true).eq("approval_status","approved").order("created_at"),
    supabase.from("tasks").select("*").eq("household_id",householdId).order("created_at",{ascending:false}),
    supabase.from("task_occurrences").select("*").eq("household_id",householdId).order("due_at"),
    supabase.from("task_participants").select("*").eq("household_id",householdId),
    supabase.from("task_comments").select("*").eq("household_id",householdId).order("created_at"),
    supabase.from("task_reactions").select("*").eq("household_id",householdId),
    supabase.from("user_settings").select("mood,notifications_enabled").eq("profile_id",activeProfile.id).maybeSingle(),
    pendingQuery,
    supabase.from("favor_requests").select("*").eq("household_id",householdId).order("created_at",{ascending:false}),
    supabase.from("notifications").select("*").eq("profile_id",activeProfile.id).is("read_at",null).order("created_at",{ascending:false}).limit(30)
  ]);
  const error=queries.find(result=>result.error);if(error)throw error.error;
  state.profiles=queries[0].data||[];state.tasks=queries[1].data||[];state.occurrences=queries[2].data||[];
  state.participants=queries[3].data||[];state.comments=queries[4].data||[];state.reactions=queries[5].data||[];
  state.settings=queries[6].data||{mood:"color",notifications_enabled:true};state.pendingProfiles=queries[7].data||[];state.favors=queries[8].data||[];state.notifications=queries[9].data||[];
  const evidence=state.participants.filter(participant=>participant.before_path||participant.after_path);
  await Promise.all(evidence.map(async participant=>{
    if(participant.before_path){const result=await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(participant.before_path,3600);participant.beforeUrl=result.data&&result.data.signedUrl?result.data.signedUrl:"";}
    if(participant.after_path){const result=await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(participant.after_path,3600);participant.afterUrl=result.data&&result.data.signedUrl?result.data.signedUrl:"";}
  }));
}
function setupRealtime() {
  if (realtimeChannel) supabase.removeChannel(realtimeChannel);
  realtimeChannel = supabase.channel("family-" + householdId)
    .on("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "task_occurrences", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "task_participants", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "task_comments", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "task_reactions", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: "household_id=eq." + householdId }, scheduleRefresh)
    .on("postgres_changes",{event:"*",schema:"public",table:"favor_requests",filter:"household_id=eq."+householdId},scheduleRefresh)
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"notifications",filter:"profile_id=eq."+activeProfile.id},scheduleRefresh)
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"notifications",filter:"profile_id=eq."+activeProfile.id},payload=>{toast(payload.new.title+": "+payload.new.body);if(!pushActive)showNotification(payload.new.title,payload.new.body);scheduleRefresh();})
    .subscribe();
}
function scheduleRefresh() {
  if (refreshTimer) window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(async () => {
    try {
      await loadFamilyData();
      render();
    } catch (error) {
      console.warn("No se pudo actualizar en tiempo real:", error);
    }
  }, 450);
}
function updateHeader() {
  $("#activeUserName").textContent = activeProfile.full_name;
  const n=Math.max((state.favors||[]).filter(f=>f.recipient_profile_id===activeProfile.id&&f.status==="pending").length,(state.notifications||[]).filter(n=>!n.read_at).length);
  $("#notificationBtn").textContent=n?"🔔 "+n:"♢";
  $("#userAvatar").textContent = initials(activeProfile.full_name);
  $("#userAvatar").style.background = profileSoft(activeProfile.id);
  $("#userAvatar").style.color = profileColor(activeProfile.id);
  $("#activeUserRole").textContent = isAdmin() ? "Administrador" : (activeProfile.role === "adult" ? "Adulto" : "Participante");
  $("#householdLabel").textContent = householdName.toLocaleUpperCase("es-AR");
  $$(".admin-only").forEach(element => element.classList.toggle("hidden", !isAdmin()));
}
function applyMood() {
  document.body.dataset.mood = state.settings.mood || "color";
}
function render() {
  if (!activeProfile) return;
  const root = $("#viewRoot");
  const drafts=new Map($$("form[data-comment]",root).map(f=>[f.dataset.comment,f.elements.comment.value]));
  const focused=document.activeElement?.closest?.("form[data-comment]")?.dataset.comment;
  const viewFunctions = { home: renderHome, tasks: renderTasks, wall: renderWall, calendar: renderCalendar, stats: renderStats, admin: renderAdmin, settings: renderSettings };
  if (currentView === "admin" && !isAdmin()) currentView = "home";
  root.innerHTML = (viewFunctions[currentView] || renderHome)();
  $$("form[data-comment]",root).forEach(f=>{if(drafts.has(f.dataset.comment))f.elements.comment.value=drafts.get(f.dataset.comment);if(f.dataset.comment===focused)f.elements.comment.focus();});tickTaskClocks();
  $$("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === currentView));
  $$(".schedule-form",root).forEach(refreshScheduleForm);
  updateHeader();
}
function heading(eyebrow, title, subtitle, button = "") {
  return '<div class="page-heading"><div><div class="eyebrow">' + eyebrow + '</div><h1>' + title + '</h1><p class="subtitle">' + subtitle + '</p></div>' + button + '</div>';
}
function statCard(icon, label, value, foot) {
  return '<div class="card stat-card"><div class="stat-top"><span>' + label + '</span><span class="stat-icon">' + icon + '</span></div><div class="stat-number">' + value + '</div><div class="stat-foot">' + foot + '</div></div>';
}
function renderHome() {
  const items = getTaskItems();
  const pending = items.filter(item => statusKey(item) !== "completed" && statusKey(item) !== "cancelled");
  const mine = pending.filter(item => item.myParticipant && item.myParticipant.status !== "approved");
  const done = items.filter(item => statusKey(item) === "completed");
  const today = pending.filter(item => item.dueAt && new Date(item.dueAt).toDateString() === new Date().toDateString()).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const totals = weeklyTotals();
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const createButton = isAdmin() ? '<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>' : "";
  const memberRows = state.profiles.map(profile => {
    const value = Number((totals[profile.id] || 0).toFixed(1));
    const percent = total ? Math.round(value / total * 100) : 0;
    return '<div><div class="member-line">' + memberAvatar(profile.id) + '<div><div class="member-name">' + escapeHTML(profile.full_name) + '</div><div class="member-meta">' + formatLoadUnits(value) + ' unidades · objetivo ' + Number(profile.workload_target || (profile.role === "child" ? 20 : 40)) + '%</div></div><div class="member-percent">' + percent + '%</div></div><div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, percent) + '%;background:' + profileColor(profile.id) + '"></div></div></div>';
  }).join("");
  return heading("RESUMEN FAMILIAR", "¡Hola, " + escapeHTML(activeProfile.full_name.split(" ")[0]) + "!", "¡Pequeñas tareas, grandes logros en equipo!", createButton) +
    '<section class="home-hero"><div class="hero-copy"><span class="hero-tag">✦ ' + escapeHTML(householdName.toLocaleUpperCase("es-AR")) + '</span><h2>¡En esta casa,<br>todos sumamos!</h2><p>Nos ayudamos, compartimos y celebramos cada logro.</p><div class="hero-chips"><span>💜 En familia</span><span>⭐ Paso a paso</span></div></div><div class="hero-illustration-emoji" aria-hidden="true">🏡</div><span class="hero-sparkle sparkle-one">✦</span><span class="hero-sparkle sparkle-two">✳</span></section>' +
    '<div class="grid stats-grid">' +
    statCard("☑", "Pendientes", pending.length, "En el espacio familiar") +
    statCard("◷", "Mis tareas", mine.length, "Asignadas a ti") +
    statCard("✓", "Aprobadas", done.length, "En el historial") +
    statCard("◔", "Carga semanal", formatLoadUnits(total), "Unidades de tarea distribuidas") +
    '</div><div class="grid dashboard-grid"><section class="card"><div class="section-head"><div><h2>Lo que toca hoy <span class="title-sticker">☀️</span></h2><p>' + fmtDate(new Date().toISOString(), { weekday: "long", day: "numeric", month: "long" }) + '</p></div><button class="text-link" data-view="tasks">Ver todas →</button></div>' +
    (today.length ? '<div class="task-list">' + today.slice(0, 6).map(item => '<div class="task-row"><div class="task-symbol">' + (AREAS[item.area] || AREAS.general).icon + '</div><div class="task-copy"><strong>' + taskTitle(item) + '</strong><small>' + escapeHTML(item.participants.map(participant => profileById(participant.profile_id)?.full_name || "Integrante").join(", ")) + ' · ' + taskTimeLabel(item) + '</small></div><span class="pill ' + statusKey(item) + '">' + statusLabel(statusKey(item)) + '</span>' + (item.myParticipant && ["assigned", "needs_changes", "in_progress"].includes(item.myParticipant.status) ? '<button class="task-mini-btn done" data-evidence="' + item.myParticipant.id + '">Hacer</button>' : "") + '</div>').join("") + '</div>' :
      '<div class="empty-state"><div class="emoji">🌿</div><strong>¡Todo tranquilo por ahora!</strong><p>No hay tareas pendientes para hoy.</p></div>') +
    '</section><section class="card balance-card"><div class="section-head"><div><h2>Equilibrio familiar <span class="title-sticker">🌈</span></h2><p>Distribución de esfuerzo esta semana</p></div></div><div class="member-list">' + memberRows + '</div><div class="hint">Objetivo familiar: 40% Héctor, 40% Crismar y 20% Victoria. Las tareas no aptas para Victoria solo se asignan a adultos.</div></section></div>';
}
function openFavorDebt(){
 const all=state.favors||[];
 return all.find(f=>f.requester_profile_id===activeProfile.id&&!f.reciprocal_of&&["pending","accepted","completed"].includes(f.status)&&!all.some(x=>x.reciprocal_of===f.id&&x.status==="completed"));
}
function activeFavorFor(id){
 return (state.favors||[]).find(f=>f.task_participant_id===id&&["pending","accepted","completed"].includes(f.status));
}
function taskCommentPanel(item){
 const comments=state.comments.filter(x=>x.task_id===item.id);
 return '<div class="task-comment-panel"><strong>💬 '+comments.length+' '+(comments.length===1?"comentario":"comentarios")+'</strong><div class="comment-list">'+comments.map(x=>'<div class="comment"><strong>'+escapeHTML(profileById(x.profile_id)?.full_name||"Integrante")+'</strong> · '+escapeHTML(x.body)+'</div>').join("")+'</div><form class="comment-form" data-comment="'+item.id+'"><input name="comment" aria-label="Comentario sobre la tarea" placeholder="Escribe un comentario…" maxlength="500" required><button type="submit">Publicar</button></form></div>';
}
async function cancelFavor(id){
 if(!window.confirm("¿Cancelar la solicitud de favor?"))return;
 const r=await supabase.rpc("cancel_family_favor",{p_favor:id});
 if(r.error){toast(r.error.message);return;}
 await loadFamilyData();render();toast("Solicitud cancelada. Puedes pedir otro favor.");
}
async function returnFavor(original,participant){
 if(!window.confirm("¿Realizar esta tarea para devolver el favor?"))return;
 const r=await supabase.rpc("return_family_favor",{p_original:original,p_participant:participant});
 if(r.error){toast(r.error.message);return;}
 await loadFamilyData();taskFilter="mine";render();toast("Tarea asignada a ti. Completa y consigue su aprobación para saldar el favor.");
}

function taskCard(item) {
  const area = AREAS[item.area] || AREAS.general;
  const key = statusKey(item);
  const joint=isTwoAdultCollaboration(item,item.participants);
  const removable=isAdmin()&&["pending","overdue"].includes(key)&&item.participants.every(p=>p.status==="assigned"&&!p.before_path&&!["pending","accepted"].includes(activeFavorFor(p.id)?.status));
  const autoDone=item.participants.some(p=>p.auto_completed_by);
  const people = item.participants.map(participant => {
    const profile = profileById(participant.profile_id);
    const name = profile ? profile.full_name : "Integrante";
    const status = participant.status === "approved" ? (participant.auto_completed_by?"Completada en equipo":"Aprobada") : participant.status === "submitted" ? "En revisión" : participant.status === "needs_changes" ? "Corregir" : participant.status === "in_progress" ? "En curso" : "Asignada";
    return '<span class="assignee">' + memberAvatar(participant.profile_id) + ' ' + escapeHTML(name) + ' · ' + status + '</span>';
  }).join("");
  const mine = item.myParticipant;
  const debt=openFavorDebt();
  const pending=mine&&activeFavorFor(mine.id)?.status==="pending";
  let actions = "";
  if (mine && !pending && ["assigned", "needs_changes", "in_progress"].includes(mine.status)) {
    actions += '<button class="task-mini-btn done" data-evidence="' + mine.id + '">' + (mine.status === "in_progress" ? "Terminé la tarea" : "Iniciar tarea") + '</button>';
  } else if (mine && mine.status === "submitted") {
    actions += '<span class="pill submitted">En revisión del adulto</span>';
  } else if (mine && mine.status === "approved") {
    actions += '<span class="pill completed">'+(autoDone?"Completada":"Aprobada")+'</span>';
  }
  if(mine?.status==="in_progress") actions += '<span class="task-clock" data-started="'+escapeHTML(mine.started_at||"")+'">00:00:00</span>';
  if(mine?.status==="assigned"){
    const favor=activeFavorFor(mine.id);
    if(favor?.status==="pending"&&favor.requester_profile_id===activeProfile.id){
      actions+='<span class="pill pending">Favor pendiente</span><button type="button" class="task-mini-btn" data-favor-cancel="'+favor.id+'">Cancelar favor</button>';
    } else if(!favor){
      actions+=debt?'<button type="button" class="task-mini-btn" disabled title="Devuelve el favor anterior para desbloquear">Pedir favor · bloqueado</button>':'<button type="button" class="task-mini-btn" data-favor="'+mine.id+'">Pedir favor</button>';
    }
  }
  if(taskFilter==="all"&&debt&&!mine&&(activeProfile.role!=="child"||item.child_safe)){
    const returnInProgress=(state.favors||[]).some(f=>f.reciprocal_of===debt.id&&["pending","accepted","completed"].includes(f.status));
    const target=item.participants.find(p=>p.profile_id===debt.recipient_profile_id&&p.status==="assigned"&&p.id!==debt.task_participant_id&&!activeFavorFor(p.id));
    if(target&&!returnInProgress){
      actions+=debt.status==="completed"?'<button type="button" class="task-mini-btn done" data-return-favor="'+debt.id+'" data-return-participant="'+target.id+'">Devolver el favor</button>':'<button type="button" class="task-mini-btn" disabled title="Disponible cuando se apruebe el favor original">Devolver el favor</button>';
    }
  }
  if (activeProfile.role === "adult") {
    item.participants.filter(canReview).forEach(participant => {
      actions += '<button class="task-mini-btn" data-review="' + participant.id + '">Revisar a ' + escapeHTML(profileById(participant.profile_id)?.full_name || "integrante") + '</button>';
    });
  }
  if (isAdmin() && !["completed","cancelled"].includes(key)) {
    if(["pending","overdue"].includes(key)) actions += '<button class="task-mini-btn" data-edit-task="' + item.id + '" data-occurrence="' + item.occurrenceId + '">Editar</button>';
    actions += '<button class="task-mini-btn" data-delete-task="' + item.id + '">Archivar</button>';
  }
  const recurrence = item.repeat_hours ? "Cada "+item.repeat_hours+(item.repeat_hours===1?" hora":" horas") : item.frequency_unit === "once" ? "Una vez" : "Recurrente";
  const priorityLabel=({1:"Alta",2:"Normal",3:"Baja"})[item.priority||2];
  const editLabel=item.reassignedBy?("Responsable modificado por "+(profileById(item.reassignedBy)?.full_name||"Administrador")+" · "+fmtDate(item.reassignedAt)+" "+fmtTime(item.reassignedAt)):item.modified_by&&key!=="completed"?("Tarea modificada por "+(profileById(item.modified_by)?.full_name||"Administrador")+" · "+fmtDate(item.modified_at)+" "+fmtTime(item.modified_at)):"";
  return '<article class="task-card'+(isTaskLate(item)?" task-overdue":"")+'" data-task-id="'+item.id+'" data-occurrence-id="'+item.occurrenceId+'" data-due-at="'+escapeHTML(item.dueAt||"")+'" data-occ-status="'+escapeHTML(item.status)+'">'+(removable?'<button type="button" class="task-remove-x" aria-label="Retirar esta ejecución" title="Retirar esta ejecución" data-skip-occurrence="'+item.occurrenceId+'">×</button>':"")+'<div class="task-symbol">' + area.icon + '</div><div class="task-card-main">' +
    '<div class="task-card-title"><strong>' + taskTitle(item) + '</strong><span class="pill ' + key + '">' + (key==="completed"&&autoDone?"Completada":statusLabel(key)) + '</span>' + (isTaskLate(item)&&key!=="overdue"?'<span class="pill overdue">Vencida</span>':"") + '<span class="task-priority priority-'+Number(item.priority||2)+'">Prioridad '+priorityLabel+'</span></div>' +
    '<div class="task-details">' + area.label + " · " + fmtDate(item.dueAt, { day: "numeric", month: "short" }) + ' · ' + taskTimeLabel(item) +
    '<br>' + (item.visibility === "shared" ? "Visible para todos" : "Personal") + ' · ' + (item.child_safe ? "Apta para Victoria" : "Solo adultos") + ' · ' + recurrence +
    (item.description ? '<br>' + escapeHTML(item.description) : "") + '</div>' +
    '<div class="participant-list">' + people + '</div>' + (joint?'<p class="small-muted joint-task-hint">'+(autoDone?'✓ Completada en equipo · sin revisión adicional.':'Tarea compartida: basta con que uno de los adultos registre el antes y el después.')+'</p>':"") + (editLabel?'<p class="task-edit-audit">✎ '+escapeHTML(editLabel)+'</p>':"") +
    (actions ? '<div class="task-card-bottom">' + actions + '</div>' : "") + taskCommentPanel(item) +
    '</div></article>';
}
function favorInbox(){
 const all=(state.favors||[]).filter(f=>f.requester_profile_id===activeProfile.id||f.recipient_profile_id===activeProfile.id);
 const incoming=all.filter(f=>f.recipient_profile_id===activeProfile.id&&f.status==="pending");
 const outgoing=all.filter(f=>f.requester_profile_id===activeProfile.id&&["pending","accepted"].includes(f.status)).slice(0,8);
 const debt=openFavorDebt();
 const notifications=(state.notifications||[]).filter(n=>!n.read_at).slice(0,12);
 if(!incoming.length&&!outgoing.length&&!debt&&!notifications.length)return "";
 return '<section class="card favor-inbox"><h2>🤝 Favores familiares</h2>'+
 incoming.map(f=>'<div class="favor-row"><div><strong>'+escapeHTML(profileById(f.requester_profile_id)?.full_name||"Integrante")+'</strong><p>'+escapeHTML(f.task_title||"Tarea")+'</p></div><div><button type="button" class="task-mini-btn done" data-favor-accept="'+f.id+'">Aceptar</button> <button type="button" class="task-mini-btn" data-favor-reject="'+f.id+'">Rechazar</button></div></div>').join("")+
 outgoing.map(f=>'<p>'+escapeHTML(f.task_title||"Tarea")+' · '+escapeHTML(profileById(f.recipient_profile_id)?.full_name||"Integrante")+' · '+({pending:"Pendiente",accepted:"Aceptado",rejected:"Rechazado",completed:"Realizado",cancelled:"Cancelado"}[f.status]||f.status)+(f.response_reason?" — "+escapeHTML(f.response_reason):"")+(f.status==="pending"?'<button type="button" class="task-mini-btn" data-favor-cancel="'+f.id+'">Cancelar</button>':"")+'</p>').join("")+
 (debt?'<p><strong>Pedir favor bloqueado.</strong> '+(debt.status==="pending"?"Puedes cancelar la solicitud antes de que la acepten.":'Debes devolver el favor a '+escapeHTML(profileById(debt.recipient_profile_id)?.full_name||"Integrante")+' desde Todas las tareas. Se desbloquea al aprobarse la devolución.')+'</p>':"")+(notifications.length?'<hr class="soft"><div class="notification-heading"><h3>Notificaciones recientes</h3><button type="button" class="task-mini-btn" data-dismiss-all-notifications>Cerrar todas</button></div>'+notifications.map(n=>'<div class="notification-row"><div><strong>'+escapeHTML(n.title)+'</strong> · '+escapeHTML(n.body)+(n.payload?.task_id?'<button type="button" class="task-mini-btn" data-comment-task="'+escapeHTML(n.payload.task_id)+'" data-notice-id="'+n.id+'" data-notice-occurrence="'+escapeHTML(n.payload.occurrence_id||"")+'">Ver tarea</button>':"")+'</div><button type="button" class="notification-x" data-dismiss-notification="'+n.id+'" aria-label="Cerrar notificación" title="Cerrar notificación">×</button></div>').join(""):"")+'</section>';
}
function openFavorModal(id){
 if(openFavorDebt()){toast("Devuelve el favor anterior antes de pedir otro.");return;}
 const p=state.participants.find(x=>x.id===id);
 if(!p||p.profile_id!==activeProfile.id||p.status!=="assigned")return;
 const item=getTaskItems().find(x=>x.occurrenceId===p.occurrence_id);if(!item)return;
 const choices=state.profiles.filter(x=>x.id!==activeProfile.id&&(x.role!=="child"||item.child_safe)&&!item.participants.some(t=>t.profile_id===x.id));
 if(!choices.length){toast("No hay otro integrante disponible para esta tarea.");return;}
 $("#modalRoot").innerHTML='<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Pedir favor</h2><button type="button" class="close-btn" data-close-modal>×</button></div><p>'+escapeHTML(item.title)+'</p><form id="favorForm" data-id="'+id+'"><div class="field"><label>¿A quién?</label><select name="recipient" required>'+choices.map(x=>'<option value="'+x.id+'">'+escapeHTML(x.full_name)+'</option>').join("")+'</select></div><p class="small-muted">La solicitud solo afecta esta ocasión. No podrás iniciar la tarea mientras esperas respuesta.</p><button type="submit" class="primary-btn">Enviar solicitud</button></form></div></div>';
}
async function submitFavor(form){
 const [recipient,reciprocal]=String(new FormData(form).get("recipient")||"").split("|");
 const btn=form.querySelector("button[type=submit]");btn.disabled=true;
 try{const r=await supabase.rpc("request_family_favor",{p_participant:form.dataset.id,p_recipient:recipient,p_reciprocal:reciprocal||null});if(r.error)throw r.error;closeTaskModal();await loadFamilyData();render();toast("Favor solicitado.");}catch(e){toast(e.message);btn.disabled=false;}
}
async function respondFavor(id,accept,reason=null){
 const r=await supabase.rpc("respond_family_favor",{p_favor:id,p_accept:accept,p_reason:reason});
 if(r.error){toast(r.error.message);return;}
 await loadFamilyData();render();toast(accept?"Favor aceptado. Ya tienes la tarea asignada.":"Favor rechazado.");
}

function renderTasks() {
  const items = getTaskItems();
  const filtered = items.filter(item => {
    const key = statusKey(item);
    if(taskFilter==="completed")return key==="completed";
    if(taskFilter==="review")return item.participants.some(canReview);
    if(["completed","cancelled"].includes(key))return false;
    if(taskFilter==="mine")return !!item.myParticipant&&item.myParticipant.status!=="approved";
    if(taskFilter==="pending")return key!=="submitted";
    return true;
  }).sort(taskFilter==="completed"?(a,b)=>new Date(b.dueAt||0)-new Date(a.dueAt||0):compareTaskPriority);
  return heading("ORGANIZACIÓN", "Mis tareas", "Ordenadas por fecha y hora. Las vencidas se destacan en rojo. Las aprobadas se conservan en su pestaña.", isAdmin() ? '<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>' : "") +
    favorInbox() + '<div class="filter-row">' +
    [["all", "Todas las tareas"], ["mine", "Asignadas a mí"], ["pending", "Pendientes"], ...(activeProfile.role==="adult"?[["review","Por revisar ("+items.filter(x=>x.participants.some(canReview)).length+")"]]:[]), ["completed", "Historial · Aprobadas"]].map(option => '<button class="filter-chip ' + (taskFilter === option[0] ? "active" : "") + '" data-filter="' + option[0] + '">' + option[1] + '</button>').join("") +
    '</div><div class="task-list">' + (filtered.length ? filtered.map(taskCard).join("") : '<div class="empty-state"><div class="emoji">🧹</div><strong>No hay tareas en esta vista</strong><p>Cuando haya nuevas actividades, aparecerán aquí.</p></div>') + '</div>';
}
function renderWall() {
  const posts = state.participants.filter(participant => ["submitted","approved","needs_changes"].includes(participant.status) && participant.before_path && participant.after_path && participant.beforeUrl && participant.afterUrl)
    .sort((a, b) => new Date(b.reviewed_at || b.completed_at || b.submitted_at || 0) - new Date(a.reviewed_at || a.completed_at || a.submitted_at || 0));
  const html = posts.map(participant => {
    const occurrence = state.occurrences.find(item => item.id === participant.occurrence_id);
    const task = occurrence && state.tasks.find(item => item.id === occurrence.task_id);
    const profile = profileById(participant.profile_id);
    if (!task || !profile || ["cancelled","skipped"].includes(occurrence.status)) return "";
    const autoDone=state.participants.some(p=>p.occurrence_id===participant.occurrence_id&&p.auto_completed_by);
    const comments = state.comments.filter(comment => comment.task_id === task.id);
    const liked = state.reactions.some(reaction => reaction.task_id === task.id && reaction.profile_id === activeProfile.id);
    const likes = state.reactions.filter(reaction => reaction.task_id === task.id).length;
    return '<article class="card feed-card"><div class="feed-header">' + memberAvatar(profile.id) + '<div><strong>' + escapeHTML(profile.full_name) + '</strong><small>' + fmtDate(participant.reviewed_at || participant.submitted_at, { day: "numeric", month: "long" }) + '</small></div></div>' +
      '<div class="feed-photos"><div class="feed-photo"><img src="' + escapeHTML(participant.beforeUrl) + '" alt="Antes"><span>ANTES</span></div><div class="feed-photo"><img src="' + escapeHTML(participant.afterUrl) + '" alt="Después"><span>DESPUÉS</span></div></div>' +
      '<div class="feed-body"><strong>' + escapeHTML(task.title) + '</strong><p>' + (participant.status === "approved" ? (autoDone?"Tarea compartida completada · sin revisión adicional":"¡Una tarea más aprobada en equipo!") : participant.status === "needs_changes" ? "Requiere corrección" : "En revisión de otro adulto") + ' · ' + (participant.duration_seconds == null ? "" : formatElapsed(participant.duration_seconds)) + '</p>' +
      (canReview(participant)?'<button type="button" class="task-mini-btn done" data-review="'+participant.id+'">Revisar y aprobar</button>':"") + '<div class="feed-actions"><button class="' + (liked ? "liked" : "") + '" data-like="' + task.id + '">' + (liked ? "♥" : "♡") + ' ' + likes + ' Me gusta</button><button data-focus-comment="' + task.id + '">▢ ' + comments.length + ' Comentarios</button></div>' +
      '<div class="comment-list">' + comments.slice(-4).map(comment => '<div class="comment"><strong>' + escapeHTML(profileById(comment.profile_id)?.full_name || "Integrante") + ':</strong> ' + escapeHTML(comment.body) + '</div>').join("") + '</div>' +
      '<form class="comment-form" data-comment="' + task.id + '"><input name="comment" placeholder="Escribe un comentario…" maxlength="500" required><button>Publicar</button></form></div></article>';
  }).join("");
  return heading("MOMENTOS DEL HOGAR", "Muro familiar", "Las evidencias aparecen al terminar. Las tareas de ambos adultos se completan sin revisión adicional.") +
    (html ? '<div class="feed-grid">' + html + '</div>' : '<div class="card empty-state"><div class="emoji">📸</div><strong>El muro está esperando sus primeras fotos</strong><p>Cuando una tarea termine, aparecerán aquí las fotos del antes y después.</p></div>');
}
function renderCalendar() {
  const items = getTaskItems().filter(item => !["completed", "cancelled"].includes(statusKey(item)));
  const groups = {};
  items.forEach(item => {
    const key = item.dueAt ? new Date(item.dueAt).toDateString() : "Sin fecha";
    if (!groups[key]) groups[key] = [];
    groups[key].push(item);
  });
  const html = Object.entries(groups).map(entry => {
    const key = entry[0];
    const list = entry[1];
    return '<div class="day-group"><div class="day-label"><strong>' + (key === "Sin fecha" ? key : fmtDate(key, { weekday: "short", day: "numeric", month: "short" })) + '</strong><small>' + list.length + ' tareas</small></div><div class="day-tasks">' +
      list.map(item => '<div class="calendar-task"><span>' + (AREAS[item.area] || AREAS.general).icon + '</span><div><strong>' + taskTitle(item) + '</strong><small>' + escapeHTML(item.participants.map(p => profileById(p.profile_id)?.full_name || "Integrante").join(", ")) + '</small></div><span class="spacer"></span><span class="pill ' + statusKey(item) + '">' + taskTimeLabel(item) + '</span></div>').join("") +
      '</div></div>';
  }).join("");
  return heading("PLANIFICACIÓN", "Calendario familiar", "Próximas tareas y horarios.") +
    '<div class="card"><div class="calendar-list">' + (html || '<div class="empty-state"><div class="emoji">🗓️</div><strong>Sin tareas programadas</strong><p>Las nuevas actividades aparecerán en este calendario.</p></div>') + '</div></div>';
}
function renderStats() {
  const totals = weeklyTotals();
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const items = getTaskItems().filter(item => {
    const date = new Date(item.dueAt || 0);
    const start = getWeekStart();
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return date >= start && date < end && statusKey(item)!=="cancelled";
  });
  const completed = items.filter(item => statusKey(item) === "completed").length;
  const rows = state.profiles.map(profile => {
    const units = Number((totals[profile.id] || 0).toFixed(1));
    const percent = total ? Math.round(units / total * 100) : 0;
    return '<div class="distribution-row"><div class="distribution-head"><span>' + escapeHTML(profile.full_name) + ' <small>· objetivo ' + Number(profile.workload_target || 0) + '%</small></span><span>' + percent + '% · ' + formatLoadUnits(units) + ' unidades</span></div><div class="distribution-bar"><span style="width:' + percent + '%;background:' + profileColor(profile.id) + '"></span></div></div>';
  }).join("");
  return heading("SEGUIMIENTO", "Estadísticas", "Una visión transparente del esfuerzo familiar.") +
    '<div class="grid stats-grid">' + statCard("◷", "Unidades de carga", formatLoadUnits(total), "Esta semana") +
    statCard("✓", "Tareas aprobadas", completed, "De " + items.length + " programadas") +
    statCard("↗", "Cumplimiento", items.length ? Math.round(completed / items.length * 100) + "%" : "0%", "Tareas aprobadas") +
    statCard("♧", "Integrantes", state.profiles.length, "Miembros activos") + '</div>' +
    '<div class="grid stats-panels"><section class="card"><h2>Distribución real</h2><p class="subtitle">Porcentaje de la carga de tareas asignada esta semana.</p>' + rows + '</section>' +
    '<section class="card"><h2>Reglas de equilibrio</h2><div class="hint">Objetivo familiar: 40% Héctor, 40% Crismar y 20% Victoria, medido por unidades de tarea distribuidas.</div><hr class="soft"><p class="small-muted">• La asignación automática favorece a quien tenga mayor déficit frente a su objetivo.</p><p class="small-muted">• Las tareas no aptas para Victoria solo se asignan a adultos.</p><p class="small-muted">• Las nuevas programaciones generan ejecuciones independientes según sus horarios.</p><p class="small-muted">• Los datos se sincronizan desde la base familiar.</p></section></div>';
}
function renderAdmin() {
  if (!isAdmin()) return renderHome();
  const members=state.profiles.map(profile=>{
    const roleLabel=profile.is_admin?"Administrador":(profile.role==="adult"?"Adulto":"Participante · "+profile.age+" años");
    return '<article class="card family-card"><span class="member-avatar">'+escapeHTML(initials(profile.full_name))+'</span><h2>'+escapeHTML(profile.full_name)+'</h2><p>'+roleLabel+'</p><span class="pill completed">'+Number(profile.workload_target||0)+'% de objetivo</span></article>';
  }).join("");
  const requests=state.pendingProfiles.map(profile=>{
    const adminButton=profile.role==="adult"?'<button class="secondary-btn" data-approve-admin="'+profile.id+'">Aprobar como administrador</button>':"";
    return '<article class="card request-card"><div class="request-card-head"><div><strong>'+escapeHTML(profile.full_name)+'</strong><p>'+(profile.role==="adult"?"Adulto":"Participante · "+profile.age+" años")+' · Solicitud del '+fmtDate(profile.created_at,{day:"numeric",month:"short",year:"numeric"})+'</p></div><span class="pill pending">Pendiente</span></div><div class="request-actions"><button class="primary-btn" data-approve-profile="'+profile.id+'">Aprobar ingreso</button>'+adminButton+'<button class="danger-btn" data-reject-profile="'+profile.id+'">Rechazar</button></div></article>';
  }).join("");
  return heading("PANEL DE CONTROL","Administración","Aprueba solicitudes de ingreso y gestiona las tareas del hogar.",'<button class="primary-btn" data-action="new-task">＋ Nueva tarea</button>')+
    '<div class="grid admin-grid"><section class="card"><div class="section-head"><div><h2>Crear una actividad</h2><p>Define cómo se asignará y cuándo debe hacerse.</p></div><span class="pill completed">Administrador</span></div>'+taskFormHTML("adminTaskForm")+'</section>'+
    '<section class="card"><h2>Reglas de asignación</h2><div class="member-list">'+state.profiles.map(profile=>'<div class="member-line">'+memberAvatar(profile.id)+'<div><div class="member-name">'+escapeHTML(profile.full_name)+'</div><div class="member-meta">'+(profile.is_admin?"Administrador":(profile.role==="adult"?"Adulto":"Participante"))+'</div></div><div class="member-percent">'+Number(profile.workload_target||0)+'%</div></div>').join("")+'</div>'+
    '<div class="hint">Una tarea compartida es visible para todos, pero tiene un responsable asignado. Una tarea personal solo la ve su responsable y los administradores.</div><hr class="soft"><h3>Protección de Victoria</h3><p class="small-muted">Las tareas no aptas para Victoria nunca se asignan a su perfil. Si una actividad implica químicos, herramientas peligrosas, alturas, calor o cargas pesadas, déjala marcada como Solo adultos.</p></section></div>'+
    '<section class="card" style="margin-top:18px"><div class="section-head"><div><h2>Solicitudes de ingreso</h2><p>Los perfiles nuevos no pueden entrar hasta que los apruebes.</p></div><span class="pill '+(state.pendingProfiles.length?"submitted":"completed")+'">'+state.pendingProfiles.length+' pendientes</span></div>'+
    (requests?'<div class="request-list">'+requests+'</div>':'<div class="empty-state"><div class="emoji">🌿</div><strong>No hay solicitudes pendientes</strong><p>Cuando alguien cree un perfil desde el enlace de la PWA, aparecerá aquí.</p></div>')+
    '<hr class="soft"><div class="section-head"><div><h2>Integrantes del hogar</h2><p>Perfiles aprobados y sus responsabilidades.</p></div></div><div class="family-grid">'+members+'</div></section>';
}
function scheduleLocalParts(value,tz){
 const date=new Date(value||Date.now());
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date).map(x=>[x.type,x.value]));
 return {date:parts.year+"-"+parts.month+"-"+parts.day,time:parts.hour+":"+parts.minute};
}
function weekdayNumber(date){return new Date(date+"T12:00:00Z").getUTCDay()||7;}
function timeInputRow(value="18:00"){
 return '<div class="schedule-time-row"><input type="time" name="scheduleTime" aria-label="Hora de ejecución" value="'+escapeHTML(String(value).slice(0,5))+'" required><button type="button" class="task-mini-btn" data-remove-time aria-label="Quitar horario">×</button></div>';
}
function taskFormHTML(id,task=null){
 const isEdit=!!task;
 const tz=task?.schedule_timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
 const local=scheduleLocalParts(task?.dueAt,tz);
 const date=task?.schedule_start||local.date;
 const frequency=task?.frequency_unit||"day";
 const times=task?.schedule_times??(isEdit?[local.time]:[]);
 const flexible=times.length===0;
 const multi=times.length>1;
 const hours=task?.repeat_hours||24;
 const weekDays=frequency==="week"&&task?.schedule_days?.length?task.schedule_days:[weekdayNumber(date)];
 const monthDays=frequency==="month"&&task?.schedule_days?.length?task.schedule_days:[Number(date.slice(-2))];
 const selected=task?.participants?.map(p=>p.profile_id)||[];
 const opts=state.profiles.map(p=>'<option value="'+p.id+'" '+(selected[0]===p.id?"selected":"")+'>'+escapeHTML(p.full_name)+(p.role==="child"?" · "+p.age+" años":" · Adulto")+'</option>').join("");
 const checks=state.profiles.map(p=>'<label class="profile-option"><input type="checkbox" name="selectedProfiles" value="'+p.id+'" '+(selected.includes(p.id)?"checked":"")+'> '+escapeHTML(p.full_name)+'</label>').join("");
 const areas=Object.entries(AREAS).map(([k,a])=>'<option value="'+k+'" '+((task?.area||"cocina")===k?"selected":"")+'>'+a.icon+" "+a.label+'</option>').join("");
 const option=(value,label,current)=>'<option value="'+value+'" '+(String(current)===String(value)?"selected":"")+'>'+label+'</option>';
 const locked=task&&(!["pending","scheduled"].includes(task.status)||task.participants.some(p=>p.status!=="assigned"||activeFavorFor(p.id)));
 return '<form id="'+id+'" class="form-grid schedule-form" '+(task?'data-edit-task-id="'+task.id+'" data-edit-occurrence-id="'+task.occurrenceId+'"':"")+'>'+
 '<div class="field full"><label>Nombre de la tarea</label><input name="title" placeholder="Ej. Limpiar la cocina" required maxlength="120" value="'+escapeHTML(task?.title||"")+'"></div>'+
 '<div class="field"><label>Área del hogar</label><select name="area">'+areas+'</select></div>'+
 '<div class="field"><label>Prioridad</label><select name="priority">'+option(1,"Alta",task?.priority||2)+option(2,"Normal",task?.priority||2)+option(3,"Baja",task?.priority||2)+'</select></div>'+
 '<div class="field"><label>Visibilidad</label><select name="visibility">'+option("shared","Compartida · visible para todos",task?.visibility||"shared")+option("personal","Personal · responsable y admins",task?.visibility||"shared")+'</select></div>'+
 '<div class="field"><label>'+(isEdit?"Responsables":"Asignación")+'</label><select name="assignmentMode" class="assignment-mode">'+(isEdit?option("keep","Conservar responsables actuales","keep"):"")+option("automatic","Aleatoria ponderada",isEdit?"keep":"automatic")+option("individual","Exclusiva de una persona","")+option("collaborative","Colaborativa · varios responsables","")+'</select></div>'+
 (isEdit?'<div class="field full"><p class="small-muted">Actuales: '+escapeHTML(task.participants.map(p=>profileById(p.profile_id)?.full_name||"Integrante").join(", "))+'</p></div>':"")+
 '<div class="field exclusive-field hidden"><label>Responsable</label><select name="assignee">'+opts+'</select></div>'+
 '<div class="field full collaborative-field hidden"><label>Participantes (si no seleccionas, todos los aptos)</label><div class="profile-checkboxes">'+checks+'</div></div>'+
 '<section class="schedule-simple field full" aria-label="Programación">'+
 '<div class="field"><label for="'+id+'-date">Fecha inicial</label><input id="'+id+'-date" type="date" name="scheduleDate" value="'+escapeHTML(date)+'" required></div>'+
 '<div class="field"><label>Horario de ejecución</label><label class="schedule-switch-row"><span>Cualquier hora del día</span><span class="schedule-switch"><input type="checkbox" role="switch" name="flexibleTime" aria-label="Cualquier hora del día" '+(flexible?"checked":"")+'><span class="schedule-switch-track" aria-hidden="true"></span></span></label></div>'+
 '<div class="field schedule-hours '+(flexible?"hidden":"")+'"><label>Hora de ejecución</label><div class="schedule-time-list">'+(flexible?["18:00"]:times).map(timeInputRow).join("")+'</div></div>'+
 '<div class="field schedule-interval '+(frequency==="once"||multi?"hidden":"")+'"><label for="'+id+'-repeat">Repetir cada</label><div class="schedule-repeat-control"><input id="'+id+'-repeat" name="repeatHours" type="number" inputmode="numeric" min="1" max="24" step="1" value="'+hours+'" required><span>horas</span></div><p class="small-muted schedule-flex-hint '+(flexible&&hours<24?"":"hidden")+'">Sin hora fija: una ejecución por cada tramo de horas.</p></div>'+
 '<input type="hidden" name="legacyInterval" value="'+(task?.frequency_interval||1)+'"><input type="hidden" name="originalFrequency" value="'+frequency+'"><input type="hidden" name="scheduleTimezone" value="'+escapeHTML(tz)+'">'+
 '<details class="schedule-advanced"><summary>Más opciones'+(frequency!=="day"?' · '+({once:"Una vez",week:"Semanal",month:"Mensual",year:"Anual"}[frequency]||""):"")+'</summary>'+
 '<div class="field"><label>Repetición por calendario</label><select name="frequency">'+[["once","No se repite"],["day","Todos los días"],["week","Días de la semana"],["month","Días del mes"],["year","Anual"]].map(([v,l])=>option(v,l,frequency)).join("")+'</select></div>'+
 ((task?.frequency_interval||1)>1?'<p class="small-muted">Se conserva el intervalo original de '+task.frequency_interval+' períodos si no cambias la frecuencia.</p>':"")+
 '<div class="field schedule-week '+(frequency==="week"?"":"hidden")+'"><label>Días de la semana</label><div class="schedule-day-grid">'+["Lun","Mar","Mié","Jue","Vie","Sáb","Dom"].map((v,i)=>'<label class="schedule-day"><input type="checkbox" name="weekDays" value="'+(i+1)+'" '+(weekDays.includes(i+1)?"checked":"")+'><span>'+v+'</span></label>').join("")+'</div></div>'+
 '<div class="field schedule-month '+(frequency==="month"?"":"hidden")+'"><label>Días del mes</label><div class="schedule-day-grid month-days">'+Array.from({length:31},(_,i)=>'<label class="schedule-day"><input type="checkbox" name="monthDays" value="'+(i+1)+'" '+(monthDays.includes(i+1)?"checked":"")+'><span>'+(i+1)+'</span></label>').join("")+'</div><p class="small-muted">Los días inexistentes se omiten.</p></div>'+
 '<label class="schedule-multi-row"><input type="checkbox" name="fixedMultiple" '+(multi?"checked":"")+'> Horarios específicos múltiples</label><button type="button" class="task-mini-btn hidden" data-add-time>＋ Agregar horario</button>'+
 '<p class="small-muted">Zona horaria: '+escapeHTML(tz)+'</p></details></section>'+
 '<div class="field full"><label>Instrucciones (opcional)</label><textarea name="description" placeholder="Detalles para realizar la tarea de forma segura...">'+escapeHTML(task?.description||"")+'</textarea></div>'+
 '<div class="field full"><label class="checkline"><input type="checkbox" name="childSafe" '+(task?(task.child_safe?"checked":""):"checked")+'> Apta para menores. No marcar si implica químicos, herramientas peligrosas, alturas, calor o cargas pesadas.</label></div>'+
 (isEdit?'<div class="field full"><p class="small-muted">Los cambios afectan esta ejecución sin iniciar y la programación futura. Las tareas aprobadas, las evidencias y los favores activos se conservan.</p></div>':"")+
 '<div class="field full"><button class="primary-btn" type="submit" '+(locked?"disabled":"")+'>'+(isEdit?"Guardar cambios →":"Crear y asignar tarea →")+'</button>'+(locked?'<p class="small-muted">No se puede editar una ejecución iniciada o con un favor activo.</p>':'<p class="small-muted">La asignación automática respeta los objetivos de carga de los perfiles.</p>')+'</div></form>';
}
function refreshScheduleForm(form){
 if(!form?.matches(".schedule-form"))return;
 const freq=form.elements.frequency.value,flex=form.elements.flexibleTime.checked;
 const multi=!flex&&form.elements.fixedMultiple.checked;
 const repeat=freq!=="once"&&!multi;
 form.querySelector(".schedule-interval").classList.toggle("hidden",!repeat);
 form.elements.repeatHours.disabled=!repeat;
 form.elements.fixedMultiple.disabled=flex;
 form.querySelector(".schedule-multi-row").classList.toggle("hidden",flex);
 form.querySelector(".schedule-flex-hint").classList.toggle("hidden",!flex||!repeat||Number(form.elements.repeatHours.value)>=24);
 form.querySelector("[data-add-time]").classList.toggle("hidden",!multi);
 $$(".schedule-time-row",form).forEach((row,i)=>{row.classList.toggle("hidden",!multi&&i>0);row.querySelector("input").disabled=flex||(!multi&&i>0);row.querySelector("button").classList.toggle("hidden",!multi);});
 form.querySelector(".schedule-week").classList.toggle("hidden",freq!=="week");
 form.querySelector(".schedule-month").classList.toggle("hidden",freq!=="month");
 form.querySelector(".schedule-hours").classList.toggle("hidden",flex);
 updateAssignmentField(form);
}
function openNewTaskModal(){
 if(!isAdmin())return;
 $("#modalRoot").innerHTML='<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2>Nueva tarea</h2></div><button type="button" class="close-btn" data-close-modal aria-label="Cerrar ventana">×</button></div>'+taskFormHTML("newTaskForm")+'</div></div>';
 refreshScheduleForm($("#newTaskForm"));
}
function openEditTaskModal(taskId,occurrenceId){
 if(!isAdmin())return;
 const task=state.tasks.find(x=>x.id===taskId),occ=state.occurrences.find(x=>x.id===occurrenceId);
 if(!task||!occ)return;
 const participants=state.participants.filter(x=>x.occurrence_id===occurrenceId);
 const viewTask={...task,occurrenceId,dueAt:occ.due_at,status:occ.status,participants};
 $("#modalRoot").innerHTML='<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2>Editar tarea</h2></div><button type="button" class="close-btn" data-close-modal aria-label="Cerrar ventana">×</button></div>'+taskFormHTML("editTaskForm",viewTask)+'</div></div>';
 refreshScheduleForm($("#editTaskForm"));
}
async function saveTask(form){
 if(!isAdmin())return;
 const data=new FormData(form),title=String(data.get("title")||"").trim();
 const frequency=String(data.get("frequency")||"once"),mode=String(data.get("assignmentMode")||"automatic"),flex=data.get("flexibleTime")==="on";
 const hourly=frequency!=="once"&&(flex||data.get("fixedMultiple")!=="on");
 const repeatHours=hourly?Number(data.get("repeatHours")):null;
 if(hourly&&(!Number.isInteger(repeatHours)||repeatHours<1||repeatHours>24)){toast("La repetición debe ser de 1 a 24 horas.");return;}
 const times=flex?[]:[...new Set(data.getAll("scheduleTime").map(String).filter(Boolean))].sort();
 const days=(frequency==="week"?data.getAll("weekDays"):frequency==="month"?data.getAll("monthDays"):[]).map(Number);
 const profiles=mode==="individual"?[String(data.get("assignee")||"")]:mode==="collaborative"?data.getAll("selectedProfiles").map(String):[];
 if(!title||!data.get("scheduleDate")||(!flex&&!times.length)||times.length>12||(["week","month"].includes(frequency)&&!days.length)){toast("Completa el nombre, fecha, horarios y días de repetición.");return;}
 if(mode==="individual"&&!profiles[0]){toast("Selecciona un responsable.");return;}
 const button=form.querySelector('button[type="submit"]');button.disabled=true;const label=button.textContent;button.textContent="Guardando en la nube…";
 try{
  const result=await supabase.rpc("save_family_schedule_v17",{p_task:form.dataset.editTaskId||null,p_occurrence:form.dataset.editOccurrenceId||null,p_title:title,p_area:String(data.get("area")||"general"),p_visibility:String(data.get("visibility")||"shared"),p_child_safe:data.get("childSafe")==="on",p_description:String(data.get("description")||"").trim()||null,p_frequency:frequency,p_interval:frequency===data.get("originalFrequency")?Number(data.get("legacyInterval")||1):1,p_repeat_hours:repeatHours,p_date:String(data.get("scheduleDate")),p_times:times,p_days:days,p_timezone:String(data.get("scheduleTimezone")),p_priority:Number(data.get("priority")||2),p_mode:mode,p_profiles:profiles});
  if(result.error)throw result.error;
  closeTaskModal();await loadFamilyData();currentView="tasks";taskFilter="all";render();toast(form.dataset.editTaskId?"Tarea y programación actualizadas.":"Tarea creada y programada.");
 }catch(e){toast(e.message||"No se pudo guardar la tarea.");button.disabled=false;button.textContent=label;}
}

async function skipOccurrence(id){
 if(!isAdmin())return;
 const item=getTaskItems().find(x=>x.occurrenceId===id);
 if(!item||!window.confirm('¿Retirar "'+item.title+'" del '+fmtDate(item.dueAt)+'? Solo se quitará esta ejecución; las próximas repeticiones y el historial se conservan.'))return;
 const result=await supabase.rpc("skip_family_occurrence",{p_occurrence:id});
 if(result.error){toast(result.error.message);return;}
 await loadFamilyData();render();toast("Ejecución retirada. Se conserva el historial.");
}
async function dismissNotice(id){
 const result=await supabase.rpc("dismiss_family_notification",{p_id:id});
 if(result.error){toast(result.error.message);return false;}
 state.notifications=(state.notifications||[]).map(n=>n.id===id?{...n,read_at:n.read_at||new Date().toISOString()}:n);
 return true;
}
async function dismissAllNotices(){
 const result=await supabase.rpc("read_family_notifications");
 if(result.error){toast(result.error.message);return;}
 await loadFamilyData();render();
}
async function archiveTask(taskId) {
  if (!isAdmin()) return;
  const task = state.tasks.find(item => item.id === taskId);
  if (!task || !window.confirm('¿Archivar la tarea "' + task.title + '"? Se conservará su historial.')) return;
  const result = await supabase.from("tasks").update({ is_active: false }).eq("id", taskId).eq("household_id", householdId);
  if (result.error) {
    toast(result.error.message);
    return;
  }
  await loadFamilyData();
  render();
  toast("Tarea archivada.");
}
let cameraStream=null,cameraEpoch=0;
function closeTaskModal(){
 cameraEpoch++;if(cameraStream){cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null;}$("#modalRoot").innerHTML="";
}
function formatElapsed(seconds){
 const n=Math.max(0,Math.floor(Number(seconds)||0));
 return [Math.floor(n/3600),Math.floor(n%3600/60),n%60].map(x=>String(x).padStart(2,"0")).join(":");
}
function tickTaskClocks(){
 $$("[data-started]").forEach(el=>{const t=Date.parse(el.dataset.started);el.textContent="⏱ "+formatElapsed(Number.isFinite(t)?(Date.now()-t)/1000:0);});
}
async function openEvidenceModal(participantId){
 const participant=state.participants.find(p=>p.id===participantId);
 if(!participant||participant.profile_id!==activeProfile.id||!["assigned","needs_changes","in_progress"].includes(participant.status))return;
 if((state.favors||[]).some(f=>f.task_participant_id===participant.id&&f.status==="pending")){toast("Espera la respuesta al favor.");return;}
 const occurrence=state.occurrences.find(o=>o.id===participant.occurrence_id);
 const task=occurrence&&state.tasks.find(t=>t.id===occurrence.task_id);if(!task)return;
 closeTaskModal();const finish=participant.status==="in_progress",epoch=cameraEpoch;
 $("#modalRoot").innerHTML='<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">EVIDENCIA FOTOGRÁFICA</div><h2>'+(finish?"Terminé la tarea":"Iniciar tarea")+'</h2><p class="subtitle">'+escapeHTML(task.title)+'</p></div><button type="button" class="close-btn" data-close-modal aria-label="Cerrar ventana">×</button></div>'+
 (finish&&participant.beforeUrl?'<div style="display:flex;gap:12px;align-items:center;margin-bottom:12px"><img style="width:100px;max-height:100px;object-fit:contain;border-radius:8px" src="'+escapeHTML(participant.beforeUrl)+'" alt="Foto inicial"><small>Repite este ángulo para la foto final.</small></div>':'')+
 '<p class="small-muted">'+(finish?"Captura el resultado desde un ángulo similar.":"Captura el estado inicial. El reloj comenzará al guardar la foto.")+'</p><video id="taskCamera" autoplay playsinline muted style="width:100%;max-height:52vh;object-fit:contain;background:#17161d;border-radius:12px"></video><p id="cameraStatus" role="status">Solicitando acceso a la cámara…</p><button type="button" class="primary-btn" id="takeTaskPhoto" disabled style="width:100%">📷 Capturar y guardar</button></div></div>';
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw Error("Cámara no disponible.");
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
  if(epoch!==cameraEpoch){stream.getTracks().forEach(t=>t.stop());return;}
  cameraStream=stream;const video=$("#taskCamera");video.srcObject=stream;await video.play();
  if(epoch!==cameraEpoch)return;
  $("#cameraStatus").textContent="Encuadra el espacio y captura la foto.";
  $("#takeTaskPhoto").disabled=false;
  $("#takeTaskPhoto").onclick=async()=>{
   const button=$("#takeTaskPhoto");if(!video.videoWidth||!video.videoHeight)return;
   button.disabled=true;button.textContent="Guardando foto…";
   const canvas=document.createElement("canvas");canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext("2d").drawImage(video,0,0);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.85));
   if(!blob){button.disabled=false;button.textContent="Reintentar";return;}
   try{
    const path=await uploadEvidence(blob,participant,finish?"after":"before");
    const result=await supabase.rpc(finish?"submit_task_participation":"start_task_participation",finish?{p_participant_id:participant.id,p_after_path:path}:{p_participant_id:participant.id,p_before_path:path});
    if(result.error)throw result.error;
    if(epoch===cameraEpoch)closeTaskModal();
    await loadFamilyData();currentView=finish?"wall":"tasks";render();
    const saved=state.participants.find(p=>p.id===participant.id);
    toast(finish?(saved?.status==="approved"?"Tarea compartida completada. Fotos publicadas.":"Foto publicada. Pendiente de revisión."):"Tarea iniciada. Cronómetro en marcha.");
   }catch(e){toast(e.message||"No se pudo guardar la foto.");if(epoch===cameraEpoch){button.disabled=false;button.textContent="Reintentar captura";}}
  };
 }catch(e){if(epoch!==cameraEpoch)return;$("#cameraStatus").textContent="No se pudo abrir la cámara. Comprueba los permisos y vuelve a intentarlo.";$("#takeTaskPhoto").textContent="Cámara no disponible";}
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const image = new Image();
      image.onerror = reject;
      image.onload = () => {
        const max = 1200;
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("No se pudo comprimir la fotografía.")), "image/jpeg", 0.78);
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
async function uploadEvidence(file, participant, stage) {
  const owner=activeProfile?.id,home=householdId;
  const blob = await compressImage(file);
  if(!owner||activeProfile?.id!==owner||householdId!==home)throw Error("La sesión cambió. Vuelve a iniciar la captura.");
  const path = home + "/" + owner + "/" + participant.id + "/" + stage + "-" + Date.now() + ".jpg";
  const upload = await supabase.storage.from(EVIDENCE_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (upload.error) throw upload.error;
  return path;
}

function openReviewModal(participantId) {
  if (!activeProfile || activeProfile.role !== "adult") return;
  const participant = state.participants.find(item => item.id === participantId);
  if (!participant || !canReview(participant)) return;
  const occurrence = state.occurrences.find(item => item.id === participant.occurrence_id);
  const task = occurrence && state.tasks.find(item => item.id === occurrence.task_id);
  const profile = profileById(participant.profile_id);
  $("#modalRoot").innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">REVISIÓN DEL ADULTO</div><h2>' + escapeHTML(task ? task.title : "Revisar tarea") + '</h2><p class="subtitle">Responsable: ' + escapeHTML(profile ? profile.full_name : "") + '</p></div><button type="button" class="close-btn" data-close-modal aria-label="Cerrar ventana">×</button></div>' +
    '<div class="feed-photos"><div class="feed-photo"><img src="' + escapeHTML(participant.beforeUrl || "") + '" alt="Antes"><span>ANTES</span></div><div class="feed-photo"><img src="' + escapeHTML(participant.afterUrl || "") + '" alt="Después"><span>DESPUÉS</span></div></div>' +
    '<form id="reviewForm" data-participant-id="' + participant.id + '"><div class="field" style="margin-top:14px"><label>Comentario obligatorio</label><textarea name="comment" maxlength="1000" required placeholder="Describe qué quedó bien o qué debe corregirse."></textarea></div>' +
    '<div class="review-actions"><button class="soft-btn" type="submit" name="decision" value="approved">✓ Aprobar tarea</button><button class="danger-btn" type="submit" name="decision" value="needs_changes">↻ Solicitar corrección</button></div></form></div></div>';
}
async function reviewTask(form, decision) {
  const participantId = form.dataset.participantId;
  const comment = String(new FormData(form).get("comment") || "").trim();
  if (!comment) {
    toast("Escribe un comentario para completar la revisión.");
    return;
  }
  const buttons = $$("button[type=submit]", form);
  buttons.forEach(button => button.disabled = true);
  const result = await supabase.rpc("review_task_participation", {
    p_participant_id: participantId,
    p_decision: decision,
    p_comment: comment
  });
  if (result.error) {
    buttons.forEach(button => button.disabled = false);
    toast(result.error.message);
    return;
  }
  $("#modalRoot").innerHTML = "";
  await loadFamilyData();
  render();
  toast(decision === "approved" ? "Tarea aprobada y publicada en el muro." : "Se solicitó una corrección.");
}
async function postComment(taskId,value){
 const body=String(value||"").trim();if(!body)return;
 const result=await supabase.from("task_comments").insert({household_id:householdId,task_id:taskId,profile_id:activeProfile.id,body});
 if(result.error){toast(result.error.message);return false;}
 await loadFamilyData();render();toast("Comentario publicado.");return true;
}
async function toggleLike(taskId) {
  const existing = state.reactions.find(item => item.task_id === taskId && item.profile_id === activeProfile.id);
  if (existing) {
    const result = await supabase.from("task_reactions").delete().eq("id", existing.id);
    if (result.error) {
      toast(result.error.message);
      return;
    }
  } else {
    const result = await supabase.from("task_reactions").insert({
      household_id: householdId,
      task_id: taskId,
      profile_id: activeProfile.id,
      reaction: "heart"
    });
    if (result.error) {
      toast(result.error.message);
      return;
    }
  }
  await loadFamilyData();
  render();
}
function updateAssignmentField(form) {
  const mode = form.querySelector(".assignment-mode");
  const exclusive = form.querySelector(".exclusive-field");
  const collaborative = form.querySelector(".collaborative-field");
  if (mode && exclusive) exclusive.classList.toggle("hidden", mode.value !== "individual");
  if (mode && collaborative) collaborative.classList.toggle("hidden", mode.value !== "collaborative");
}
function renderSettings() {
  const mood = state.settings.mood || "color";
  return heading("PREFERENCIAS", "Ajustes", "Personaliza tu experiencia en la aplicación.") +
    '<section class="card settings-card"><h2>Aspecto de la aplicación</h2><p class="subtitle">El tema se guarda en tu perfil y se mantiene al entrar desde otro dispositivo.</p>' +
    '<div class="mood-switch"><button class="mood-option ' + (mood === "color" ? "active" : "") + '" data-mood="color">🌈 Color</button><button class="mood-option ' + (mood === "day" ? "active" : "") + '" data-mood="day">☀️ Día</button><button class="mood-option ' + (mood === "night" ? "active" : "") + '" data-mood="night">🌙 Noche</button></div>' +
    '<hr class="soft"><h2>Notificaciones móviles</h2><p class="small-muted">Recibe favores y comentarios incluso con la aplicación cerrada.</p><p><button type="button" class="primary-btn" id="enableMobilePush">'+(pushActive?'Actualizar notificaciones':'Activar notificaciones')+'</button> <button type="button" class="secondary-btn" id="testMobilePush">Enviar prueba</button></p>'+(pushActive?'<button type="button" class="secondary-btn" id="disableMobilePush">Desactivar en este dispositivo</button>':'')+'<hr class="soft"><h2>Tu perfil</h2><p><strong>' + escapeHTML(activeProfile.full_name) + '</strong><br><span class="small-muted">' + (isAdmin() ? "Administrador" : (activeProfile.role === "adult" ? "Adulto" : "Participante")) + ' · ' + "Acceso con código personal" + '</span></p>' +
    '<button class="danger-btn" id="logoutBtnSettings">Cerrar sesión</button></section>';
}
async function setMood(mood) {
  const result = await supabase.from("user_settings").upsert({
    profile_id: activeProfile.id,
    mood,
    notifications_enabled: state.settings.notifications_enabled !== false
  }, { onConflict: "profile_id" });
  if (result.error) {
    toast(result.error.message);
    return;
  }
  state.settings.mood = mood;
  applyMood();
  render();
}
async function setProfileApproval(profileId, action, makeAdmin = false) {
  if(!isAdmin())return;
  const result=await supabase.functions.invoke(FUNCTION_NAME,{body:{action,profile_id:profileId,make_admin:makeAdmin}});
  if(result.error||!result.data||(!result.data.approved&&!result.data.rejected)){
    toast(await getFunctionErrorMessage(result,"No se pudo actualizar la solicitud."));return;
  }
  await loadFamilyData();render();
  toast(action==="approve_profile"?(makeAdmin?"Perfil aprobado con permisos de administrador.":"Ingreso aprobado."):"Solicitud rechazada.");
}
let pushKey=null,pushRegistration=null,pushActive=false,pushPreparing=null;
function pushKeyBytes(key){
 const s=key.replace(/-/g,"+").replace(/_/g,"/");return Uint8Array.from(atob(s+"=".repeat((4-s.length%4)%4)),x=>x.charCodeAt(0));
}
async function pushCall(body){
 const result=await supabase.functions.invoke("family-push",{body});
 if(result.error||result.data?.error)throw Error(await getFunctionErrorMessage(result,"No se pudo conectar con las notificaciones."));
 return result.data;
}
async function preparePush(){
 if(!activeProfile||!navigator.serviceWorker||!("PushManager" in window))return;
 if(pushPreparing)return pushPreparing;
 const profileId=activeProfile.id;
 pushPreparing=(async()=>{
  const [key,reg]=await Promise.all([pushCall({action:"key"}),navigator.serviceWorker.ready]);
  if(activeProfile?.id!==profileId)return;
  pushKey=key.public_key;pushRegistration=reg;
  const sub=await reg.pushManager.getSubscription();
  pushActive=!!sub&&localStorage.getItem("tf-push-profile")===profileId;
  if(pushActive&&Notification.permission==="granted")await pushCall({action:"subscribe",subscription:sub.toJSON()});
 })().catch(e=>{console.warn("Web Push:",e.message);}).finally(()=>{pushPreparing=null;});
 return pushPreparing;
}
async function enableNotifications(){
 if(!("Notification" in window)||!("PushManager" in window)||!navigator.serviceWorker){
  toast("Este dispositivo no admite Web Push. En iPhone instala la PWA en la pantalla de inicio.");return;
 }
 if(!pushRegistration||!pushKey){await preparePush();toast("Pulsa Activar notificaciones otra vez para confirmar el permiso.");return;}
 try{
  const profile=activeProfile?.id;if(!profile)return;
  const permission=await Notification.requestPermission();
  if(permission!=="granted"){toast("Permite las notificaciones desde los ajustes del navegador.");return;}
  let sub=await pushRegistration.pushManager.getSubscription();
  if(!sub)sub=await pushRegistration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKeyBytes(pushKey)});
  if(activeProfile?.id!==profile)return;
  await pushCall({action:"subscribe",subscription:sub.toJSON()});
  localStorage.setItem("tf-push-profile",profile);pushActive=true;
  render();toast("Notificaciones móviles activadas en este dispositivo.");
  checkReminders();
 }catch(e){toast(e.message||"No se pudieron activar las notificaciones.");}
}
async function disableNotifications(){
 try{
  const reg=pushRegistration||await navigator.serviceWorker?.getRegistration();
  const sub=await reg?.pushManager?.getSubscription();
  if(sub){try{await pushCall({action:"unsubscribe",endpoint:sub.endpoint});}finally{await sub.unsubscribe();}}
 }catch(e){console.warn("Desactivar Web Push:",e.message);}
 localStorage.removeItem("tf-push-profile");pushActive=false;
}
async function logoutFamily(){
 await disableNotifications();await supabase.auth.signOut();
}
async function testPush(){
 if(!pushActive){toast("Activa primero las notificaciones móviles.");return;}
 try{await pushCall({action:"test"});toast("Prueba en cola. Puedes cerrar la PWA para comprobarla.");}catch(e){toast(e.message);}
}

function showNotification(title, body) {
  if ("Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker?.ready.then(registration => registration.showNotification(title, {
      body,
      icon: "./icon-512.png",
      badge: "./icon-512.png"
    })).catch(() => new Notification(title, { body }));
  }
}
function checkReminders() {
  if (!activeProfile || !("Notification" in window) || Notification.permission !== "granted") return;
  const keyBase = "tf-reminders-" + activeProfile.id;
  let reminders = {};
  try { reminders = JSON.parse(localStorage.getItem(keyBase) || "{}"); } catch (error) {}
  const now = Date.now();
  getTaskItems().filter(item => item.myParticipant && ["assigned","needs_changes"].includes(item.myParticipant.status) && !["completed","cancelled"].includes(statusKey(item)) && item.dueAt).forEach(item => {
    const difference = new Date(item.dueAt).getTime() - now;
    if (!item.flexibleTime && difference <= 15 * 60 * 1000 && difference > 0 && !reminders[item.occurrenceId + "_15"]) {
      reminders[item.occurrenceId + "_15"] = true;
      showNotification("Tarea próxima", item.title + " · vence a las " + fmtTime(item.dueAt) + ".");
    } else if (difference <= 0 && !reminders[item.occurrenceId + "_due"]) {
      reminders[item.occurrenceId + "_due"] = true;
      showNotification("Tarea pendiente", item.title + " está vencida.");
    }
  });
  localStorage.setItem(keyBase, JSON.stringify(reminders));
}
function setView(view) {
  currentView = view;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function bindEvents() {
  document.addEventListener("click", async event => {
    const closeButton = event.target.closest?.(".close-btn[data-close-modal]");
    if (closeButton || event.target.classList?.contains("modal-backdrop")) {
      closeTaskModal();
      return;
    }
    const tab = event.target.closest("[data-auth-tab]");
    if (tab) {
      authTab = tab.dataset.authTab;
      renderAuth();
      return;
    }
    const nav = event.target.closest("[data-view]");
    if (nav) {
      setView(nav.dataset.view);
      return;
    }
    const action = event.target.closest("[data-action]");
    if (action && action.dataset.action === "new-task") { openNewTaskModal(); return; }
    const approveProfile=event.target.closest("[data-approve-profile]");
    if(approveProfile){await setProfileApproval(approveProfile.dataset.approveProfile,"approve_profile",false);return;}
    const approveAdmin=event.target.closest("[data-approve-admin]");
    if(approveAdmin){await setProfileApproval(approveAdmin.dataset.approveAdmin,"approve_profile",true);return;}
    const rejectProfile=event.target.closest("[data-reject-profile]");
    if(rejectProfile){if(window.confirm("¿Rechazar esta solicitud de ingreso?"))await setProfileApproval(rejectProfile.dataset.rejectProfile,"reject_profile",false);return;}
    const cancel=event.target.closest("[data-favor-cancel]");if(cancel){cancel.disabled=true;try{await cancelFavor(cancel.dataset.favorCancel);}finally{cancel.disabled=false;}return;}
    const give=event.target.closest("[data-return-favor]");if(give){give.disabled=true;try{await returnFavor(give.dataset.returnFavor,give.dataset.returnParticipant);}finally{give.disabled=false;}return;}
    const skip=event.target.closest("[data-skip-occurrence]");if(skip){skip.disabled=true;try{await skipOccurrence(skip.dataset.skipOccurrence);}finally{skip.disabled=false;}return;}
    const dismiss=event.target.closest("[data-dismiss-notification]");if(dismiss){dismiss.disabled=true;try{if(await dismissNotice(dismiss.dataset.dismissNotification))render();}finally{dismiss.disabled=false;}return;}
    const dismissAll=event.target.closest("[data-dismiss-all-notifications]");if(dismissAll){dismissAll.disabled=true;try{await dismissAllNotices();}finally{dismissAll.disabled=false;}return;}
    const commentTask=event.target.closest("[data-comment-task]");if(commentTask){if(commentTask.dataset.noticeId)await dismissNotice(commentTask.dataset.noticeId);openNotificationTask(commentTask.dataset.commentTask,commentTask.dataset.noticeOccurrence);return;}
    const favor=event.target.closest("[data-favor]");if(favor){openFavorModal(favor.dataset.favor);return;}
    const accept=event.target.closest("[data-favor-accept]");if(accept){await respondFavor(accept.dataset.favorAccept,true);return;}
    const reject=event.target.closest("[data-favor-reject]");if(reject){const reason=window.prompt("¿Por qué no puedes hacer el favor?");if(reason===null)return;if(!reason.trim()){toast("El motivo es obligatorio.");return;}await respondFavor(reject.dataset.favorReject,false,reason);return;}
    const evidence = event.target.closest("[data-evidence]");
    if (evidence) {
      openEvidenceModal(evidence.dataset.evidence);
      return;
    }
    const review = event.target.closest("[data-review]");
    if (review) {
      openReviewModal(review.dataset.review);
      return;
    }
    const addTime=event.target.closest("[data-add-time]");
    if(addTime){const form=addTime.closest("form");const list=form.querySelector(".schedule-time-list");if(list.children.length>=12){toast("Máximo 12 horarios por día.");return;}list.insertAdjacentHTML("beforeend",timeInputRow("18:00"));refreshScheduleForm(form);return;}
    const removeTime=event.target.closest("[data-remove-time]");
    if(removeTime){const list=removeTime.closest(".schedule-time-list");if(list.children.length<=1){toast("Deja al menos un horario o elige cualquier hora.");return;}removeTime.closest(".schedule-time-row").remove();return;}
    const edit = event.target.closest("[data-edit-task]");
    if (edit) {
      openEditTaskModal(edit.dataset.editTask, edit.dataset.occurrence);
      return;
    }
    const archive = event.target.closest("[data-delete-task]");
    if (archive) {
      await archiveTask(archive.dataset.deleteTask);
      return;
    }
    const filter = event.target.closest("[data-filter]");
    if (filter) {
      taskFilter = filter.dataset.filter;
      render();
      return;
    }
    const like = event.target.closest("[data-like]");
    if (like) {
      await toggleLike(like.dataset.like);
      return;
    }
    const focus = event.target.closest("[data-focus-comment]");
    if (focus) {
      $('[data-comment="' + focus.dataset.focusComment + '"] input')?.focus();
      return;
    }
    const mood = event.target.closest("button[data-mood]");
    if (mood) {
      await setMood(mood.dataset.mood);
      return;
    }
    if(event.target.id==="enableMobilePush"){await enableNotifications();return;}
    if(event.target.id==="testMobilePush"){await testPush();return;}
    if(event.target.id==="disableMobilePush"){await disableNotifications();render();return;}
    if (event.target.id === "logoutBtnSettings") {
      await logoutFamily();
      return;
    }
    if(event.target.id==="copyProfileCode"||event.target.id==="copyRegistrationCode"){await navigator.clipboard.writeText(event.target.dataset.code||"");toast("Código de perfil copiado.");return;}
    if(event.target.id==="closeProfileCode"){$("#modalRoot").innerHTML="";return;}
    if(event.target.id==="backToProfileLogin"){authTab="login";renderAuth();return;}
    if (event.target.id === "retryConnection") {
      await bootstrapApp();
      return;
    }
    if (event.target.id === "logoutFromError") {
      await supabase.auth.signOut();
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && $("#modalRoot")?.childElementCount) {
      closeTaskModal();
    }
  });
  document.addEventListener("change", event => {
    if (event.target.matches(".assignment-mode")) updateAssignmentField(event.target.form);
    if(event.target.form?.matches(".schedule-form"))refreshScheduleForm(event.target.form);
    if (event.target.matches('input[type="file"]')) {
      const file = event.target.files && event.target.files[0];
      const preview = event.target.parentElement.querySelector(".preview-img");
      if (file && preview) {
        preview.src = URL.createObjectURL(file);
        preview.style.display = "block";
      }
    }
  });
  document.addEventListener("submit", async event => {
    const form = event.target;
    if(form.id==="profileLoginForm"){event.preventDefault();await handleProfileLogin(form);}
    else if(form.id==="profileRegisterForm"){event.preventDefault();await handleProfileRegister(form);}
    else if (form.id === "newTaskForm" || form.id === "adminTaskForm" || form.id === "editTaskForm") {
      event.preventDefault();
      await saveTask(form);
    } else if (form.id === "favorForm") {
      event.preventDefault();await submitFavor(form);
    } else if (form.id === "reviewForm") {
      event.preventDefault();
      const submitter = event.submitter;
      await reviewTask(form, submitter ? submitter.value : "approved");
    } else if (form.matches("[data-comment]")) {
      event.preventDefault();
      const btn=form.querySelector("button");btn.disabled=true;try{if(await postComment(form.dataset.comment,new FormData(form).get("comment"))){$$("form[data-comment]").filter(x=>x.dataset.comment===form.dataset.comment).forEach(x=>x.reset());}}finally{btn.disabled=false;}
    }
  });
}
function openNotificationTask(taskId,occurrenceId){
 if(!activeProfile)return;
 taskFilter="all";setView("tasks");
 if(typeof taskId==="string"&&/^[0-9a-f-]{36}$/i.test(taskId)){
  let card=$$("[data-task-id]").find(x=>x.dataset.taskId===taskId&&(!occurrenceId||x.dataset.occurrenceId===occurrenceId));
  if(!card&&getTaskItems().some(x=>x.id===taskId&&x.status==="approved"&&(!occurrenceId||x.occurrenceId===occurrenceId))){taskFilter="completed";render();card=$$("[data-task-id]").find(x=>x.dataset.taskId===taskId&&(!occurrenceId||x.dataset.occurrenceId===occurrenceId));}
  if(card){card.scrollIntoView({block:"center",behavior:"smooth"});card.querySelector("input[name=comment]")?.focus({preventScroll:true});}
 }
}
function consumePushLink(){
 const u=new URL(location.href);
 if(u.searchParams.get("view")!=="tasks"||!activeProfile)return;
 const task=u.searchParams.get("task");
 u.searchParams.delete("view");u.searchParams.delete("task");history.replaceState(null,"",u.href);
 openNotificationTask(task);
}

function initializeControls() {
  navigator.serviceWorker?.addEventListener("message",event=>{if(event.data?.type==="family-notification"&&activeProfile){openNotificationTask(event.data.data?.task_id);scheduleRefresh();}});
  $("#notificationBtn").addEventListener("click",()=>{setView("tasks");});
  window.setInterval(tickTaskClocks,1000);
  window.setInterval(()=>{if(!activeProfile||currentView!=="tasks"||$("#modalRoot")?.childElementCount||document.activeElement?.matches("input,textarea,select"))return;const needs=$$(".task-card[data-due-at]").some(el=>{const late=isTaskLate({dueAt:el.dataset.dueAt,status:el.dataset.occStatus});return late!==el.classList.contains("task-overdue");});if(needs)render();},15000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&activeProfile){tickTaskClocks();scheduleRefresh();}});
  $("#logoutBtn").addEventListener("click", async () => {
    await logoutFamily();
  });
  $("#settingsBtn").addEventListener("click", () => setView("settings"));
  $("#installBtn").addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $("#installBtn").classList.add("hidden");
  });
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    $("#installBtn").classList.remove("hidden");
  });
  window.addEventListener("online", () => toast("Conexión recuperada."));
  window.addEventListener("offline", () => toast("Sin conexión. Los cambios requieren internet."));
}
async function startApp() {
  bindEvents();
  initializeControls();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Service worker:", error));
  }
  supabase.auth.onAuthStateChange((event, nextSession) => {
    if (event === "SIGNED_OUT") {
      session = null;
      activeProfile = null;
      householdId = null;
      showSignedOut();
    } else if (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "TOKEN_REFRESHED") {
      session = nextSession;
      if (event === "SIGNED_IN" || event === "USER_UPDATED") window.setTimeout(() => bootstrapApp(), 0);
    }
  });
  await bootstrapApp();
}
startApp();
