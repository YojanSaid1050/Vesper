# Comandos de Vesper

En Discord quedan solo los comandos de uso diario. Todo lo de configurar
(canales, avisos de redes, nombre y logo, módulos, música, salas, comunidad)
se hace en el panel web, que se abre con `/panel`.

Cada comando tiene su nombre en español y en inglés. Discord enseña uno u otro
según el idioma de la aplicación de cada persona.

## Para todos

| Comando | En inglés | Para qué sirve |
| --- | --- | --- |
| `/panel` | `/panel` | Abre el panel web de Vesper. |
| `/musica` | `/music` | Pone música en tu canal de voz: reproducir, pausar, saltar, cola, volumen. |
| `/ticket` | `/ticket` | Abre un ticket privado con el equipo, mira los tuyos o cierra el del canal. |
| `/sugerir` | `/suggest` | Manda una idea al canal de sugerencias. |
| `/caso` | `/case` | Muestra un caso de moderación por su número. El equipo también lo usa para resolverlo, revocarlo o añadir notas. |

## Para el equipo de moderación

Discord los oculta a quien no tiene permiso para moderar.

| Comando | En inglés | Para qué sirve |
| --- | --- | --- |
| `/clear` | `/clear` | Borra los últimos mensajes del canal. |
| `/advertir` | `/warn` | Deja una advertencia a un miembro. |
| `/aislar` | `/timeout` | Silencia a un miembro durante un tiempo. |
| `/sanciones` | `/sanctions` | Muestra el historial de sanciones de un miembro. |

## Solo en los servidores principales

| Comando | Dónde | Para qué sirve |
| --- | --- | --- |
| `/vesper-control` | Embers Void y Ankerie Dimension | Centro de control dentro de Discord. Sirve de respaldo si el panel web no abre. |
| `/vesper-datos` | Solo Embers Void | Consulta o borra los datos que Vesper guarda de una persona, para atender solicitudes de privacidad. |

## Comandos que se quitaron y dónde se hace ahora

Hacían lo mismo que el panel web. Se quitaron para que el menú de Discord se
pueda leer de un vistazo.

| Comandos quitados | Dónde se hace ahora en el panel |
| --- | --- |
| `setwelcome`, `setgoodbye` | Entradas y salidas |
| `setlog`, `setbotlog` | Registros |
| `idioma`, `setbotrole`, `vesper-setup`, `vesper-modulo`, `serverconfig` | Configuración |
| `branding`, `setbotname`, `setbotavatar`, `resetbranding` | Apariencia |
| `testbranding` | Vista previa de cada mensaje en el panel |
| `twitch-*`, `tiktok-*`, `youtube-*` (19 en total, `tiktok-test` incluido) | Avisos de redes |
| `forcecheck` | Ya no hace falta: Vesper revisa solo cada pocos minutos (Twitch cada 2, YouTube cada 5 o 10, TikTok cada 10 o 60) |
| `cache` | Avisos de redes, que enseña las cuentas seguidas |
| `vesper-mod-config` | Moderación |
| `vesper-musica-config` | Música |
| `salas` | Salas temporales |
| `vesper-comunidad` | Comunidad |
| `vesper-historial` | Historial |
| `config-dashboard` | El panel web sustituye al panel dentro de Discord |
| `resetconfig`, `resetalldb` | Ya no existen. Borraban de golpe toda la configuración de un servidor o de todos, y no se podía deshacer |
