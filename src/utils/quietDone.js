// Cuando algo sale bien, Vesper no deja un aviso de «hecho» en el chat: el
// cambio se ve en el servidor, en el panel o en los registros del equipo.
// Discord obliga a contestar cada interacción, así que se contesta y se
// retira la respuesta al momento. Los errores y las respuestas que son el
// resultado del comando (una lista, una consulta, un panel) sí se muestran.
async function doneQuietly(interaction) {
  if (!interaction) return null;
  try {
    if (!interaction.deferred && !interaction.replied) {
      // En un botón o menú basta con cerrar el clic: no aparece nada.
      if (interaction.isMessageComponent?.() || interaction.isModalSubmit?.()) {
        if (interaction.isModalSubmit?.() && !interaction.isFromMessage?.()) {
          await interaction.deferReply({ flags: 64 });
        } else {
          return await interaction.deferUpdate();
        }
      } else {
        await interaction.deferReply({ flags: 64 });
      }
    }
    return await interaction.deleteReply();
  } catch {
    return null;
  }
}

// Para la confirmación de un botón dentro de un mensaje temporal del comando
// (p. ej. «¿Borrar todo?»): se cierra el clic y se retira ese mensaje.
async function closeConfirmation(buttonInteraction) {
  try {
    if (!buttonInteraction.deferred && !buttonInteraction.replied) await buttonInteraction.deferUpdate();
    return await buttonInteraction.deleteReply();
  } catch {
    return null;
  }
}

module.exports = { doneQuietly, closeConfirmation };
