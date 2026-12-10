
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
  general: { label: "General", icon: "🏠" }
};
const COLORS = ["#229ed0", "#d84f9d", "#805bd6", "#249b76", "#d68a26"];
const SOFT = ["#dff7ff", "#ffe0f2", "#eee5ff", "#ddf6eb", "#fff0c9"];
const SAFE_PROFILE_FIELDS = "id,household_id,auth_user_id,full_name,age,role,avatar_path,is_active,workload_target";

let session = null;
let activeProfile = null;
let householdId = null;
let householdName = "Nuestro hogar";
let state = { profiles: [], tasks: [], occurrences: [], participants: [], comments: [], reactions: [], settings: { mood: "color", notifications_enabled: true } };
let currentView = "home";
let taskFilter = "all";
let authTab = "login";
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
  return !!activeProfile && activeProfile.role === "adult";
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
    const participants = state.participants.filter(item => item.occurrence_id === occurrence.id);
    return Object.assign({}, task, {
      occurrenceId: occurrence.id,
      dueAt: occurrence.due_at,
      status: occurrence.status,
      participants,
      myParticipant: participants.find(item => item.profile_id === activeProfile.id) || null
    });
  }).filter(Boolean).sort((a, b) => new Date(a.dueAt || 0) - new Date(b.dueAt || 0));
}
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
function weeklyTotals() {
  const totals = {};
  state.profiles.forEach(profile => totals[profile.id] = 0);
  const start = getWeekStart();
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  state.occurrences.filter(occ => {
    const due = new Date(occ.due_at || 0);
    return due >= start && due < end;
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
function canReview(participant) {
  return isAdmin() && participant.status === "submitted" && participant.profile_id !== activeProfile.id;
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
  $("#authRoot").hidden = false;
  $(".app-shell").hidden = true;
  $(".mobile-nav").hidden = true;
  const tabs = [
    ["login", "Adultos"],
    ["child", "Victoria"],
    ["register", "Crear hogar"]
  ];
  let form = "";
  if (authTab === "login") {
    form = '<form id="loginForm" class="form-grid">' +
      '<div class="field full"><label for="loginEmail">Correo electrónico</label><input id="loginEmail" name="email" type="email" autocomplete="username" placeholder="tu@correo.com" required></div>' +
      '<div class="field full"><label for="loginPassword">Contraseña</label><input id="loginPassword" name="password" type="password" autocomplete="current-password" minlength="8" required></div>' +
      '<div class="field full"><button class="primary-btn" type="submit">Entrar a mi hogar →</button><button class="text-link" type="button" data-action="forgot-password">Olvidé mi contraseña</button></div></form>';
  } else if (authTab === "child") {
    form = '<form id="childLoginForm" class="form-grid">' +
      '<div class="field full"><label for="childCode">Código familiar de 6 dígitos</label><input id="childCode" name="login_code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="000000" required></div>' +
      '<div class="field full"><label for="childPin">PIN personal</label><input id="childPin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" minlength="4" maxlength="8" pattern="[0-9]{4,8}" placeholder="••••" required></div>' +
      '<div class="field full"><button class="primary-btn" type="submit">Entrar a mis tareas →</button></div></form>';
  } else {
    form = '<form id="registerForm" class="form-grid">' +
      '<div class="field full"><label for="registerName">Tu nombre</label><input id="registerName" name="full_name" autocomplete="name" placeholder="Héctor" required maxlength="80"></div>' +
      '<div class="field full"><label for="registerHousehold">Nombre del hogar</label><input id="registerHousehold" name="household_name" value="Nuestro hogar" required maxlength="80"></div>' +
      '<div class="field full"><label for="registerEmail">Correo electrónico</label><input id="registerEmail" name="email" type="email" autocomplete="email" placeholder="tu@correo.com" required></div>' +
      '<div class="field full"><label for="registerPassword">Contraseña (mínimo 8 caracteres)</label><input id="registerPassword" name="password" type="password" autocomplete="new-password" minlength="8" required></div>' +
      '<div class="field full"><button class="primary-btn" type="submit">Crear cuenta y hogar →</button></div></form>';
  }
  const notice = message ? '<div class="auth-notice ' + (messageType === "error" ? "error" : "success") + '">' + escapeHTML(message) + '</div>' : "";
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card">' +
    '<div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares · nuestro equipo</span></div></div>' +
    '<div class="eyebrow">UN HOGAR, UN EQUIPO</div><h1>Organizarnos también es cosa de familia.</h1><p class="subtitle">Entra para ver tus tareas, compartir avances y celebrar lo que hacen juntos.</p>' +
    '<div class="auth-tabs">' + tabs.map(tab => '<button type="button" data-auth-tab="' + tab[0] + '" class="' + (authTab === tab[0] ? "active" : "") + '">' + tab[1] + '</button>').join("") + '</div>' +
    notice + form +
    '<div class="auth-foot">🔒 Tu información y tus fotografías se guardan en un espacio privado de tu familia. Cada integrante entra con su propio acceso.</div>' +
    '</div></div>';
}
function renderPasswordRecovery() {
  $("#authRoot").hidden = false;
  $(".app-shell").hidden = true;
  $(".mobile-nav").hidden = true;
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares</span></div></div><div class="eyebrow">SEGURIDAD DE LA CUENTA</div><h1>Elige una nueva contraseña.</h1><p class="subtitle">Usa al menos 8 caracteres y evita compartirla.</p><form id="passwordRecoveryForm" class="form-grid"><div class="field full"><label>Nueva contraseña</label><input name="password" type="password" minlength="8" autocomplete="new-password" required></div><div class="field full"><button class="primary-btn" type="submit">Guardar contraseña →</button></div></form></div></div>';
}
async function handlePasswordRecovery(form) {
  const password = String(new FormData(form).get("password") || "");
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Actualizando…";
  const result = await supabase.auth.updateUser({ password });
  if (result.error) {
    button.disabled = false;
    button.textContent = "Guardar contraseña →";
    toast(result.error.message);
    return;
  }
  toast("Contraseña actualizada.");
  await bootstrapApp();
}
function renderHouseholdSetup(message = "") {
  const pending = JSON.parse(localStorage.getItem("tf-pending-household") || "{}");
  const emailName = session && session.user && session.user.email ? session.user.email.split("@")[0] : "";
  const suggestedName = pending.full_name || (session && session.user.user_metadata && session.user.user_metadata.full_name) || emailName;
  $("#authRoot").hidden = false;
  $(".app-shell").hidden = true;
  $(".mobile-nav").hidden = true;
  $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card">' +
    '<div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares · configuración inicial</span></div></div>' +
    '<div class="eyebrow">PRIMER PASO</div><h1>Vamos a crear vuestro hogar.</h1><p class="subtitle">Esta cuenta será administradora. Después podrás invitar a Crismar y crear el acceso de Victoria.</p>' +
    (message ? '<div class="auth-notice error">' + escapeHTML(message) + '</div>' : "") +
    '<form id="householdSetupForm" class="form-grid">' +
    '<div class="field full"><label>Nombre del hogar</label><input name="household_name" value="' + escapeHTML(pending.household_name || "Nuestro hogar") + '" required maxlength="80"></div>' +
    '<div class="field full"><label>Nombre del administrador</label><input name="full_name" value="' + escapeHTML(suggestedName || "Héctor") + '" required maxlength="80"></div>' +
    '<div class="field full"><label>Edad</label><input name="age" type="number" min="18" max="120" value="18" required></div>' +
    '<div class="field full"><button class="primary-btn" type="submit">Crear mi espacio familiar →</button></div></form>' +
    '<div class="auth-foot">La distribución de esfuerzo inicial queda configurada en 40% para este administrador, 40% para el segundo adulto y 20% para el perfil infantil.</div>' +
    '</div></div>';
}
async function handleLogin(form) {
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Verificando acceso…";
  const result = await supabase.auth.signInWithPassword({
    email: String(data.get("email") || "").trim().toLowerCase(),
    password: String(data.get("password") || "")
  });
  if (result.error) {
    renderAuth("No se pudo iniciar sesión. Verifica el correo y la contraseña.", "error");
    return;
  }
  await bootstrapApp();
}
async function handleChildLogin(form) {
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Validando PIN…";
  const response = await supabase.functions.invoke(FUNCTION_NAME, {
    body: { action: "child_login", login_code: String(data.get("login_code") || "").trim(), pin: String(data.get("pin") || "") }
  });
  if (response.error || !response.data || !response.data.token_hash) {
    renderAuth(response.data && response.data.error ? response.data.error : "No se pudo validar el acceso. Comprueba el código y el PIN.", "error");
    return;
  }
  const verified = await supabase.auth.verifyOtp({ token_hash: response.data.token_hash, type: "magiclink" });
  if (verified.error) {
    renderAuth("El acceso infantil no pudo completarse. Solicita a un administrador que revise el perfil.", "error");
    return;
  }
  await bootstrapApp();
}
async function handleRegister(form) {
  const data = new FormData(form);
  const fullName = String(data.get("full_name") || "").trim();
  const household = String(data.get("household_name") || "Nuestro hogar").trim();
  const email = String(data.get("email") || "").trim().toLowerCase();
  const password = String(data.get("password") || "");
  localStorage.setItem("tf-pending-household", JSON.stringify({ full_name: fullName, household_name: household }));
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Creando cuenta…";
  const result = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName }, emailRedirectTo: APP_URL }
  });
  if (result.error) {
    renderAuth(result.error.message || "No se pudo crear la cuenta.", "error");
    return;
  }
  if (!result.data.session) {
    authTab = "login";
    renderAuth("Te enviamos un correo de confirmación. Confirma tu dirección y luego vuelve aquí para iniciar sesión y terminar de crear el hogar.", "success");
    return;
  }
  await bootstrapApp();
}
async function handleHouseholdSetup(form) {
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Creando hogar…";
  const result = await supabase.rpc("bootstrap_household", {
    p_household_name: String(data.get("household_name") || "").trim(),
    p_owner_name: String(data.get("full_name") || "").trim(),
    p_owner_age: Number(data.get("age") || 18)
  });
  if (result.error) {
    renderHouseholdSetup(result.error.message || "No se pudo crear el hogar.");
    return;
  }
  localStorage.removeItem("tf-pending-household");
  await bootstrapApp();
}
async function bootstrapApp() {
  if (loading) return;
  loading = true;
  showLoading();
  try {
    const sessionResult = await supabase.auth.getSession();
    session = sessionResult.data.session;
    if (!session) {
      activeProfile = null;
      householdId = null;
      showSignedOut();
      return;
    }
    const profileResult = await supabase.from("profiles").select(SAFE_PROFILE_FIELDS)
      .eq("auth_user_id", session.user.id).eq("is_active", true).maybeSingle();
    if (profileResult.error) throw profileResult.error;
    if (!profileResult.data) {
      renderHouseholdSetup();
      return;
    }
    activeProfile = profileResult.data;
    householdId = activeProfile.household_id;
    const householdResult = await supabase.from("households").select("id,name").eq("id", householdId).single();
    if (householdResult.error) throw householdResult.error;
    householdName = householdResult.data.name || "Nuestro hogar";
    await loadFamilyData();
    showAppShell();
    applyMood();
    updateHeader();
    setupRealtime();
    render();
    checkReminders();
    if (reminderTimer) window.clearInterval(reminderTimer);
    reminderTimer = window.setInterval(checkReminders, 60000);
  } catch (error) {
    console.error("Tareas Familiares:", error);
    showLoading("No se pudo conectar con la base de datos.");
    $("#authRoot").innerHTML = '<div class="auth-screen"><div class="auth-card"><div class="auth-brand"><div class="brand-mark">⌂</div><div><strong>Tareas</strong><span>Familiares</span></div></div><div class="auth-notice error">' + escapeHTML(error.message || "Error de conexión.") + '</div><p class="subtitle">Comprueba tu conexión e inténtalo de nuevo.</p><button class="primary-btn" id="retryConnection">Reintentar</button><button class="text-link" id="logoutFromError">Cerrar sesión</button></div></div>';
  } finally {
    loading = false;
  }
}
function showSignedOut() {
  if (realtimeChannel) {
    supabase.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  if (reminderTimer) {
    window.clearInterval(reminderTimer);
    reminderTimer = null;
  }
  authTab = "login";
  renderAuth();
}
async function loadFamilyData() {
  const queries = await Promise.all([
    supabase.from("profiles").select(SAFE_PROFILE_FIELDS).eq("household_id", householdId).eq("is_active", true).order("created_at"),
    supabase.from("tasks").select("*").eq("household_id", householdId).eq("is_active", true).order("created_at", { ascending: false }),
    supabase.from("task_occurrences").select("*").eq("household_id", householdId).order("due_at"),
    supabase.from("task_participants").select("*").eq("household_id", householdId),
    supabase.from("task_comments").select("*").eq("household_id", householdId).order("created_at"),
    supabase.from("task_reactions").select("*").eq("household_id", householdId),
    supabase.from("user_settings").select("mood,notifications_enabled").eq("profile_id", activeProfile.id).maybeSingle()
  ]);
  const error = queries.find(result => result.error);
  if (error) throw error.error;
  state.profiles = queries[0].data || [];
  state.tasks = queries[1].data || [];
  state.occurrences = queries[2].data || [];
  state.participants = queries[3].data || [];
  state.comments = queries[4].data || [];
  state.reactions = queries[5].data || [];
  state.settings = queries[6].data || { mood: "color", notifications_enabled: true };
  const evidence = state.participants.filter(participant => participant.before_path || participant.after_path);
  await Promise.all(evidence.map(async participant => {
    if (participant.before_path) {
      const result = await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(participant.before_path, 3600);
      participant.beforeUrl = result.data && result.data.signedUrl ? result.data.signedUrl : "";
    }
    if (participant.after_path) {
      const result = await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(participant.after_path, 3600);
      participant.afterUrl = result.data && result.data.signedUrl ? result.data.signedUrl : "";
    }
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
  $("#userAvatar").textContent = initials(activeProfile.full_name);
  $("#userAvatar").style.background = profileSoft(activeProfile.id);
  $("#userAvatar").style.color = profileColor(activeProfile.id);
  $("#activeUserRole").textContent = activeProfile.role === "adult" ? "Administrador" : "Participante";
  $("#householdLabel").textContent = householdName.toLocaleUpperCase("es-AR");
  $$(".admin-only").forEach(element => element.classList.toggle("hidden", !isAdmin()));
}
function applyMood() {
  document.body.dataset.mood = state.settings.mood || "color";
}
function render() {
  if (!activeProfile) return;
  const root = $("#viewRoot");
  const viewFunctions = { home: renderHome, tasks: renderTasks, wall: renderWall, calendar: renderCalendar, stats: renderStats, admin: renderAdmin, settings: renderSettings };
  if (currentView === "admin" && !isAdmin()) currentView = "home";
  root.innerHTML = (viewFunctions[currentView] || renderHome)();
  $$("[data-view]").forEach(button => button.classList.toggle("active", button.dataset.view === currentView));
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
  const mine = items.filter(item => item.myParticipant && item.myParticipant.status !== "approved");
  const done = items.filter(item => statusKey(item) === "completed");
  const today = pending.filter(item => item.dueAt && new Date(item.dueAt).toDateString() === new Date().toDateString()).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const totals = weeklyTotals();
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const createButton = isAdmin() ? '<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>' : "";
  const memberRows = state.profiles.map(profile => {
    const value = Math.round(totals[profile.id] || 0);
    const percent = total ? Math.round(value / total * 100) : 0;
    return '<div><div class="member-line">' + memberAvatar(profile.id) + '<div><div class="member-name">' + escapeHTML(profile.full_name) + '</div><div class="member-meta">' + value + ' min · objetivo ' + Number(profile.workload_target || (profile.role === "child" ? 20 : 40)) + '%</div></div><div class="member-percent">' + percent + '%</div></div><div class="progress-track"><div class="progress-fill" style="width:' + Math.min(100, percent) + '%;background:' + profileColor(profile.id) + '"></div></div></div>';
  }).join("");
  return heading("RESUMEN FAMILIAR", "¡Hola, " + escapeHTML(activeProfile.full_name.split(" ")[0]) + "!", "¡Pequeñas tareas, grandes logros en equipo!", createButton) +
    '<section class="home-hero"><div class="hero-copy"><span class="hero-tag">✦ ' + escapeHTML(householdName.toLocaleUpperCase("es-AR")) + '</span><h2>¡En esta casa,<br>todos sumamos!</h2><p>Nos ayudamos, compartimos y celebramos cada logro.</p><div class="hero-chips"><span>💜 En familia</span><span>⭐ Paso a paso</span></div></div><div class="hero-illustration-emoji" aria-hidden="true">🏡</div><span class="hero-sparkle sparkle-one">✦</span><span class="hero-sparkle sparkle-two">✳</span></section>' +
    '<div class="grid stats-grid">' +
    statCard("☑", "Pendientes", pending.length, "En el espacio familiar") +
    statCard("◷", "Mis tareas", mine.length, "Asignadas a ti") +
    statCard("✓", "Aprobadas", done.length, "En el historial") +
    statCard("◔", "Esfuerzo semanal", Math.round(total) + " min", "Tiempo estimado asignado") +
    '</div><div class="grid dashboard-grid"><section class="card"><div class="section-head"><div><h2>Lo que toca hoy <span class="title-sticker">☀️</span></h2><p>' + fmtDate(new Date().toISOString(), { weekday: "long", day: "numeric", month: "long" }) + '</p></div><button class="text-link" data-view="tasks">Ver todas →</button></div>' +
    (today.length ? '<div class="task-list">' + today.slice(0, 6).map(item => '<div class="task-row"><div class="task-symbol">' + (AREAS[item.area] || AREAS.general).icon + '</div><div class="task-copy"><strong>' + taskTitle(item) + '</strong><small>' + escapeHTML(item.participants.map(participant => profileById(participant.profile_id)?.full_name || "Integrante").join(", ")) + ' · ' + fmtTime(item.dueAt) + ' · ' + item.estimated_minutes + ' min</small></div><span class="pill ' + statusKey(item) + '">' + statusLabel(statusKey(item)) + '</span>' + (item.myParticipant && ["assigned", "needs_changes", "in_progress"].includes(item.myParticipant.status) ? '<button class="task-mini-btn done" data-evidence="' + item.myParticipant.id + '">Hacer</button>' : "") + '</div>').join("") + '</div>' :
      '<div class="empty-state"><div class="emoji">🌿</div><strong>¡Todo tranquilo por ahora!</strong><p>No hay tareas pendientes para hoy.</p></div>') +
    '</section><section class="card balance-card"><div class="section-head"><div><h2>Equilibrio familiar <span class="title-sticker">🌈</span></h2><p>Distribución de esfuerzo esta semana</p></div></div><div class="member-list">' + memberRows + '</div><div class="hint">Objetivo familiar: 40% Héctor, 40% Crismar y 20% Victoria. Las tareas no aptas para Victoria solo se asignan a adultos.</div></section></div>';
}
function taskCard(item) {
  const area = AREAS[item.area] || AREAS.general;
  const key = statusKey(item);
  const people = item.participants.map(participant => {
    const profile = profileById(participant.profile_id);
    const name = profile ? profile.full_name : "Integrante";
    const status = participant.status === "approved" ? "Aprobada" : participant.status === "submitted" ? "En revisión" : participant.status === "needs_changes" ? "Corregir" : participant.status === "in_progress" ? "En curso" : "Asignada";
    return '<span class="assignee">' + memberAvatar(participant.profile_id) + ' ' + escapeHTML(name) + ' · ' + status + '</span>';
  }).join("");
  const mine = item.myParticipant;
  let actions = "";
  if (mine && ["assigned", "needs_changes", "in_progress"].includes(mine.status)) {
    actions += '<button class="task-mini-btn done" data-evidence="' + mine.id + '">' + (mine.status === "in_progress" ? "＋ Foto final" : "＋ Evidencia y completar") + '</button>';
  } else if (mine && mine.status === "submitted") {
    actions += '<span class="pill submitted">En revisión del adulto</span>';
  } else if (mine && mine.status === "approved") {
    actions += '<span class="pill completed">Aprobada</span>';
  }
  if (isAdmin()) {
    item.participants.filter(canReview).forEach(participant => {
      actions += '<button class="task-mini-btn" data-review="' + participant.id + '">Revisar a ' + escapeHTML(profileById(participant.profile_id)?.full_name || "integrante") + '</button>';
    });
    actions += '<button class="task-mini-btn" data-edit-task="' + item.id + '" data-occurrence="' + item.occurrenceId + '">Editar</button>';
    actions += '<button class="task-mini-btn" data-delete-task="' + item.id + '">Archivar</button>';
  }
  const recurrence = item.frequency_unit === "once" ? "Una vez" : "Recurrente";
  return '<article class="task-card"><div class="task-symbol">' + area.icon + '</div><div class="task-card-main">' +
    '<div class="task-card-title"><strong>' + taskTitle(item) + '</strong><span class="pill ' + key + '">' + statusLabel(key) + '</span></div>' +
    '<div class="task-details">' + area.label + ' · ' + Number(item.estimated_minutes || 0) + ' min · ' + fmtDate(item.dueAt, { day: "numeric", month: "short" }) + ' · ' + fmtTime(item.dueAt) +
    '<br>' + (item.visibility === "shared" ? "Visible para todos" : "Personal") + ' · ' + (item.child_safe ? "Apta para Victoria" : "Solo adultos") + ' · ' + recurrence +
    (item.description ? '<br>' + escapeHTML(item.description) : "") + '</div>' +
    '<div class="participant-list">' + people + '</div>' +
    (actions ? '<div class="task-card-bottom">' + actions + '</div>' : "") +
    '</div></article>';
}
function renderTasks() {
  const items = getTaskItems();
  const filtered = items.filter(item => {
    const key = statusKey(item);
    return taskFilter === "all" ||
      (taskFilter === "mine" && !!item.myParticipant) ||
      (taskFilter === "pending" && key !== "completed" && key !== "cancelled") ||
      (taskFilter === "completed" && key === "completed");
  });
  return heading("ORGANIZACIÓN", "Mis tareas", "Consulta responsables, fechas y evidencias.", isAdmin() ? '<button class="primary-btn" data-action="new-task">＋ Crear tarea</button>' : "") +
    '<div class="filter-row">' +
    [["all", "Todas"], ["mine", "Asignadas a mí"], ["pending", "Pendientes"], ["completed", "Aprobadas"]].map(option => '<button class="filter-chip ' + (taskFilter === option[0] ? "active" : "") + '" data-filter="' + option[0] + '">' + option[1] + '</button>').join("") +
    '</div><div class="task-list">' + (filtered.length ? filtered.map(taskCard).join("") : '<div class="empty-state"><div class="emoji">🧹</div><strong>No hay tareas en esta vista</strong><p>Cuando haya nuevas actividades, aparecerán aquí.</p></div>') + '</div>';
}
function renderWall() {
  const posts = state.participants.filter(participant => participant.status === "approved" && participant.before_path && participant.after_path && participant.beforeUrl && participant.afterUrl)
    .sort((a, b) => new Date(b.reviewed_at || b.completed_at || b.submitted_at || 0) - new Date(a.reviewed_at || a.completed_at || a.submitted_at || 0));
  const html = posts.map(participant => {
    const occurrence = state.occurrences.find(item => item.id === participant.occurrence_id);
    const task = occurrence && state.tasks.find(item => item.id === occurrence.task_id);
    const profile = profileById(participant.profile_id);
    if (!task || !profile) return "";
    const comments = state.comments.filter(comment => comment.task_id === task.id);
    const liked = state.reactions.some(reaction => reaction.task_id === task.id && reaction.profile_id === activeProfile.id);
    const likes = state.reactions.filter(reaction => reaction.task_id === task.id).length;
    return '<article class="card feed-card"><div class="feed-header">' + memberAvatar(profile.id) + '<div><strong>' + escapeHTML(profile.full_name) + '</strong><small>' + fmtDate(participant.reviewed_at || participant.submitted_at, { day: "numeric", month: "long" }) + '</small></div></div>' +
      '<div class="feed-photos"><div class="feed-photo"><img src="' + escapeHTML(participant.beforeUrl) + '" alt="Antes"><span>ANTES</span></div><div class="feed-photo"><img src="' + escapeHTML(participant.afterUrl) + '" alt="Después"><span>DESPUÉS</span></div></div>' +
      '<div class="feed-body"><strong>' + escapeHTML(task.title) + '</strong><p>¡Una tarea más aprobada en equipo!</p>' +
      '<div class="feed-actions"><button class="' + (liked ? "liked" : "") + '" data-like="' + task.id + '">' + (liked ? "♥" : "♡") + ' ' + likes + ' Me gusta</button><button data-focus-comment="' + task.id + '">▢ ' + comments.length + ' Comentarios</button></div>' +
      '<div class="comment-list">' + comments.slice(-4).map(comment => '<div class="comment"><strong>' + escapeHTML(profileById(comment.profile_id)?.full_name || "Integrante") + ':</strong> ' + escapeHTML(comment.body) + '</div>').join("") + '</div>' +
      '<form class="comment-form" data-comment="' + task.id + '"><input name="comment" placeholder="Escribe un comentario…" maxlength="500" required><button>Publicar</button></form></div></article>';
  }).join("");
  return heading("MOMENTOS DEL HOGAR", "Muro familiar", "Los logros aparecen aquí después de la revisión de un adulto.") +
    (html ? '<div class="feed-grid">' + html + '</div>' : '<div class="card empty-state"><div class="emoji">📸</div><strong>El muro está esperando sus primeras fotos</strong><p>Cuando una tarea sea aprobada, aparecerán aquí las fotos del antes y después.</p></div>');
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
      list.map(item => '<div class="calendar-task"><span>' + (AREAS[item.area] || AREAS.general).icon + '</span><div><strong>' + taskTitle(item) + '</strong><small>' + escapeHTML(item.participants.map(p => profileById(p.profile_id)?.full_name || "Integrante").join(", ")) + ' · ' + item.estimated_minutes + ' min</small></div><span class="spacer"></span><span class="pill ' + statusKey(item) + '">' + fmtTime(item.dueAt) + '</span></div>').join("") +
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
    return date >= start && date < end;
  });
  const completed = items.filter(item => statusKey(item) === "completed").length;
  const rows = state.profiles.map(profile => {
    const minutes = Math.round(totals[profile.id] || 0);
    const percent = total ? Math.round(minutes / total * 100) : 0;
    return '<div class="distribution-row"><div class="distribution-head"><span>' + escapeHTML(profile.full_name) + ' <small>· objetivo ' + Number(profile.workload_target || 0) + '%</small></span><span>' + percent + '% · ' + minutes + ' min</span></div><div class="distribution-bar"><span style="width:' + percent + '%;background:' + profileColor(profile.id) + '"></span></div></div>';
  }).join("");
  return heading("SEGUIMIENTO", "Estadísticas", "Una visión transparente del esfuerzo familiar.") +
    '<div class="grid stats-grid">' + statCard("◷", "Minutos asignados", Math.round(total), "Esta semana") +
    statCard("✓", "Tareas aprobadas", completed, "De " + items.length + " programadas") +
    statCard("↗", "Cumplimiento", items.length ? Math.round(completed / items.length * 100) + "%" : "0%", "Tareas aprobadas") +
    statCard("♧", "Integrantes", state.profiles.length, "Miembros activos") + '</div>' +
    '<div class="grid stats-panels"><section class="card"><h2>Distribución real</h2><p class="subtitle">Porcentaje del tiempo estimado asignado esta semana.</p>' + rows + '</section>' +
    '<section class="card"><h2>Reglas de equilibrio</h2><div class="hint">Objetivo familiar: 40% Héctor, 40% Crismar y 20% Victoria, medido por minutos estimados.</div><hr class="soft"><p class="small-muted">• La asignación automática favorece a quien tenga mayor déficit frente a su objetivo.</p><p class="small-muted">• Las tareas no aptas para Victoria solo se asignan a adultos.</p><p class="small-muted">• Las tareas recurrentes generan la siguiente fecha después de la aprobación.</p><p class="small-muted">• Los datos se sincronizan desde la base familiar.</p></section></div>';
}
function renderAdmin() {
  if (!isAdmin()) return renderHome();
  const members = state.profiles.map(profile => '<article class="card family-card"><span class="member-avatar">' + escapeHTML(initials(profile.full_name)) + '</span><h2>' + escapeHTML(profile.full_name) + '</h2><p>' + (profile.role === "adult" ? "Administrador" : "Participante · " + profile.age + " años") + '</p><span class="pill completed">' + Number(profile.workload_target || 0) + '% de objetivo</span>' + (profile.role === "child" ? '<div class="small-muted">Código de acceso: se entrega al crear el perfil.</div>' : "") + '</article>').join("");
  return heading("PANEL DE CONTROL", "Administración", "Héctor y Crismar pueden gestionar el hogar.", '<button class="primary-btn" data-action="new-task">＋ Nueva tarea</button>') +
    '<div class="grid admin-grid"><section class="card"><div class="section-head"><div><h2>Crear una actividad</h2><p>Define cómo se asignará y cuándo debe hacerse.</p></div><span class="pill completed">Administrador</span></div>' + taskFormHTML("adminTaskForm") + '</section>' +
    '<section class="card"><h2>Reglas de asignación</h2><div class="member-list">' + state.profiles.map(profile => '<div class="member-line">' + memberAvatar(profile.id) + '<div><div class="member-name">' + escapeHTML(profile.full_name) + '</div><div class="member-meta">' + (profile.role === "adult" ? "Administrador" : "Participante") + '</div></div><div class="member-percent">' + Number(profile.workload_target || 0) + '%</div></div>').join("") + '</div>' +
    '<div class="hint">Una tarea compartida es visible para todos, pero tiene un responsable asignado. Una tarea personal solo la ve su responsable y los administradores.</div><hr class="soft"><h3>Protección de Victoria</h3><p class="small-muted">Las tareas no aptas para Victoria nunca se asignan a su perfil. Si una actividad implica químicos, herramientas peligrosas, alturas, calor o cargas pesadas, déjala marcada como Solo adultos.</p></section></div>' +
    '<section class="card" style="margin-top:18px"><div class="section-head"><div><h2>Integrantes del hogar</h2><p>Accesos personales y responsabilidades.</p></div></div><div class="family-grid">' + members + '</div>' +
    '<div class="grid admin-grid" style="margin-top:18px"><form id="inviteAdultForm" class="form-grid"><div class="field full"><h3>Invitar a otro adulto</h3><p class="small-muted">Se enviará un correo de invitación para que Crismar cree su contraseña.</p></div><div class="field full"><label>Nombre</label><input name="full_name" value="Crismar" maxlength="80" required></div><div class="field full"><label>Correo electrónico</label><input name="email" type="email" placeholder="crismar@correo.com" required></div><div class="field full"><label>Edad</label><input name="age" type="number" min="18" max="120" value="18" required></div><div class="field full"><button class="primary-btn" type="submit">Enviar invitación →</button></div></form>' +
    '<form id="createChildForm" class="form-grid"><div class="field full"><h3>Crear perfil infantil</h3><p class="small-muted">El código y el PIN permiten entrar sin correo electrónico.</p></div><div class="field full"><label>Nombre</label><input name="full_name" value="Victoria" maxlength="80" required></div><div class="field"><label>Edad</label><input name="age" type="number" min="1" max="17" value="12" required></div><div class="field"><label>PIN (4 a 8 dígitos)</label><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" required></div><div class="field full"><button class="primary-btn" type="submit">Crear acceso de Victoria →</button></div></form></div></section>';
}
function taskFormHTML(id, task = null) {
  const profileOptions = state.profiles.map(profile => '<option value="' + profile.id + '">' + escapeHTML(profile.full_name) + (profile.role === "child" ? " · " + profile.age + " años" : " · Adulto") + '</option>').join("");
  const areaOptions = Object.entries(AREAS).map(entry => '<option value="' + entry[0] + '">' + entry[1].icon + " " + entry[1].label + '</option>').join("");
  const selectedParticipants = task ? task.participants.map(p => p.profile_id) : [];
  const selectedChecks = state.profiles.map(profile => '<label class="profile-option"><input type="checkbox" name="selectedProfiles" value="' + profile.id + '" ' + (selectedParticipants.includes(profile.id) ? "checked" : "") + '> ' + escapeHTML(profile.full_name) + '</label>').join("");
  const isEdit = !!task;
  return '<form id="' + id + '" class="form-grid" ' + (task ? 'data-edit-task-id="' + task.id + '" data-edit-occurrence-id="' + task.occurrenceId + '"' : "") + '>' +
    '<div class="field full"><label>Nombre de la tarea</label><input name="title" placeholder="Ej. Limpiar la cocina" required maxlength="120" value="' + escapeHTML(task ? task.title : "") + '"></div>' +
    '<div class="field"><label>Área del hogar</label><select name="area">' + areaOptions + '</select></div>' +
    '<div class="field"><label>Tiempo estimado</label><select name="minutes"><option value="10">10 minutos</option><option value="15">15 minutos</option><option value="20" selected>20 minutos</option><option value="30">30 minutos</option><option value="45">45 minutos</option><option value="60">1 hora</option><option value="90">1 hora y media</option></select></div>' +
    '<div class="field"><label>Visibilidad</label><select name="visibility"><option value="shared">Compartida · visible para todos</option><option value="personal">Personal · responsable y admins</option></select></div>' +
    (!isEdit ? '<div class="field"><label>Asignación</label><select name="assignmentMode" class="assignment-mode"><option value="automatic">Aleatoria ponderada</option><option value="individual">Exclusiva de una persona</option><option value="collaborative">Colaborativa · varios responsables</option></select></div>' +
      '<div class="field exclusive-field hidden"><label>Responsable</label><select name="assignee">' + profileOptions + '</select></div>' +
      '<div class="field full collaborative-field hidden"><label>Participantes (opcional; si no eliges, se distribuye según los objetivos)</label><div class="profile-checkboxes">' + selectedChecks + '</div></div>' :
      '<div class="field"><label>Responsables actuales</label><div class="small-muted">' + escapeHTML(task.participants.map(p => profileById(p.profile_id)?.full_name || "Integrante").join(", ")) + '</div></div>') +
    '<div class="field"><label>Fecha y hora límite</label><input type="datetime-local" name="dueAt" value="' + escapeHTML(task ? toLocalInput(task.dueAt) : localDateTime(18)) + '" required></div>' +
    '<div class="field"><label>Repetición</label><select name="frequency"><option value="once">No se repite</option><option value="day">Diaria</option><option value="week">Semanal</option><option value="month">Mensual</option><option value="year">Anual</option></select></div>' +
    '<div class="field"><label>Intervalo</label><input name="frequencyInterval" type="number" min="1" max="365" value="' + (task ? Number(task.frequency_interval || 1) : 1) + '" required></div>' +
    '<div class="field full"><label>Instrucciones (opcional)</label><textarea name="description" placeholder="Detalles para realizar la tarea de forma segura...">' + escapeHTML(task ? task.description : "") + '</textarea></div>' +
    '<div class="field full"><label class="checkline"><input type="checkbox" name="childSafe" ' + (task ? (task.child_safe ? "checked" : "") : "checked") + '> Esta tarea es apropiada para Victoria (12 años). No marcar si implica químicos, herramientas peligrosas, alturas, calor o cargas pesadas.</label></div>' +
    '<div class="field full"><button class="primary-btn" type="submit">' + (isEdit ? "Guardar cambios →" : "Crear y asignar tarea →") + '</button><p class="small-muted">La asignación automática pondera el esfuerzo semanal según 40% / 40% / 20%.</p></div></form>';
}
function setFormValues(form, task) {
  form.elements.area.value = task.area || "general";
  form.elements.minutes.value = String(task.estimated_minutes || 20);
  form.elements.visibility.value = task.visibility || "shared";
  form.elements.frequency.value = task.frequency_unit || "once";
  form.elements.frequencyInterval.value = String(task.frequency_interval || 1);
  form.elements.childSafe.checked = !!task.child_safe;
}
function openNewTaskModal() {
  if (!isAdmin()) return;
  $("#modalRoot").innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2>Nueva tarea</h2></div><button class="close-btn" data-close-modal>×</button></div>' + taskFormHTML("newTaskForm") + '</div></div>';
}
function openEditTaskModal(taskId, occurrenceId) {
  if (!isAdmin()) return;
  const task = state.tasks.find(item => item.id === taskId);
  const occurrence = state.occurrences.find(item => item.id === occurrenceId);
  if (!task || !occurrence) return;
  const participants = state.participants.filter(item => item.occurrence_id === occurrenceId);
  const viewTask = Object.assign({}, task, { occurrenceId, dueAt: occurrence.due_at, participants });
  $("#modalRoot").innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">ADMINISTRACIÓN</div><h2>Editar tarea</h2></div><button class="close-btn" data-close-modal>×</button></div>' + taskFormHTML("editTaskForm", viewTask) + '</div></div>';
  const form = $("#editTaskForm");
  form.elements.title.value = task.title;
  setFormValues(form, task);
  form.elements.dueAt.value = toLocalInput(occurrence.due_at);
}
async function saveTask(form) {
  if (!isAdmin()) return;
  const data = new FormData(form);
  const title = String(data.get("title") || "").trim();
  const minutes = Number(data.get("minutes"));
  const childSafe = data.get("childSafe") === "on";
  const dueAt = new Date(data.get("dueAt"));
  if (!title || !Number.isFinite(dueAt.getTime())) {
    toast("Completa el nombre y la fecha de la tarea.");
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Guardando en la nube…";
  if (form.dataset.editTaskId) {
    const taskId = form.dataset.editTaskId;
    const occurrenceId = form.dataset.editOccurrenceId;
    const update = await supabase.from("tasks").update({
      title,
      area: data.get("area"),
      estimated_minutes: minutes,
      visibility: data.get("visibility"),
      child_safe: childSafe,
      description: String(data.get("description") || "").trim() || null,
      frequency_unit: data.get("frequency"),
      frequency_interval: Number(data.get("frequencyInterval") || 1)
    }).eq("id", taskId).eq("household_id", householdId);
    if (update.error) {
      button.disabled = false;
      button.textContent = "Guardar cambios →";
      toast(update.error.message);
      return;
    }
    const dueUpdate = await supabase.from("task_occurrences").update({ due_at: dueAt.toISOString() }).eq("id", occurrenceId).eq("household_id", householdId);
    if (dueUpdate.error) {
      toast("La tarea se actualizó, pero no se pudo cambiar la fecha: " + dueUpdate.error.message);
    } else {
      toast("Tarea actualizada.");
    }
  } else {
    const mode = String(data.get("assignmentMode") || "automatic");
    const selected = mode === "individual" ? [String(data.get("assignee") || "")] :
      mode === "collaborative" ? data.getAll("selectedProfiles").map(String) : [];
    if (mode === "individual" && selected[0] === "") {
      button.disabled = false;
      toast("Selecciona a la persona responsable.");
      return;
    }
    if (mode === "individual" && profileById(selected[0])?.role === "child" && !childSafe) {
      button.disabled = false;
      toast("Esta tarea no está marcada como segura para Victoria.");
      return;
    }
    const rpc = await supabase.rpc("create_task_and_assign", {
      p_title: title,
      p_area: String(data.get("area") || "general"),
      p_estimated_minutes: minutes,
      p_visibility: String(data.get("visibility") || "shared"),
      p_assignment_mode: mode,
      p_frequency_unit: String(data.get("frequency") || "once"),
      p_frequency_interval: Number(data.get("frequencyInterval") || 1),
      p_first_due_at: dueAt.toISOString(),
      p_child_safe: childSafe,
      p_description: String(data.get("description") || "").trim() || null,
      p_icon_key: String(data.get("area") || "general"),
      p_selected_profile_ids: selected
    });
    if (rpc.error) {
      button.disabled = false;
      button.textContent = "Crear y asignar tarea →";
      toast(rpc.error.message);
      return;
    }
    toast("Tarea creada y guardada para toda la familia.");
  }
  $("#modalRoot").innerHTML = "";
  await loadFamilyData();
  currentView = "tasks";
  render();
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
function openEvidenceModal(participantId) {
  const participant = state.participants.find(item => item.id === participantId);
  if (!participant || participant.profile_id !== activeProfile.id) return;
  const occurrence = state.occurrences.find(item => item.id === participant.occurrence_id);
  const task = occurrence && state.tasks.find(item => item.id === occurrence.task_id);
  if (!task) return;
  const needsBefore = participant.status !== "in_progress";
  $("#modalRoot").innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">EVIDENCIA FOTOGRÁFICA</div><h2>Completar tarea</h2><p class="subtitle">' + escapeHTML(task.title) + '</p></div><button class="close-btn" data-close-modal>×</button></div>' +
    '<form id="evidenceForm" data-participant-id="' + participant.id + '">' +
    '<div class="photo-upload-grid">' +
    (needsBefore ? '<div class="photo-upload"><div>📷</div><strong>Foto del antes</strong><small>Cómo estaba el espacio</small><input type="file" name="before" accept="image/*" capture="environment" required><img class="preview-img" alt="Vista previa antes"></div>' : '<div class="photo-upload"><div>✓</div><strong>Foto del antes</strong><small>Ya fue registrada.</small><p class="small-muted">La evidencia inicial está guardada.</p></div>') +
    '<div class="photo-upload"><div>✨</div><strong>Foto del después</strong><small>Cómo quedó al terminar</small><input type="file" name="after" accept="image/*" capture="environment" required><img class="preview-img" alt="Vista previa después"></div></div>' +
    '<p class="small-muted">Al enviar, la tarea pasará a revisión de un adulto. Solo otro adulto puede aprobarla.</p>' +
    '<button class="primary-btn" style="width:100%;margin-top:12px" type="submit">Enviar evidencia →</button></form></div></div>';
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
  const blob = await compressImage(file);
  const path = householdId + "/" + activeProfile.id + "/" + participant.id + "/" + stage + "-" + Date.now() + ".jpg";
  const upload = await supabase.storage.from(EVIDENCE_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (upload.error) throw upload.error;
  return path;
}
async function completeTask(form) {
  const participant = state.participants.find(item => item.id === form.dataset.participantId);
  const data = new FormData(form);
  const before = data.get("before");
  const after = data.get("after");
  if (!participant || participant.profile_id !== activeProfile.id || !after || !after.size) {
    toast("Debes adjuntar la fotografía del después.");
    return;
  }
  if (participant.status !== "in_progress" && (!before || !before.size)) {
    toast("Debes adjuntar la fotografía del antes.");
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Subiendo fotografías…";
  try {
    if (participant.status !== "in_progress") {
      const beforePath = await uploadEvidence(before, participant, "before");
      const start = await supabase.rpc("start_task_participation", {
        p_participant_id: participant.id,
        p_before_path: beforePath
      });
      if (start.error) throw start.error;
    }
    const afterPath = await uploadEvidence(after, participant, "after");
    const submit = await supabase.rpc("submit_task_participation", {
      p_participant_id: participant.id,
      p_after_path: afterPath
    });
    if (submit.error) throw submit.error;
    $("#modalRoot").innerHTML = "";
    await loadFamilyData();
    currentView = "tasks";
    render();
    toast("Evidencia enviada. La tarea espera la revisión de un adulto.");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Enviar evidencia →";
    toast(error.message || "No se pudo enviar la evidencia.");
  }
}
function openReviewModal(participantId) {
  if (!isAdmin()) return;
  const participant = state.participants.find(item => item.id === participantId);
  if (!participant || !canReview(participant)) return;
  const occurrence = state.occurrences.find(item => item.id === participant.occurrence_id);
  const task = occurrence && state.tasks.find(item => item.id === occurrence.task_id);
  const profile = profileById(participant.profile_id);
  $("#modalRoot").innerHTML = '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><div class="eyebrow">REVISIÓN DEL ADULTO</div><h2>' + escapeHTML(task ? task.title : "Revisar tarea") + '</h2><p class="subtitle">Responsable: ' + escapeHTML(profile ? profile.full_name : "") + '</p></div><button class="close-btn" data-close-modal>×</button></div>' +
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
async function postComment(taskId, value) {
  const text = String(value || "").trim();
  if (!text) return;
  const result = await supabase.from("task_comments").insert({
    household_id: householdId,
    task_id: taskId,
    profile_id: activeProfile.id,
    body: text
  });
  if (result.error) {
    toast(result.error.message);
    return;
  }
  await loadFamilyData();
  render();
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
    '<hr class="soft"><h2>Tu perfil</h2><p><strong>' + escapeHTML(activeProfile.full_name) + '</strong><br><span class="small-muted">' + (isAdmin() ? "Administrador" : "Participante") + ' · ' + escapeHTML(session.user.email || "Acceso familiar") + '</span></p>' +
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
async function createChild(form) {
  if (!isAdmin()) return;
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Creando perfil seguro…";
  const result = await supabase.functions.invoke(FUNCTION_NAME, {
    body: {
      action: "create_child",
      full_name: String(data.get("full_name") || "").trim(),
      age: Number(data.get("age")),
      pin: String(data.get("pin") || "")
    }
  });
  if (result.error || !result.data || !result.data.profile) {
    button.disabled = false;
    button.textContent = "Crear acceso de Victoria →";
    toast(result.data && result.data.error ? result.data.error : (result.error ? result.error.message : "No se pudo crear el perfil."));
    return;
  }
  const profile = result.data.profile;
  $("#modalRoot").innerHTML = '<div class="modal-backdrop"><div class="modal"><div class="eyebrow">ACCESO CREADO</div><h2>' + escapeHTML(profile.full_name) + ' ya tiene su perfil</h2><p class="subtitle">Guarda estos datos y entrégaselos de forma privada. El código se muestra ahora porque no volverá a aparecer.</p><div class="child-code">' + escapeHTML(profile.login_code) + '</div><p><strong>PIN:</strong> el que acabas de establecer.</p><button class="primary-btn" id="copyChildCode" data-code="' + escapeHTML(profile.login_code) + '">Copiar código familiar</button><button class="secondary-btn" id="closeChildCode" style="margin-left:8px">Listo</button></div></div>';
  await loadFamilyData();
  render();
}
async function inviteAdult(form) {
  if (!isAdmin()) return;
  const data = new FormData(form);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Enviando invitación…";
  const result = await supabase.functions.invoke(FUNCTION_NAME, {
    body: {
      action: "invite_adult",
      full_name: String(data.get("full_name") || "").trim(),
      email: String(data.get("email") || "").trim().toLowerCase(),
      age: Number(data.get("age") || 18)
    }
  });
  if (result.error || !result.data || !result.data.invitation_sent) {
    button.disabled = false;
    button.textContent = "Enviar invitación →";
    toast(result.data && result.data.error ? result.data.error : (result.error ? result.error.message : "No se pudo enviar la invitación."));
    return;
  }
  form.reset();
  toast("Invitación enviada. El otro adulto debe revisar su correo.");
  await loadFamilyData();
  render();
}
async function enableNotifications() {
  if (!("Notification" in window)) {
    toast("Este navegador no admite notificaciones.");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission === "granted") {
    toast("Notificaciones activadas en este dispositivo.");
    checkReminders();
  } else {
    toast("No se concedió permiso para notificaciones.");
  }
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
  getTaskItems().filter(item => item.myParticipant && item.myParticipant.status !== "approved" && item.dueAt).forEach(item => {
    const difference = new Date(item.dueAt).getTime() - now;
    if (difference <= 15 * 60 * 1000 && difference > 0 && !reminders[item.occurrenceId + "_15"]) {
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
    if (action && action.dataset.action === "new-task") {
      openNewTaskModal();
      return;
    }
    if (action && action.dataset.action === "forgot-password") {
      const email = String($("#loginEmail")?.value || "").trim().toLowerCase();
      if (!email) { toast("Escribe primero tu correo electrónico."); return; }
      const reset = await supabase.auth.resetPasswordForEmail(email, { redirectTo: APP_URL });
      toast(reset.error ? reset.error.message : "Si el correo está registrado, recibirás un enlace para restablecer la contraseña.");
      return;
    }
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
    const mood = event.target.closest("[data-mood]");
    if (mood) {
      await setMood(mood.dataset.mood);
      return;
    }
    if (event.target.matches("[data-close-modal]")) {
      $("#modalRoot").innerHTML = "";
      return;
    }
    if (event.target.id === "logoutBtnSettings") {
      await supabase.auth.signOut();
      showSignedOut();
      return;
    }
    if (event.target.id === "copyChildCode") {
      await navigator.clipboard.writeText(event.target.dataset.code || "");
      toast("Código copiado.");
      return;
    }
    if (event.target.id === "closeChildCode") {
      $("#modalRoot").innerHTML = "";
      await loadFamilyData();
      render();
      return;
    }
    if (event.target.id === "retryConnection") {
      await bootstrapApp();
      return;
    }
    if (event.target.id === "logoutFromError") {
      await supabase.auth.signOut();
      showSignedOut();
    }
  });
  document.addEventListener("change", event => {
    if (event.target.matches(".assignment-mode")) updateAssignmentField(event.target.form);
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
    if (form.id === "loginForm") {
      event.preventDefault();
      await handleLogin(form);
    } else if (form.id === "childLoginForm") {
      event.preventDefault();
      await handleChildLogin(form);
    } else if (form.id === "registerForm") {
      event.preventDefault();
      await handleRegister(form);
    } else if (form.id === "householdSetupForm") {
      event.preventDefault();
      await handleHouseholdSetup(form);
    } else if (form.id === "passwordRecoveryForm") {
      event.preventDefault();
      await handlePasswordRecovery(form);
    } else if (form.id === "newTaskForm" || form.id === "adminTaskForm" || form.id === "editTaskForm") {
      event.preventDefault();
      await saveTask(form);
    } else if (form.id === "evidenceForm") {
      event.preventDefault();
      await completeTask(form);
    } else if (form.id === "reviewForm") {
      event.preventDefault();
      const submitter = event.submitter;
      await reviewTask(form, submitter ? submitter.value : "approved");
    } else if (form.matches("[data-comment]")) {
      event.preventDefault();
      await postComment(form.dataset.comment, new FormData(form).get("comment"));
    } else if (form.id === "createChildForm") {
      event.preventDefault();
      await createChild(form);
    } else if (form.id === "inviteAdultForm") {
      event.preventDefault();
      await inviteAdult(form);
    }
  });
}
function initializeControls() {
  $("#notificationBtn").addEventListener("click", enableNotifications);
  $("#logoutBtn").addEventListener("click", async () => {
    await supabase.auth.signOut();
    showSignedOut();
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
    } else if (event === "PASSWORD_RECOVERY") {
      session = nextSession;
      renderPasswordRecovery();
    } else if (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "TOKEN_REFRESHED") {
      session = nextSession;
      if (event === "SIGNED_IN" || event === "USER_UPDATED") window.setTimeout(() => bootstrapApp(), 0);
    }
  });
  await bootstrapApp();
}
startApp();
