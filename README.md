# Tareas Familiares — PWA conectada a Supabase

Aplicación familiar para organizar tareas domésticas entre adultos y una participante infantil, con acceso individual, evidencia fotográfica y sincronización entre dispositivos.

## Estado actual

- Frontend estático HTML, CSS y JavaScript ES Modules; no requiere proceso de compilación.
- Autenticación real de adultos con correo y contraseña.
- Acceso infantil mediante código familiar de seis dígitos y PIN.
- Perfiles, tareas, asignaciones, comentarios y reacciones almacenados en Supabase.
- Sincronización entre dispositivos mediante Supabase Realtime.
- Evidencia de antes y después en Storage privado.
- Revisión obligatoria por otro adulto antes de publicar una tarea en el muro.
- Asignación automática ponderada por objetivos de esfuerzo.
- Tareas recurrentes: la siguiente ocurrencia se crea al aprobar la anterior.
- Temas Color, Día y Noche guardados por perfil.
- PWA instalable; recordatorios locales cuando el navegador mantiene activa la aplicación.

## Proyecto backend

- Proyecto Supabase: `tareas-familiares`
- Project ref: `dwgppbquidjbrcllwitw`
- Región: `sa-east-1`
- Edge Function: `family-access`
- Buckets privados: `family-evidence` y `family-avatars`

La clave publishable está en `supabase-client.js`, como corresponde a una aplicación de navegador. **Nunca se debe colocar la clave `service_role` en el frontend.** Las operaciones privilegiadas de perfiles infantiles e invitaciones se ejecutan en la Edge Function.

## Configuración necesaria en Supabase

Antes de usar registro, confirmación de correo, recuperación de contraseña o invitaciones, configura las URL de Auth:

1. Abre el proyecto en Supabase.
2. Ve a **Authentication → URL Configuration**.
3. Establece **Site URL** en:

   `https://somoseskemacreativo-dev.github.io/tareas-familiares/`

4. Agrega esa misma URL a **Redirect URLs**.
5. Guarda los cambios.

La URL de producción debe estar permitida para que los enlaces de confirmación, invitación y recuperación regresen a GitHub Pages.

## Primer inicio de la familia

1. Abre la PWA y selecciona **Crear hogar**.
2. Registra el correo y la contraseña del primer adulto administrador (Héctor).
3. Si Supabase solicita confirmar el correo, abre el enlace recibido y vuelve a la PWA.
4. Completa el nombre del hogar y el perfil administrador.
5. Desde **Administración**, invita a Crismar con su correo personal.
6. En esa misma sección crea el perfil de Victoria, de 12 años, y define su PIN.
7. Guarda el código familiar de seis dígitos que aparece una sola vez. Victoria inicia sesión con ese código y su PIN.

## Distribución de esfuerzo

- Héctor: 40%.
- Crismar: 40%.
- Victoria: 20%.

La asignación automática considera los minutos estimados, los objetivos de cada perfil y las tareas aptas para Victoria. Las tareas no aptas para menores excluyen su perfil.

## Evidencias y aprobación

- El responsable sube foto del antes y foto del después.
- La evidencia queda en el bucket privado `family-evidence`.
- La tarea pasa a revisión.
- Un adulto distinto del responsable debe aprobarla o solicitar correcciones con un comentario.
- Solo las tareas aprobadas aparecen en el muro familiar.
- Los comentarios y reacciones se sincronizan entre integrantes.

## Archivos principales

- `index.html`: estructura de la PWA.
- `styles.css`: identidad visual flat draw / neo-brutalista.
- `supabase-ui.css`: pantallas de acceso y componentes conectados.
- `supabase-client.js`: URL y clave publishable de Supabase.
- `app.js`: autenticación, carga de datos, vistas y operaciones.
- `sw.js`: caché del shell y notificaciones locales.
- `manifest.webmanifest`: configuración instalable.

## Límites actuales

- Los recordatorios son locales y dependen de que el navegador ejecute la PWA. No hay Web Push remoto cuando la aplicación está cerrada.
- Las acciones de datos y las fotografías requieren conexión a internet.
- La entrega de correos depende del proveedor de correo configurado en Supabase y de sus límites.
- Las cuentas de adulto requieren una dirección de correo válida. Victoria no necesita correo propio: utiliza el código y el PIN.

