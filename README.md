# Amigo invisible

1. Abrí la app e ingresá tu nombre. **Entrar** abre un participante existente desde cualquier dispositivo; no crea registros. Para sumarte por primera vez, elegí **Registrar un participante nuevo** y confirmá el nombre. Se ignoran mayúsculas y espacios repetidos. Si el nombre ya existe, se abre ese participante sin duplicarlo. La app recuerda el acceso al volver a abrirla. **Salir**, al pie de la pantalla de participante, borra ese acceso en el navegador sin eliminar la inscripción y vuelve al ingreso. Los enlaces personales emitidos antes siguen funcionando. El panel permite copiar el enlace general de inscripción (`/inscripcion`, que siempre muestra el ingreso) y actualiza la lista cuando llega un registro.
2. Para administrar, abrí `/#admin` o ingresá como `admin1`. Cualquiera que use esa dirección o ese nombre puede acceder al panel. Marcá quiénes participan y lanzá el sorteo.
3. Las inscripciones siguen abiertas entre rondas. Podés cancelar la ronda actual para que los participantes vuelvan a la pantalla de espera, o cambiar la selección y lanzar otra ronda. Al publicarla se reemplazan las asignaciones y el enlace de auditoría. El enlace de auditoría muestra las comprobaciones y quién le regala a quién. Compartilo solo con quien vaya a verificar la ronda.

La versión publicada usa sesiones anónimas de Firebase y Realtime Database para guardar los registros. El ingreso por nombre se basa en la confianza del grupo familiar: quien conoce el nombre puede entrar como ese participante y ver su resultado. No hay contraseñas ni verificación de identidad. Las reglas permiten consultar el acceso de un nombre mediante su clave; la lista completa de accesos no es pública. Los datos de prueba local están separados. Los enlaces del sistema de grupos anterior conservan su ruta.

Los cambios del ingreso requieren desplegar tanto Hosting como las reglas de Realtime Database; publicar solo el frontend no habilita la consulta por nombre.

## Firebase

El proyecto predeterminado es `amigo-invisible-b52dd`. Usa Firebase Hosting, Realtime Database y el proveedor de correo y contraseña de Firebase Authentication. La CLI obtiene la configuración web desde Hosting.

Para actualizar la versión familiar y sus reglas, ejecutá `firebase deploy --only hosting,database` desde esta carpeta con una cuenta autorizada. Los proveedores de autenticación se habilitan en Firebase Console → Authentication → Sign-in method.

## Prueba local por nombre

Ejecutá `node local/server.mjs` y abrí http://127.0.0.1:5001. El usuario `admin1` abre el panel. La prueba local tiene su propio sorteo y guarda los datos en el equipo.

Para probar desde otros dispositivos de la misma red, ejecutá `node local/server.mjs --lan` y usá la dirección de red que aparece en la terminal. Los enlaces se generan con la dirección desde la cual abriste la app. Cualquiera con acceso a esa versión de prueba puede ingresar como `admin1`.

Para verificar el ingreso desde sesiones independientes, ejecutá `node --test tests/name-entry.test.mjs`. Las pruebas usan un servidor y datos temporales separados.

## Cuentas y múltiples sorteos (`/app/`)

Los visitantes nuevos entran a `/app/` desde `/` o `/inscripcion`. El botón del sorteo familiar aparece en navegadores con acceso familiar guardado. Esos navegadores conservan el ingreso por nombre y los datos de Realtime Database; `/app/` usa cuentas de Firebase Authentication y colecciones separadas de Firestore. No migra ni modifica las asignaciones existentes.

