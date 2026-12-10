# Configuración de backend — Tareas Familiares

## Supabase Auth URL Configuration

Configurar en el dashboard:

- **Site URL:** `https://somoseskemacreativo-dev.github.io/tareas-familiares/`
- **Redirect URL permitida:** `https://somoseskemacreativo-dev.github.io/tareas-familiares/`

Ruta: Authentication → URL Configuration.

## Seguridad

- La clave publishable puede estar en el navegador.
- La clave `service_role` solo existe en el entorno seguro de Edge Functions.
- `family-access` valida la sesión de adulto antes de crear perfiles infantiles o invitar otro adulto.
- Los PIN infantiles se guardan como hashes PBKDF2 con salt aleatorio; el PIN original no se almacena.
- Las tablas usan Row Level Security.
- Los buckets `family-evidence` y `family-avatars` son privados.
- El código familiar infantil se muestra una sola vez al administrador al crear el perfil.

## Onboarding

1. El primer adulto crea su cuenta y llama a `bootstrap_household`.
2. La cuenta queda asociada al hogar con objetivo de esfuerzo 40%.
3. Un adulto invita al segundo administrador por correo (objetivo 40%).
4. Un adulto crea el perfil infantil (objetivo 20%), edad y PIN.
5. La Edge Function crea una identidad de Auth interna para el perfil infantil.
6. El niño inicia sesión mediante código + PIN; la Edge Function verifica el PIN y devuelve un token de acceso de un solo uso.

## RPC utilizadas por el frontend

- `bootstrap_household`
- `create_task_and_assign`
- `start_task_participation`
- `submit_task_participation`
- `review_task_participation`

## Flujo de tareas

- Las tareas se guardan en `tasks`.
- Cada fecha concreta se guarda en `task_occurrences`.
- Las personas responsables se guardan en `task_participants`.
- Una ocurrencia pasa a aprobada cuando todos sus responsables están aprobados.
- Si la tarea es recurrente, se crea la siguiente ocurrencia después de aprobar la anterior.
- Los archivos se guardan en rutas `household_id/profile_id/participant_id/...` dentro de `family-evidence`.
