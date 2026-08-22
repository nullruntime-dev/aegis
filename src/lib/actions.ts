import {
  authLock as apiLock,
  groupsGetAll,
  hostsGetAll,
  keysGetAll,
  ollamaSettingsGet,
  snippetsGetAll,
  vaultExport,
  vaultImport,
} from "@/lib/tauri";
import { toast } from "@/stores";
import { useAuthStore, useVaultStore } from "@/stores";

export async function loadData() {
  try {
    const [hosts, keys, groups, snippets, ollama] = await Promise.all([
      hostsGetAll(),
      keysGetAll(),
      groupsGetAll(),
      snippetsGetAll(),
      ollamaSettingsGet().catch(() => null),
    ]);
    const vault = useVaultStore.getState();
    vault.setHosts(hosts);
    vault.setKeys(keys);
    vault.setGroups(groups);
    vault.setSnippets(snippets);
    vault.setOllama(ollama);
  } catch (err) {
    toast({ title: "Failed to load vault", description: String(err), variant: "error" });
  }
}

export async function lockVault() {
  try {
    await apiLock();
  } catch (err) {
    toast({ title: "Failed to lock", description: String(err), variant: "error" });
  }
  // The backend also emits vault:locked which tears down sessions, but call
  // it here too in case the event races the response.
  useAuthStore.getState().setUnlocked(false);
  useVaultStore.getState().clear();
}

export async function exportVault() {
  try {
    const result = await vaultExport();
    if (result.canceled) return;
    const c = result.counts;
    if (!c) return;
    toast({
      title: "Vault exported",
      description: `${c.hosts} host${c.hosts === 1 ? "" : "s"}, ${c.keys} key${c.keys === 1 ? "" : "s"}, ${c.snippets} snippet${c.snippets === 1 ? "" : "s"}. Secrets were excluded.`,
      variant: "success",
    });
  } catch (err) {
    toast({ title: "Export failed", description: String(err), variant: "error" });
  }
}

export async function importVault() {
  try {
    const result = await vaultImport();
    if (result.canceled) return;
    await loadData();
    const a = result.added;
    const s = result.skipped;
    const parts: string[] = [];
    if (a) {
      if (a.hosts) parts.push(`${a.hosts} host${a.hosts === 1 ? "" : "s"}`);
      if (a.keys) parts.push(`${a.keys} key${a.keys === 1 ? "" : "s"}`);
      if (a.groups) parts.push(`${a.groups} group${a.groups === 1 ? "" : "s"}`);
      if (a.snippets) parts.push(`${a.snippets} snippet${a.snippets === 1 ? "" : "s"}`);
    }
    const skippedTotal = s ? s.hosts + s.keys + s.groups + s.snippets : 0;
    const skipMsg = skippedTotal ? ` (${skippedTotal} skipped — duplicate IDs)` : "";
    toast({
      title: parts.length ? `Imported ${parts.join(", ")}` : "Nothing imported",
      description: parts.length
        ? `Merged into your vault${skipMsg}.`
        : "All entries were duplicates and were skipped.",
      variant: parts.length ? "success" : "warning",
    });
  } catch (err) {
    toast({ title: "Import failed", description: String(err), variant: "error" });
  }
}