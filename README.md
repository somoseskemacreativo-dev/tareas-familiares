# Tareas Familiares — PWA con perfiles y aprobación

Aplicación familiar para organizar las tareas del hogar entre adultos y menores, con perfiles individuales, aprobación de nuevos integrantes, evidencia fotográfica y sincronización entre dispositivos.

## Acceso sin correo ni contraseña

La PWA ya no solicita correo electrónico ni contraseña.

1. Cualquier persona que tenga el enlace puede seleccionar **Crear perfil**.
2. Registra nombre, edad y un PIN personal de 4 a 8 dígitos.
3. El primer perfil creado, siempre que sea adulto, crea el hogar y se convierte automáticamente en administrador.
4. Los perfiles siguientes quedan en estado **Pendiente** y no pueden entrar todavía.
5. El administrador aprueba o rechaza cada solicitud desde **Administración → Solicitudes de ingreso**.
6. Al aprobar un adulto, el administrador puede concederle también permisos de administración.
7. Una vez aprobado, cada integrante entra con su código personal de seis dígitos y su PIN.

El código de perfil se muestra al terminar el registro. Debe guardarse: junto con el PIN, permite iniciar sesión desde otro dispositivo. El PIN nunca se muestra ni se almacena en texto plano.

**Importante:** el primer registro obtiene la administración inicial. El administrador debe crear su perfil antes de compartir el enlace público de la PWA.

## Roles y distribución

- Administrador inicial: primer perfil adulto.
- Adultos: 40% de objetivo de esfuerzo por defecto.
- Menores: 20% de objetivo por defecto.
- Los adultos pueden revisar evidencias y aprobar tareas.
- Solo los perfiles con permiso de administrador pueden crear, editar o archivar tareas, y aprobar nuevas solicitudes.
- Un administrador puede promover a otro adulto a administrador al aprobar su perfil.

## Funcionalidades

- Perfiles con código individual + PIN.
- Solicitudes de ingreso con aprobación/rechazo del administrador.
- Asignación automática ponderada por objetivos 40/40/20.
- Tareas personales o compartidas, con responsable asignado.
- Restricción de tareas no aptas para menores.
- Evidencia fotográfica privada de antes y después.
- Revisión por otro adulto, con comentario obligatorio.
- Muro familiar, comentarios y reacciones.
- Tareas recurrentes.
- Calendario, estadísticas y sincronización con Supabase Realtime.
- Temas Color, Día y Noche.
- PWA instalable.

## Backend

- Supabase Project ref: `dwgppbquidjbrcllwitw`
- Edge Function: `family-access` (versión 5)
- Bucket privado: `family-evidence`
- Bucket privado: `family-avatars`

La clave publishable está en `supabase-client.js`. La clave `service_role` permanece exclusivamente en el entorno seguro de Supabase Edge Functions.

Las cuentas técnicas de Auth utilizan correos internos no entregables y contraseñas aleatorias generadas en el servidor. Los integrantes nunca necesitan conocer ni utilizar esos datos: el acceso visible es exclusivamente código de perfil + PIN.

## Puesta en marcha

1. Abre la PWA.
2. Selecciona **Crear perfil**.
3. Crea el primer perfil adulto. Ese perfil será el administrador inicial.
4. Guarda el código personal que aparece al finalizar.
5. Comparte el enlace de la PWA con Crismar y Victoria.
6. Cada uno crea su perfil desde su dispositivo.
7. Desde Administración, aprueba sus solicitudes. Para Crismar, utiliza **Aprobar como administrador** si debe gestionar el hogar junto contigo.
8. Victoria podrá entrar con su código y PIN después de la aprobación.

## Seguridad y límites

- Los PIN se almacenan como hashes PBKDF2-SHA256 con salt aleatorio.
- El inicio de sesión aplica límite de intentos por perfil.
- El registro público aplica límite por IP.
- Las solicitudes pendientes no tienen acceso a las tablas familiares.
- Los buckets de evidencia son privados y las imágenes se consultan mediante URLs firmadas.
- No hay correos ni contraseñas visibles para los integrantes.
- El primer perfil debe ser adulto y será administrador. No compartas el enlace antes de crear ese primer perfil.
- Los recordatorios son locales y dependen de que el navegador mantenga activa la PWA. Las notificaciones push remotas con la app cerrada no están implementadas.

## Archivos principales

- `index.html`: estructura de la PWA.
- `styles.css`: identidad visual.
- `supabase-ui.css`: acceso y componentes de aprobación.
- `supabase-client.js`: URL y clave publishable.
- `app.js`: perfiles, acceso, vistas y operaciones.
- `sw.js`: caché del shell y notificaciones locales.
- `manifest.webmanifest`: configuración instalable.