- Ingreso con Google o email y contraseña desde un único botón **Continuar**. Con email, primero se intenta ingresar y se registra únicamente si Firebase indica que no existe o devuelve credenciales inválidas; si el email ya está registrado, una contraseña incorrecta sigue dando error y no se reemplaza la cuenta. No se intenta registrar ante fallos de red o bloqueos de intentos. Por ahora **no se exige confirmar el email**. `REQUIRE_VERIFIED_EMAIL=true` permite habilitar ese control después. El formulario incluye recuperación de contraseña mediante Firebase.
- Las cuentas nuevas reciben automáticamente un `@usuario` a partir de la parte anterior a `@` de su email, sin otro formulario. Se normalizan caracteres al formato del sistema (letras, números y guion bajo, hasta 24 caracteres) y se agrega un sufijo si ya existe. La reserva se hace con una transacción para evitar duplicados. Los usuarios existentes conservan su identificador. Al crear, aceptar o abrir su primer sorteo, la cuenta debe completar únicamente su nombre visible si todavía falta. Ese nombre aparece en participantes y resultados; el usuario sigue derivándose del email. Guardarlo actualiza los sorteos existentes sin cambiar las asignaciones. Los nombres elegidos anteriormente se conservan. Cada cuenta puede crear múltiples sorteos y el organizador puede elegir participar o solamente organizar.
- Invitaciones por email (con cuenta existente o futura) o `@usuario` existente. Se identifica al destinatario por el email de su cuenta de Auth. El nombre visible puede repetirse. Una invitación repetida no crea otro registro ni reenvía correo automáticamente.
- El enlace general permite sumarse a cualquier persona que lo reciba mientras el sorteo esté abierto: inicia sesión o crea una cuenta y toca **Aceptar invitación**, sin necesitar que su email se haya cargado previamente. Antes de aceptar solo ve el título y quién organiza, nunca participantes ni asignaciones. Las invitaciones dirigidas por email o usuario siguen generando notificaciones. El perfil se crea automáticamente. Como la confirmación de email está deshabilitada, por ahora se confía en el email declarado al registrarse.
- El enlace respeta los 100 lugares, las invitaciones pendientes reservadas y el cierre al lanzar el sorteo. No permite reingresar a quien el organizador quitó o retiró la invitación; debe invitarlo otra vez. Aceptar varias veces no duplica participantes. Un sorteo eliminado deja de admitir accesos.
- Cada sorteo admite entre 2 y 100 participantes. Solo su creador puede invitar, retirar invitaciones y lanzar; el lanzamiento requiere que no queden invitaciones pendientes. Las asignaciones se generan en el servidor, quedan fijas y cada participante solo recibe la suya, incluido el organizador.
- El dueño puede quitar participantes confirmados. Si el sorteo ya se lanzó, debe confirmar que se anulen todas las asignaciones: vuelve a estar abierto y hay que sortear de nuevo. Una petición basada en la fase anterior se rechaza si alguien lanzó el sorteo mientras tanto. Quien se quita pierde acceso; si el dueño se quita a sí mismo, conserva la administración.
- **Eliminar sorteo** está disponible solo para el dueño y pide confirmación. Borra participantes, asignaciones, invitaciones y registros de la cola de correo. Se conserva únicamente un marcador con ID, dueño y fecha de eliminación para validar reintentos; no reaparece en las listas ni admite nuevos accesos. Los correos que ya se enviaron no pueden retirarse.
- La pantalla se actualiza cada 15 segundos y al volver a la ventana. También permite actualizar manualmente.
- Las invitaciones pendientes aparecen en **Invitaciones**, con contador en la navegación y aviso cuando se está viendo otro sorteo. La actualización usa el email de la cuenta y funciona también para invitados que se registran después. El enlace `/app/#invitacion/ID` conserva el destino durante ingreso y registro automático, y luego muestra una pantalla dedicada para aceptar. Si ya se aceptó, abre el sorteo.
- Todas las escrituras y lecturas nuevas pasan por la función callable `gameApi`. Las reglas de Firestore deniegan acceso directo a perfiles, usernames, sorteos, invitaciones y cola de correo. La función valida identidad, propiedad, destinatario y fase; usa transacciones para usernames, aceptación y lanzamiento concurrentes.

### Preparación y prueba local

1. Instalá las dependencias con `npm ci` desde `functions/` (Node 22).
2. Ejecutá `powershell -File scripts/preview-accounts.ps1` (usa el JDK 21 instalado en este equipo y crea la configuración local sin confirmación obligatoria ni envíos reales).
3. Abrí `http://127.0.0.1:5003/app/`. Auth, Functions y Firestore usan el proyecto ficticio `demo-amigo-invisible`, separado de producción. El ingreso de Google emulado no valida una cuenta real. Los emails de recuperación/verificación se muestran en los logs del emulador, no se envían.

Pruebas de dominio: `node --test tests/accounts-domain.test.mjs`.
Pruebas completas con los emuladores encendidos: `node --test tests/accounts-emulator.test.mjs` con `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`. También se puede ejecutar `firebase emulators:exec --project demo-amigo-invisible --only auth,firestore,functions "node --test tests/accounts-emulator.test.mjs"` con JDK 21 en el PATH y `functions/.env.local` preparado.

### Configuración y publicación de cuentas

1. Habilitar Google y Email/Password en Authentication, configurar el email público de soporte de Google y los dominios autorizados. Configurar la plantilla de recuperación con continuación a `https://amigo-invisible-b52dd.web.app/app/`.
2. Crear la base Firestore `(default)` en modo Native y habilitar la facturación necesaria para Cloud Functions. El sistema familiar de Realtime Database se mantiene separado.
3. Crear `functions/.env.amigo-invisible-b52dd` (ignorado por Git) con `INVITATION_EMAIL_ENABLED=false` y `REQUIRE_VERIFIED_EMAIL=false`.
4. Ejecutar `firebase deploy --only functions:accounts,firestore,hosting --project amigo-invisible-b52dd`. Este despliegue **no necesita cambiar** las reglas ni los datos del sorteo familiar actual.

### Invitaciones por correo: pendiente de proveedor

Mientras `INVITATION_EMAIL_ENABLED=false`, las invitaciones funcionan dentro de la app y se puede compartir su enlace. La interfaz muestra que el email no se envió; no simula éxito.

Para activar el correo, configurar un proveedor SMTP e instalar la extensión oficial **Trigger Email from Firestore** (`firebase/firestore-send-email`) en este mismo proyecto, usando la colección `mail` y las reglas privadas incluidas. Las credenciales SMTP pertenecen a la configuración segura de la extensión; no se guardan en el frontend ni en Git. Luego activar `INVITATION_EMAIL_ENABLED=true` y desplegar `functions:accounts`.

La función escribe destinatario y plantilla en la cola `mail` únicamente cuando el envío está habilitado. El organizador ve el estado reportado por la extensión (`SUCCESS`, `ERROR` o pendiente) y puede reenviar invitaciones pendientes, con un intervalo mínimo de un minuto. Las invitaciones creadas antes de configurar correo permanecen en la app y se pueden enviar mediante **Reenviar email** una vez habilitado. El correo contiene un enlace al sorteo; el resultado se consulta dentro de la app.
