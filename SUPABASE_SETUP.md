# Supabase — Acceso por perfiles con aprobación

## Modelo de acceso

No se utilizan correos electrónicos ni contraseñas elegidas por los integrantes.

Cada perfil contiene:
- Nombre y edad.
- Código personal de seis dígitos.
- Hash PBKDF2-SHA256 del PIN personal.
- Estado de aprobación: `pending`, `approved` o `rejected`.
- Rol familiar: `adult` o `child`.
- Indicador independiente `is_admin`.

La identidad técnica de Supabase Auth se crea desde la Edge Function con un correo interno no entregable y una contraseña aleatoria. La PWA no muestra ni utiliza esas credenciales. Para entrar, el usuario introduce su código y PIN; la Edge Function valida el PIN y genera un enlace de un solo uso para crear la sesión.

## Primer perfil

La RPC `register_family_profile` utiliza un bloqueo transaccional para garantizar que solo el primer perfil pueda crear el hogar y recibir administración inicial.

- El primer perfil debe ser adulto.
- Ese perfil crea el hogar, queda aprobado y recibe `is_admin=true`.
- Los perfiles posteriores quedan `pending`, `is_active=false`, `is_admin=false`.
- El adulto administrador puede aprobarlos o rechazarlos.
- Al aprobar un adulto, puede marcar `make_admin=true`.
- Los menores nunca pueden recibir permisos de administración.

## Edge Function: family-access

Versión desplegada: 4. JWT verification de la plataforma está desactivada porque el endpoint permite registro y login públicos; las acciones administrativas validan manualmente el JWT de Supabase y verifican `is_admin=true`.

Acciones:
- `create_profile`: registro público con nombre, edad y PIN; crea la identidad interna y solicita/crea el perfil.
- `profile_login`: valida código + PIN, estado aprobado y límite de intentos; devuelve un token hash de magic link.
- `approve_profile`: acción administrativa; activa el perfil y opcionalmente concede administración a un adulto.
- `reject_profile`: acción administrativa; rechaza la solicitud y mantiene el perfil inactivo.

## RPC y políticas

- `register_family_profile`: solo ejecutable por `service_role`; crea el primer hogar o una solicitud pendiente.
- `private.is_household_adult`: ahora representa al administrador autorizado (`is_admin=true`).
- `private.can_view_task`: protege tareas personales para que las vean el responsable y los administradores.
- `create_task_and_assign`: solo el administrador puede crear y asignar tareas.
- La revisión de evidencias sigue permitida a un adulto distinto del ejecutor.
- La lectura de perfiles pendientes se limita a administradores del mismo hogar.
- Los perfiles pendientes no pueden consultar información del hogar.

## Protección contra abuso

- `profile_registration_attempts` aplica un límite de 8 registros por IP en una hora.
- `child_login_attempts` limita los intentos fallidos por perfil.
- El código de perfil es único.
- Los PIN se derivan con PBKDF2-SHA256, 310.000 iteraciones y salt aleatorio.
- Las claves de servicio no se envían al frontend.

## Configuración y primer uso

1. El administrador abre la PWA y crea el primer perfil adulto.
2. Guarda su código personal.
3. Comparte el enlace.
4. Los demás integrantes crean sus perfiles.
5. El administrador aprueba cada solicitud desde la vista Administración.
6. Para que Crismar pueda gestionar tareas y solicitudes, aprueba su perfil con la opción **Aprobar como administrador**.

No es necesario configurar URL de confirmación de correo para este flujo. Los correos de registro/invitación ya no forman parte del onboarding.

## Límites conocidos

- El registro público puede recibir solicitudes de cualquier persona que conozca el enlace; la aprobación evita que entren sin permiso.
- El primer perfil que se registre será administrador. Por eso el administrador familiar debe registrarse antes de compartir el enlace.
- El modelo actual utiliza un hogar por despliegue de esta PWA.
- Los recordatorios son locales; no hay Web Push cuando la aplicación está cerrada.
