# Tareas Familiares — PWA prototipo v0.1

Prototipo instalable para validar el flujo de tareas familiares entre Héctor, Crismar y Victoria.

## Incluye en esta primera versión

- Panel de inicio y navegación responsive.
- Selector de usuario para probar los tres perfiles.
- Roles demostrativos: Héctor y Crismar administran; Victoria participa.
- Creación de tareas compartidas o personales.
- Asignación aleatoria ponderada por minutos estimados.
- Asignación exclusiva a un integrante.
- Regla de seguridad: Victoria solo puede recibir tareas marcadas como aptas para 12 años.
- Evidencia obligatoria con foto del antes y del después.
- Muro familiar con comentarios y reacciones.
- Calendario y estadísticas semanales.
- Recordatorios locales cuando la app está abierta y el navegador permite notificaciones.
- Instalación PWA y caché básica para uso sin conexión.
- Esquema SQL inicial para futura integración con Supabase.

## Importante: alcance del prototipo

Esta versión funciona en **modo local de demostración**:
- Los datos se guardan en el almacenamiento del navegador del dispositivo.
- El selector de Héctor, Crismar y Victoria sirve para probar la experiencia; no es autenticación real.
- Los datos no se sincronizan entre teléfonos.
- Las fotografías se guardan localmente en el navegador.
- Los recordatorios funcionan mientras la aplicación o el navegador mantienen activa la página. No son notificaciones push remotas.
- No debe usarse todavía para almacenar fotografías privadas o datos sensibles de la familia.

Para que sea la aplicación familiar real, el siguiente paso es conectar Supabase Auth, Database, Storage y Realtime; después configurar notificaciones push mediante un servicio seguro en servidor.

## Ejecutar en tu computadora

Necesitas Python 3 o Node.js.

### Con Python
Desde esta carpeta ejecuta:

```bash
python -m http.server 4173
```

Abre:

```text
http://localhost:4173
```

### Con Node
```bash
npx serve .
```

Abre la URL que muestre la terminal.

Para probar instalación PWA, usa `localhost` o despliega en un dominio HTTPS. En iPhone, abre el sitio en Safari y usa **Compartir → Añadir a pantalla de inicio**.

## Desplegar una demo

Puedes subir esta carpeta a un hosting estático con HTTPS, por ejemplo Netlify, Vercel o GitHub Pages. No requiere compilación.

## Conectar el backend real

1. Crear un proyecto Supabase.
2. Ejecutar `supabase/schema.sql` desde el SQL Editor.
3. Crear las cuentas de Héctor y Crismar como administradores y la cuenta supervisada de Victoria como participante.
4. Crear un hogar y asociar los tres usuarios en `household_members`.
5. Crear el bucket privado `family-evidence`.
6. Conectar el frontend a Supabase usando URL y clave pública `anon`/publishable.
7. Implementar sincronización en tiempo real y políticas adicionales para Storage.
8. Implementar una función RPC transaccional para completar tareas con las dos evidencias.
9. Configurar Web Push con VAPID y un proceso servidor/Edge Function. No colocar claves privadas en el navegador.

**Nunca uses la clave `service_role` en el frontend.**

## Reglas de producto acordadas

- Héctor: administrador y participante; objetivo de carga 40%.
- Crismar: administradora y participante; objetivo de carga 40%.
- Victoria: participante de 12 años; objetivo de carga 20%.
- Tarea compartida: visible para todos, asignada a una sola persona.
- Tarea personal: visible para el responsable y administradores.
- Asignación predeterminada: aleatoria ponderada por carga estimada.
- Asignación exclusiva: el administrador selecciona responsable.
- Victoria queda excluida de tareas no aptas para su edad.
- Completar requiere foto del antes y del después.
