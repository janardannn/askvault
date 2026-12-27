/** Ask for the folder that chats and reports are saved to. Never used for the vault. */
export async function pickDataFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await window.showDirectoryPicker?.({ mode: "readwrite", id: "askvault-data" })) ?? null;
  } catch (err) {
    if ((err as Error)?.name === "AbortError") return null; // closed the picker
    throw err;
  }
}
